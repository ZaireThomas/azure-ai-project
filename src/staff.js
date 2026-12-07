/**
 * The staff API, used by the dashboard. Every call needs the X-Staff-Key header.
 *
 *     GET  /api/tickets                  all repair requests, newest first
 *     GET  /api/tickets/{id}             one ticket with its analysis
 *     GET  /api/tickets/{id}/file?name=  download one uploaded file
 *     POST /api/tickets/{id}/reanalyze   run the AI analysis again
 *     POST /api/tickets/{id}/status      {"status"}: the technician's mark,
 *                                        one of tickets.STAFF_STATUSES
 */

const crypto = require("node:crypto");

const { app } = require("@azure/functions");

const { jsonResponse } = require("./http");
const { analysisJobQueue } = require("./queue");
const store = require("./store");
const { STAFF_STATUSES, isTicketId, updateTicket } = require("./tickets");

// How much of a ticket's description the list of tickets shows.
const MAX_PREVIEW_CHARS = 160;

// ------------------------------------------------------------ access control

function sha256(text) {
  return crypto.createHash("sha256").update(text).digest();
}

/**
 * Check that the request carries the staff key. Returns an error response if
 * it does not, or null if the caller may go ahead.
 *
 * Bare-bones access control: one shared key in the STAFF_ACCESS_KEY setting.
 * Replace with real sign-in (Microsoft Entra ID / App Service Authentication)
 * before putting real customer data behind it.
 */
function refuseUnlessStaff(request) {
  const expectedKey = process.env.STAFF_ACCESS_KEY || "";
  if (!expectedKey) {
    return jsonResponse({ error: "Dashboard access is not configured on the server." }, 503);
  }

  // Compare hashes so the comparison takes the same time whatever was sent.
  const suppliedKey = request.headers.get("x-staff-key") || "";
  const keysMatch = crypto.timingSafeEqual(sha256(suppliedKey), sha256(expectedKey));
  if (!keysMatch) {
    return jsonResponse({ error: "Not authorised." }, 401);
  }
  return null;
}

/**
 * Shared start of every per-ticket staff call: check the staff key, then load
 * the ticket named in the address. Returns { ticket } or { errorResponse }.
 */
async function loadTicketForStaff(request) {
  const accessRefusal = refuseUnlessStaff(request);
  if (accessRefusal) {
    return { errorResponse: accessRefusal };
  }

  const ticketId = request.params.id || "";
  let ticket = null;
  if (isTicketId(ticketId)) {
    ticket = await store.loadTicket(ticketId);
  }
  if (!ticket) {
    return { errorResponse: jsonResponse({ error: "Ticket not found." }, 404) };
  }
  return { ticket };
}

// ------------------------------------------------------------------ helpers

/** True while the ticket is queued for analysis or being analysed. */
function isBeingAnalysed(ticket) {
  return ticket.status === "pending" || ticket.status === "processing";
}

/**
 * The shortest description of the problem available: the AI's headline, else
 * its summary (analyses made before the headline existed), else the
 * customer's own text.
 */
function describeProblemBriefly(ticket) {
  const analysis = ticket.analysis;
  let description = ticket.request;
  if (analysis && analysis.headline) {
    description = analysis.headline;
  } else if (analysis && analysis.issue_summary) {
    description = analysis.issue_summary;
  }
  return description.slice(0, MAX_PREVIEW_CHARS);
}

/** The few details of a ticket that its row in the dashboard's list needs. */
function summarizeTicketForList(ticket) {
  return {
    id: ticket.id,
    created_at: ticket.created_at,
    status: ticket.status,
    customer_name: ticket.customer.name,
    device: ticket.device || null,
    preview: describeProblemBriefly(ticket),
    file_count: ticket.files.length,
  };
}

// ---------------------------------------------------------------- functions

app.http("list_tickets", {
  methods: ["GET"],
  authLevel: "anonymous",
  route: "api/tickets",
  handler: async (request) => {
    const accessRefusal = refuseUnlessStaff(request);
    if (accessRefusal) {
      return accessRefusal;
    }

    const allTickets = await store.listTickets();
    const ticketSummaries = allTickets.map(summarizeTicketForList);
    return jsonResponse(ticketSummaries);
  },
});

app.http("get_ticket", {
  methods: ["GET"],
  authLevel: "anonymous",
  route: "api/tickets/{id}",
  handler: async (request) => {
    const { ticket, errorResponse } = await loadTicketForStaff(request);
    if (errorResponse) {
      return errorResponse;
    }
    return jsonResponse(ticket);
  },
});

app.http("get_file", {
  methods: ["GET"],
  authLevel: "anonymous",
  route: "api/tickets/{id}/file",
  handler: async (request) => {
    const { ticket, errorResponse } = await loadTicketForStaff(request);
    if (errorResponse) {
      return errorResponse;
    }

    // Only names recorded on the ticket can be fetched.
    const requestedFilename = request.query.get("name") || "";
    const fileRecord = ticket.files.find(
      (candidateRecord) => candidateRecord.name === requestedFilename
    );

    let fileBytes = null;
    if (fileRecord) {
      fileBytes = await store.loadUpload(ticket.id, fileRecord.name);
    }
    if (!fileBytes) {
      return jsonResponse({ error: "File not found." }, 404);
    }

    return {
      body: fileBytes,
      headers: {
        "Content-Type": fileRecord.content_type,
        "Content-Disposition": `attachment; filename="${fileRecord.name}"`,
        "X-Content-Type-Options": "nosniff",
      },
    };
  },
});

app.http("reanalyze", {
  methods: ["POST"],
  authLevel: "anonymous",
  route: "api/tickets/{id}/reanalyze",
  extraOutputs: [analysisJobQueue],
  handler: async (request, context) => {
    const { ticket, errorResponse } = await loadTicketForStaff(request);
    if (errorResponse) {
      return errorResponse;
    }
    if (isBeingAnalysed(ticket)) {
      return jsonResponse({ error: "This ticket is already being analysed." }, 409);
    }

    await updateTicket(ticket, { status: "pending", review_reason: null });
    context.extraOutputs.set(analysisJobQueue, ticket.id);
    return jsonResponse({ id: ticket.id, status: "pending" }, 202);
  },
});

app.http("set_status", {
  methods: ["POST"],
  authLevel: "anonymous",
  route: "api/tickets/{id}/status",
  handler: async (request) => {
    const { ticket, errorResponse } = await loadTicketForStaff(request);
    if (errorResponse) {
      return errorResponse;
    }

    // A body that is not JSON is treated the same as one with no status.
    let requestBody = null;
    try {
      requestBody = await request.json();
    } catch {
      requestBody = null;
    }
    const bodyIsAnObject = Boolean(requestBody) && typeof requestBody === "object";
    const newStatus = bodyIsAnObject ? requestBody.status : null;

    if (!STAFF_STATUSES.includes(newStatus)) {
      const allowedStatuses = STAFF_STATUSES.join(", ");
      return jsonResponse({ error: `'status' must be one of: ${allowedStatuses}.` }, 400);
    }

    // The worker saves the ticket when it finishes, which would undo the mark.
    if (isBeingAnalysed(ticket)) {
      return jsonResponse({ error: "This ticket is still being analysed." }, 409);
    }

    // review_reason is kept: why the analysis flagged a ticket stays worth
    // knowing after someone has picked it up.
    await updateTicket(ticket, { status: newStatus });
    return jsonResponse({ id: ticket.id, status: newStatus });
  },
});
