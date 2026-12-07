/**
 * Small helpers shared by the HTTP functions.
 */

/**
 * A JSON response: `jsonResponse({ error: "..." }, 404)`.
 * The status code defaults to 200.
 */
function jsonResponse(responseBody, statusCode = 200) {
  return { status: statusCode, jsonBody: responseBody };
}

module.exports = { jsonResponse };
