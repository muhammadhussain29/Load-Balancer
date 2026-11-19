/**
 * Global HTTP Security Headers Middleware.
 * Applies standard hardening headers without external dependencies.
 */
export function securityHeadersMiddleware(req, res, next) {
  // Prevent browsers from MIME-sniffing the response
  res.setHeader("X-Content-Type-Options", "nosniff");

  // Prevent clickjacking by denying framing
  res.setHeader("X-Frame-Options", "DENY");

  // Modern browsers disable legacy XSS auditors in favor of CSP
  res.setHeader("X-XSS-Protection", "0");

  // Protect referrer leakage
  res.setHeader("Referrer-Policy", "strict-origin-when-cross-origin");

  // Restrict sensitive browser features
  res.setHeader("Permissions-Policy", "geolocation=(), camera=(), microphone=()");

  next();
}
