/**
 * Blob Storage access for submissions.
 *
 * Everything lives in the storage account named by the AzureWebJobsStorage
 * setting, in two containers:
 *
 *     tickets/<ticket_id>.json           the ticket record: customer details,
 *                                        status and the AI analysis
 *     uploads/<ticket_id>/<filename>     the customer's original files, untouched
 */

const { BlobServiceClient } = require("@azure/storage-blob");

const TICKETS_CONTAINER_NAME = "tickets";
const UPLOADS_CONTAINER_NAME = "uploads";

const NOT_FOUND_STATUS_CODE = 404;

// The connection to the two containers, shared by every call in this worker
// process. It is a promise so that calls arriving while the first connection
// is still being made all wait for that same one.
let containersPromise = null;

/** Connect to the storage account and make sure both containers exist. */
async function connectToContainers() {
  const connectionString = process.env.AzureWebJobsStorage;
  if (!connectionString) {
    throw new Error("AzureWebJobsStorage is not set");
  }

  const blobService = BlobServiceClient.fromConnectionString(connectionString);
  const ticketsContainer = blobService.getContainerClient(TICKETS_CONTAINER_NAME);
  const uploadsContainer = blobService.getContainerClient(UPLOADS_CONTAINER_NAME);

  await ticketsContainer.createIfNotExists();
  await uploadsContainer.createIfNotExists();

  return { ticketsContainer, uploadsContainer };
}

/** The two containers, connecting first if this is the first call. */
function getContainers() {
  if (containersPromise === null) {
    containersPromise = connectToContainers();

    // A failed first attempt must not be remembered forever.
    containersPromise.catch(() => {
      containersPromise = null;
    });
  }
  return containersPromise;
}

/** Where a ticket's record is kept inside the tickets container. */
function ticketBlobName(ticketId) {
  return `${ticketId}.json`;
}

/** Where one of a ticket's uploaded files is kept inside the uploads container. */
function uploadBlobName(ticketId, filename) {
  return `${ticketId}/${filename}`;
}

/** Download a blob's bytes, or null if the blob does not exist. */
async function downloadBlobOrNull(blobClient) {
  try {
    return await blobClient.downloadToBuffer();
  } catch (error) {
    if (error.statusCode === NOT_FOUND_STATUS_CODE) {
      return null;
    }
    throw error;
  }
}

/** Turn the bytes of a ticket blob back into the ticket object. */
function parseTicket(ticketBytes) {
  const ticketJson = ticketBytes.toString("utf8");
  return JSON.parse(ticketJson);
}

async function saveTicket(ticket) {
  const { ticketsContainer } = await getContainers();

  const ticketJson = JSON.stringify(ticket, null, 2);
  const ticketBytes = Buffer.from(ticketJson);

  const ticketBlob = ticketsContainer.getBlockBlobClient(ticketBlobName(ticket.id));
  await ticketBlob.uploadData(ticketBytes, {
    blobHTTPHeaders: { blobContentType: "application/json" },
  });
}

/** The ticket with this ID, or null if there is none. */
async function loadTicket(ticketId) {
  const { ticketsContainer } = await getContainers();

  const ticketBlob = ticketsContainer.getBlobClient(ticketBlobName(ticketId));
  const ticketBytes = await downloadBlobOrNull(ticketBlob);
  if (ticketBytes === null) {
    return null;
  }
  return parseTicket(ticketBytes);
}

/** Sort order for tickets: the most recently created one comes first. */
function compareNewestFirst(firstTicket, secondTicket) {
  const firstCreatedAt = new Date(firstTicket.created_at);
  const secondCreatedAt = new Date(secondTicket.created_at);
  return secondCreatedAt - firstCreatedAt;
}

/**
 * Every ticket, newest first.
 *
 * Reads one blob per ticket, one after another, which is fine at demo scale.
 * A real deployment would keep an index (for example in Table Storage) instead.
 */
async function listTickets() {
  const { ticketsContainer } = await getContainers();

  const allTickets = [];
  for await (const blobListing of ticketsContainer.listBlobsFlat()) {
    const ticketBlob = ticketsContainer.getBlobClient(blobListing.name);
    const ticketBytes = await downloadBlobOrNull(ticketBlob);

    // A ticket can be deleted between being listed and being downloaded.
    const ticketStillExists = ticketBytes !== null;
    if (ticketStillExists) {
      allTickets.push(parseTicket(ticketBytes));
    }
  }

  allTickets.sort(compareNewestFirst);
  return allTickets;
}

async function saveUpload(ticketId, filename, fileBytes, contentType) {
  const { uploadsContainer } = await getContainers();

  const uploadBlob = uploadsContainer.getBlockBlobClient(uploadBlobName(ticketId, filename));
  await uploadBlob.uploadData(fileBytes, {
    blobHTTPHeaders: { blobContentType: contentType },
  });
}

/** The bytes of one uploaded file, or null if it does not exist. */
async function loadUpload(ticketId, filename) {
  const { uploadsContainer } = await getContainers();

  const uploadBlob = uploadsContainer.getBlobClient(uploadBlobName(ticketId, filename));
  return downloadBlobOrNull(uploadBlob);
}

module.exports = { saveTicket, loadTicket, listTickets, saveUpload, loadUpload };
