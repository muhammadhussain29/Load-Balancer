const SENSITIVE_PARAM = /^(ticket|token|access_token|refresh_token|id_token|api_key|apikey|key|password|pass|secret|signature|sig|code|session|auth)$/i;

/**
 * Replaces the values of credential-like query parameters (e.g. the SSE `ticket`) so they
 * never reach logs, the dashboard or the database. Path and other parameters are kept.
 */
export function redactUrl(url) {
  if (typeof url !== "string") return url;
  const q = url.indexOf("?");
  if (q === -1) return url;
  const query = url
    .slice(q + 1)
    .split("&")
    .map((pair) => {
      const eq = pair.indexOf("=");
      const name = eq === -1 ? pair : pair.slice(0, eq);
      let decoded = name;
      try {
        decoded = decodeURIComponent(name);
      } catch {
        // keep the raw name
      }
      return eq !== -1 && SENSITIVE_PARAM.test(decoded) ? `${name}=[redacted]` : pair;
    })
    .join("&");
  return `${url.slice(0, q)}?${query}`;
}
