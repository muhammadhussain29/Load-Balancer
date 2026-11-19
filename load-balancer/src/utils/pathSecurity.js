import path from "node:path";

/**
 * Normalizes and checks if a given URL path is a protected internal route (e.g., beginning with /_).
 * Defends against URL encoding, double-encoding, backslash variation, and path traversal bypasses.
 * 
 * @param {string} rawUrl - Incoming request URL
 * @returns {boolean} True if the path is a protected internal endpoint and must be blocked.
 */
export function isProtectedInternalPath(rawUrl) {
  if (!rawUrl || typeof rawUrl !== "string") {
    return false;
  }

  let sanitized = rawUrl.trim();

  // Strip http:// or https:// and host if absolute URL
  if (sanitized.startsWith("http://") || sanitized.startsWith("https://")) {
    try {
      sanitized = new URL(sanitized).pathname;
    } catch {
      sanitized = sanitized.split("?")[0].split("#")[0];
    }
  }

  // Split off query string and hash
  sanitized = sanitized.split("?")[0].split("#")[0];

  // Collapse leading backslashes/slashes to prevent WHATWG URL protocol-relative host confusion (//_simulation)
  sanitized = "/" + sanitized.replace(/^[\/\\]+/, "");

  // Decode percent-encoding iteratively to protect against nested encoding (%252e -> %2e -> .)
  let decoded = sanitized;
  let prev = "";
  let iterations = 0;
  while (decoded !== prev && iterations < 5) {
    prev = decoded;
    iterations++;
    try {
      decoded = decodeURIComponent(decoded);
    } catch {
      // Malformed encoding sequence is invalid/suspicious -> block it
      return true;
    }
  }

  // Normalize all backslashes to forward slashes (e.g., \_simulation or /..\_simulation)
  decoded = decoded.replace(/\\+/g, "/");

  // Collapse multiple consecutive slashes (e.g., ///_simulation)
  decoded = decoded.replace(/\/+/g, "/");

  // Ensure leading slash
  if (!decoded.startsWith("/")) {
    decoded = "/" + decoded;
  }

  // Use POSIX path normalization to resolve traversal components (/api/../_simulation -> /_simulation)
  const normalized = path.posix.normalize(decoded);

  // Check if normalized path starts with "/_" or is exactly "/_"
  if (normalized === "/_" || normalized.startsWith("/_")) {
    return true;
  }

  // Check if root path segment starts with "_"
  const segments = normalized.split("/").filter(Boolean);
  if (segments.length > 0 && segments[0].startsWith("_")) {
    return true;
  }

  // Check if raw or decoded string contains traversal directly targeting internal prefix
  if (decoded.startsWith("/_") || decoded.startsWith("_") || decoded.includes("/_")) {
    return true;
  }

  return false;
}
