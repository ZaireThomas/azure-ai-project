/**
 * The analysis queue and the background worker that empties it.
 *
 * Every ticket that needs analysing has its ID put on the "analysis-jobs"
 * queue. `process` picks each one up, runs the OpenAI analysis and records the
 * result on the ticket.
 */

const { app, output } = require("@azure/functions");

const { analyzeTicket } = require("./analysis");
const store = require("./store");
const { updateTicket } = require("./tickets");

const ANALYSIS_QUEUE_NAME = "analysis-jobs";
const STORAGE_CONNECTION_SETTING = "AzureWebJobsStorage";

// Where `submit` and `reanalyze` put the ticket ID for `process` to pick up.
// A function that queues work lists this in its extraOutputs and then calls
// context.extraOutputs.set(analysisJobQueue, ticketId).
const analysisJobQueue = output.storageQueue({
  queueName: ANALYSIS_QUEUE_NAME,
  connection: STORAGE_CONNECTION_SETTING,
});

/**
 * Each of the ticket's files together with its bytes, in the form
 * analyzeTicket expects: [{ fileRecord, fileBytes }].
 */
async function loadUploadedFiles(ticket) {
  const uploadedFiles = [];
  for (const fileRecord of ticket.files) {
    const fileBytes = await store.loadUpload(ticket.id, fileRecord.name);
    if (!fileBytes) {
      throw new Error(`Uploaded file is missing: ${fileRecord.name}`);
    }
    uploadedFiles.push({ fileRecord, fileBytes });
  }
  return uploadedFiles;
}

/** What to tell staff when the analysis could not be produced. */
function describeAnalysisFailure(error) {
  const apiKeyIsConfigured = Boolean(process.env.OPENAI_API_KEY);
  if (!apiKeyIsConfigured) {
    return "Automatic analysis could not run: no OpenAI API key is configured on the server.";
  }
  const errorTypeName = error?.constructor?.name || "Error";
  return `Automatic analysis failed (${errorTypeName}). Review the original files.`;
}

app.storageQueue("process", {
  queueName: ANALYSIS_QUEUE_NAME,
  connection: STORAGE_CONNECTION_SETTING,
  handler: async (queueMessage, context) => {
    const ticketId = String(queueMessage);
    const ticket = await store.loadTicket(ticketId);
    if (!ticket) {
      context.error(`Queue message for unknown ticket ${ticketId}`);
      return;
    }

    await updateTicket(ticket, { status: "processing", review_reason: null });

    let analysis;
    try {
      const uploadedFiles = await loadUploadedFiles(ticket);
      analysis = await analyzeTicket(ticket, uploadedFiles);
    } catch (error) {
      // Do not rethrow: a failed analysis goes to a person rather than being
      // retried by the queue. Staff can re-run it from the dashboard.
      context.error(`Analysis failed for ${ticketId}:`, error);
      await updateTicket(ticket, {
        status: "manual_review",
        review_reason: describeAnalysisFailure(error),
      });
      return;
    }

    // A finished analysis leaves the ticket for a technician: flagged, or just
    // unreviewed. Marking it in repair or completed is their call, not the AI's.
    let statusAfterAnalysis;
    let reviewReason;
    if (analysis.needs_manual_review) {
      statusAfterAnalysis = "manual_review";
      reviewReason = analysis.review_reason || "Flagged by the analysis.";
    } else {
      statusAfterAnalysis = "unreviewed";
      reviewReason = null;
    }

    await updateTicket(ticket, {
      analysis,
      status: statusAfterAnalysis,
      review_reason: reviewReason,
    });
    context.log(`Ticket ${ticketId} analysed: ${statusAfterAnalysis}`);
  },
});

module.exports = { analysisJobQueue };
