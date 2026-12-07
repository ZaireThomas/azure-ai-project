/**
 * The ticket: the record kept for one repair request.
 *
 * This file says what a ticket looks like and how it is created and changed.
 * Where it is kept is store.js's business.
 *
 * A ticket's status is one of:
 *
 *     pending, processing          set automatically while the analysis is
 *                                  queued and running
 *     unreviewed, manual_review    set when the analysis ends: nobody has looked
 *                                  at the ticket yet, or it was flagged (or the
 *                                  analysis failed) and needs a person
 *     in_repair, completed         set by a technician from the dashboard, who
 *                                  can also put a ticket back to unreviewed
 *
 * The analysis never marks a ticket as dealt with; only a technician does.
 */

const crypto = require("node:crypto");

const store = require("./store");

// "REQ-", the date as eight digits, "-", then eight random hexadecimal digits.
const TICKET_ID_PATTERN = /^REQ-\d{8}-[0-9A-F]{8}$/;

// The statuses a technician can give a ticket. The dashboard's "Mark as" list
// in web/js/dashboard.js offers the same ones; test/in-sync.test.js checks that.
const STAFF_STATUSES = ["unreviewed", "in_repair", "completed"];

/** The current date and time, for example "2026-12-06T14:30:00.000Z". */
function currentTimestamp() {
  return new Date().toISOString();
}

/** True if `value` has the shape of a ticket ID, for example REQ-20261206-1A2B3C4D. */
function isTicketId(value) {
  return TICKET_ID_PATTERN.test(value);
}

/** A new ticket ID for a request received at `timestamp`. */
function generateTicketId(timestamp) {
  const dateWithDashes = timestamp.slice(0, 10);
  const dateDigits = dateWithDashes.replaceAll("-", "");
  const randomSuffix = crypto.randomBytes(4).toString("hex").toUpperCase();
  return `REQ-${dateDigits}-${randomSuffix}`;
}

/**
 * Save a new ticket and its photos, and return the ticket.
 *
 * `fields` and `photos` are what validation.js's readSubmission returns. The
 * photos are saved before the ticket record, so a ticket never points at files
 * that were not saved.
 */
async function createTicket(fields, photos) {
  const createdAt = currentTimestamp();
  const ticketId = generateTicketId(createdAt);

  // What the ticket remembers about each photo. The bytes themselves go to
  // the uploads container, not onto the ticket.
  const fileRecords = [];
  for (const photo of photos) {
    await store.saveUpload(ticketId, photo.name, photo.bytes, photo.content_type);
    fileRecords.push({
      name: photo.name,
      size: photo.size,
      content_type: photo.content_type,
    });
  }

  const ticket = {
    id: ticketId,
    created_at: createdAt,
    updated_at: createdAt,
    status: "pending",
    customer: { name: fields.name, email: fields.email },
    device: fields.device,
    request: fields.request,
    cause: fields.cause,
    files: fileRecords,
    analysis: null,
    review_reason: null,
  };
  await store.saveTicket(ticket);
  return ticket;
}

/** Apply `changes` to a ticket, stamp it as updated and save it. */
async function updateTicket(ticket, changes) {
  Object.assign(ticket, changes);
  ticket.updated_at = currentTimestamp();
  await store.saveTicket(ticket);
}

module.exports = { STAFF_STATUSES, isTicketId, createTicket, updateTicket };
