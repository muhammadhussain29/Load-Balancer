/**
 * Formats a metrics bucket start time in the viewer's local timezone.
 * Falls back to the server-provided label for older API responses.
 */
export function formatBucketTime(bucketTime: number | undefined, fallback = ""): string {
  if (typeof bucketTime !== "number" || !Number.isFinite(bucketTime)) return fallback;
  return new Date(bucketTime).toLocaleTimeString([], {
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
}
