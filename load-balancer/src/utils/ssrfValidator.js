import net from "node:net";
import dns from "node:dns/promises";
import dnsCallback from "node:dns";
import { config } from "../config/servers.js";

// Prohibited cloud metadata hostnames
const PROHIBITED_METADATA_HOSTNAMES = new Set([
  "metadata.google.internal",
  "metadata",
  "instance-data",
  "metadata.azure.com"
]);

/**
 * Validates whether an IP address belongs to link-local, cloud metadata, or prohibited ranges.
 * Uses numeric boundary checks rather than regular expressions.
 * 
 * @param {string} ip - IP address string
 * @returns {{ isProhibited: boolean, reason?: string }}
 */
function checkProhibitedIp(ip) {
  const ipType = net.isIP(ip);
  if (!ipType) {
    return { isProhibited: false };
  }

  // IPv4 inspection
  if (ipType === 4) {
    const octets = ip.split(".").map((part) => parseInt(part, 10));
    if (octets.length !== 4 || octets.some((o) => isNaN(o) || o < 0 || o > 255)) {
      return { isProhibited: true, reason: "Malformed IPv4 address" };
    }

    // 169.254.0.0/16 - Link-local & Cloud Metadata (AWS, Azure, GCP, OpenStack IMDS)
    if (octets[0] === 169 && octets[1] === 254) {
      return {
        isProhibited: true,
        reason: "Access to cloud metadata and link-local addresses (169.254.0.0/16) is prohibited"
      };
    }

    // 100.100.100.200 - Alibaba Cloud Metadata Service
    if (octets[0] === 100 && octets[1] === 100 && octets[2] === 100 && octets[3] === 200) {
      return {
        isProhibited: true,
        reason: "Access to cloud metadata address (100.100.100.200) is prohibited"
      };
    }

    // 0.0.0.0/8 - Unspecified / current network
    if (octets[0] === 0) {
      return {
        isProhibited: true,
        reason: "Access to 0.0.0.0/8 range is prohibited"
      };
    }

    // 255.255.255.255 - Limited Broadcast
    if (octets[0] === 255 && octets[1] === 255 && octets[2] === 255 && octets[3] === 255) {
      return {
        isProhibited: true,
        reason: "Access to broadcast address is prohibited"
      };
    }

    // 224.0.0.0/4 - Multicast (224-239)
    if (octets[0] >= 224 && octets[0] <= 239) {
      return {
        isProhibited: true,
        reason: "Access to multicast address range is prohibited"
      };
    }

    return { isProhibited: false };
  }

  // IPv6 inspection
  if (ipType === 6) {
    const normalized = ip.toLowerCase();

    // :: - Unspecified address
    if (normalized === "::" || normalized === "0:0:0:0:0:0:0:0") {
      return {
        isProhibited: true,
        reason: "Access to unspecified IPv6 address is prohibited"
      };
    }

    // fe80::/10 - IPv6 Link-Local
    if (
      normalized.startsWith("fe8") ||
      normalized.startsWith("fe9") ||
      normalized.startsWith("fea") ||
      normalized.startsWith("feb")
    ) {
      return {
        isProhibited: true,
        reason: "Access to IPv6 link-local addresses (fe80::/10) is prohibited"
      };
    }

    // fd00:ec2::254 - AWS IMDS IPv6
    if (normalized.includes("fd00:ec2::254") || normalized.startsWith("fd00:ec2")) {
      return {
        isProhibited: true,
        reason: "Access to cloud metadata IPv6 address (fd00:ec2::254) is prohibited"
      };
    }

    // ff00::/8 - IPv6 Multicast
    if (normalized.startsWith("ff")) {
      return {
        isProhibited: true,
        reason: "Access to IPv6 multicast addresses is prohibited"
      };
    }

    return { isProhibited: false };
  }

  return { isProhibited: false };
}

/**
 * Validates dynamic server host against SSRF vulnerabilities:
 * - Rejects URL schemes (http://, https://, etc.)
 * - Rejects malformed host strings
 * - Rejects cloud metadata addresses
 * - Enforces configurable local development allowlist
 * - Resolves hostnames and validates resolved IPs
 * 
 * @param {string} rawHost - Hostname or IP provided by client
 * @returns {Promise<{ valid: boolean, error?: string }>}
 */
export async function validateBackendHost(rawHost) {
  if (!rawHost || typeof rawHost !== "string") {
    return { valid: false, error: "Host must be a non-empty string" };
  }

  const host = rawHost.trim();

  // 1. Reject URL schemes and protocols
  if (
    host.includes("://") ||
    /^(http|https|ftp|file|gopher|dict|data|ws|wss):/i.test(host)
  ) {
    return {
      valid: false,
      error: "Invalid host: URL schemes (e.g. http://) are not allowed. Provide hostname or IP only"
    };
  }

  // 2. Reject credentials, paths, query parameters, or fragment identifiers
  if (/[\/\?#@\\%]/.test(host)) {
    return {
      valid: false,
      error: "Invalid host: contains prohibited characters (/ ? # @ \\ %)"
    };
  }

  // 3. Reject ports embedded in host string (port must be passed separately)
  // Allow IPv6 in brackets e.g. [::1], but reject port suffix e.g. localhost:8001
  let cleanHost = host;
  if (cleanHost.startsWith("[") && cleanHost.endsWith("]")) {
    cleanHost = cleanHost.slice(1, -1);
  } else if (cleanHost.includes(":") && net.isIP(cleanHost) !== 6) {
    return {
      valid: false,
      error: "Invalid host: port numbers must be supplied in the 'port' field, not in 'host'"
    };
  }

  const lowerHost = cleanHost.toLowerCase();

  // 4. Reject known cloud metadata hostnames
  if (PROHIBITED_METADATA_HOSTNAMES.has(lowerHost)) {
    return {
      valid: false,
      error: `Forbidden host: access to cloud metadata service '${lowerHost}' is prohibited`
    };
  }

  // 5. Direct IP check
  const directIpCheck = checkProhibitedIp(cleanHost);
  if (directIpCheck.isProhibited) {
    return { valid: false, error: directIpCheck.reason };
  }

  // 6. Host allowlist check (configurable via config / ALLOWED_BACKEND_HOSTS)
  const allowedHosts = config.allowedBackendHosts || ["localhost", "127.0.0.1", "::1"];
  const isAllowlistWildcard = allowedHosts.includes("*");

  if (!isAllowlistWildcard) {
    const isAllowed = allowedHosts.some((allowed) => allowed.toLowerCase() === lowerHost);
    if (!isAllowed) {
      return {
        valid: false,
        error: `Host '${cleanHost}' is not in the allowed backend hosts list (${allowedHosts.join(", ")})`
      };
    }
  }

  // 7. Validate hostname format and resolve via DNS
  if (net.isIP(cleanHost) === 0) {
    // Validate RFC 1123 hostname syntax
    if (cleanHost.length > 253) {
      return { valid: false, error: "Hostname exceeds maximum length of 253 characters" };
    }

    const labels = cleanHost.split(".");
    for (const label of labels) {
      if (!label || label.length > 63) {
        return { valid: false, error: "Invalid hostname label length" };
      }
      if (!/^[a-zA-Z0-9]([a-zA-Z0-9-]*[a-zA-Z0-9])?$/.test(label)) {
        return {
          valid: false,
          error: `Invalid hostname label '${label}': must be alphanumeric and not start or end with a hyphen`
        };
      }
    }

    // Resolve hostname to inspect underlying IP addresses
    try {
      const addresses = await dns.lookup(cleanHost, { all: true });
      if (!addresses || addresses.length === 0) {
        return { valid: false, error: `Host '${cleanHost}' could not be resolved by DNS` };
      }

      for (const record of addresses) {
        const resolvedCheck = checkProhibitedIp(record.address);
        if (resolvedCheck.isProhibited) {
          return {
            valid: false,
            error: `Host '${cleanHost}' resolved to prohibited address (${record.address}): ${resolvedCheck.reason}`
          };
        }
      }
    } catch (dnsErr) {
      // In local dev, localhost always resolves; external unresolvable hosts are rejected
      return {
        valid: false,
        error: `DNS resolution failed for host '${cleanHost}': ${dnsErr.message}`
      };
    }
  }

  return { valid: true };
}

/**
 * Drop-in `lookup` for outgoing backend connections. Re-checks every resolved address at
 * connect time, so a hostname that passed registration cannot later be re-pointed (DNS
 * rebinding) at a metadata or link-local address.
 */
export function safeLookup(hostname, options, callback) {
  if (typeof options === "function") {
    callback = options;
    options = {};
  }
  dnsCallback.lookup(hostname, options, (err, address, family) => {
    if (err) return callback(err);
    const list = Array.isArray(address) ? address : [{ address, family }];
    for (const record of list) {
      const check = checkProhibitedIp(record.address);
      if (check.isProhibited) {
        const blocked = new Error(`Connection to ${hostname} (${record.address}) blocked: ${check.reason}`);
        blocked.code = "EPROHIBITED";
        return callback(blocked);
      }
    }
    return callback(null, address, family);
  });
}
