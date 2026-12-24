import crypto from "node:crypto";

const b64 = (buf) => Buffer.from(buf).toString("base64url");

/**
 * Stateless, HMAC-SHA256 signed session token: `<base64url(payload)>.<signature>`.
 * The payload carries the username, role, token version (bumped on password change,
 * role change or deletion, which revokes older tokens) and expiry.
 */
export function signSession({ username, role, version }, secret, ttlSeconds) {
  const now = Math.floor(Date.now() / 1000);
  const payload = b64(JSON.stringify({ sub: username, role, ver: version, iat: now, exp: now + ttlSeconds }));
  const signature = crypto.createHmac("sha256", secret).update(payload).digest("base64url");
  return `${payload}.${signature}`;
}

/** @returns {{sub: string, role: string, ver: number, iat: number, exp: number} | null} */
export function verifySession(token, secret) {
  if (typeof token !== "string" || token.length > 2048) return null;
  const [payload, signature] = token.split(".");
  if (!payload || !signature) return null;
  const expected = crypto.createHmac("sha256", secret).update(payload).digest();
  const provided = Buffer.from(signature, "base64url");
  if (provided.length !== expected.length || !crypto.timingSafeEqual(provided, expected)) return null;
  try {
    const claims = JSON.parse(Buffer.from(payload, "base64url").toString("utf8"));
    if (typeof claims.exp !== "number" || claims.exp <= Math.floor(Date.now() / 1000)) return null;
    return claims;
  } catch {
    return null;
  }
}
