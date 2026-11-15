/**
 * Standard API response formatting helpers.
 * Ensures consistent JSON responses across all Load Balancer endpoints.
 */

export function successResponse(
  res,
  data = {},
  message = "Operation completed successfully",
  statusCode = 200
) {
  return res.status(statusCode).json({
    success: true,
    message,
    data
  });
}

export function errorResponse(
  res,
  message = "An error occurred",
  statusCode = 500,
  data = null,
  errors = null
) {
  const payload = {
    success: false,
    message,
    data
  };

  if (errors) {
    payload.errors = errors;
  }

  return res.status(statusCode).json(payload);
}
