/**
 * The customer API: receiving a repair request from the portal.
 *
 *     POST /api/submissions              multipart form: name, email,
 *                                        device_type, device_other, request,
 *                                        causes (0+), cause_details,
 *                                        photos (0-5 files) -> {"id", "status"}
 */

const { app } = require("@azure/functions");

const { jsonResponse } = require("./http");
const { analysisJobQueue } = require("./queue");
const { createTicket } = require("./tickets");
const { readSubmission } = require("./validation");

const BYTES_PER_MEGABYTE = 1024 * 1024;
const MAX_REQUEST_BODY_BYTES = 25 * BYTES_PER_MEGABYTE;

/** The size the browser says the request body is, or 0 if it does not say. */
function declaredBodyBytes(request) {
  const contentLengthHeader = request.headers.get("content-length");
  return Number(contentLengthHeader || 0);
}

app.http("submit", {
  methods: ["POST"],
  authLevel: "anonymous",
  route: "api/submissions",
  extraOutputs: [analysisJobQueue],
  handler: async (request, context) => {
    if (declaredBodyBytes(request) > MAX_REQUEST_BODY_BYTES) {
      return jsonResponse({ errors: ["The submission is too large."] }, 413);
    }

    let submission;
    try {
      const form = await request.formData();
      submission = await readSubmission(form);
    } catch (error) {
      context.warn("Could not parse submission:", error.message);
      return jsonResponse({ errors: ["The submission could not be read."] }, 400);
    }

    const { fields, photos, errors } = submission;
    const submissionHasProblems = errors.length > 0;
    if (submissionHasProblems) {
      return jsonResponse({ errors }, 400);
    }

    // The ticket is saved before its queue message is sent, so the worker
    // always finds the ticket it is told about.
    const ticket = await createTicket(fields, photos);
    context.extraOutputs.set(analysisJobQueue, ticket.id);
    context.log(`Created ticket ${ticket.id} with ${photos.length} file(s)`);
    return jsonResponse({ id: ticket.id, status: "pending" }, 202);
  },
});
