/**
 * The staff dashboard's script: signs the technician in with the staff key,
 * then shows the list of repair requests or one ticket, using the staff API
 * (src/staff.js).
 *
 * Loaded by web/html/dashboard.html after shared.js, which provides
 * ICON_NAME_BY_DEVICE_TYPE, formatFileSize and readJsonBody.
 */

// Every status a ticket can have, in the order the counts are shown. The first
// two are set while the analysis runs and the next two when it ends.
const STATUS_DISPLAY = {
  pending: { label: "Pending", iconName: "schedule" },
  processing: { label: "Processing", iconName: "sync" },
  unreviewed: { label: "Unreviewed", iconName: "inbox" },
  manual_review: { label: "Needs manual review", iconName: "flag" },
  in_repair: { label: "In repair", iconName: "build" },
  completed: { label: "Completed", iconName: "check_circle" },
};
// The ones a technician can choose: STAFF_STATUSES in src/tickets.js.
const STAFF_STATUSES = ["unreviewed", "in_repair", "completed"];

const ICON_NAME_FOR_UNKNOWN_DEVICE_TYPE = "devices";

const LIKELIHOOD_LABEL = { high: "Most likely", medium: "Possible", low: "Less likely" };

const TICKET_LIST_COLUMN_TITLES = [
  "Reference",
  "Received",
  "Customer",
  "Device",
  "Issue",
  "Photos",
  "Status",
];

// Where the browser keeps the staff key until the tab is closed.
const STAFF_KEY_STORAGE_NAME = "staffKey";

const TICKET_LIST_REFRESH_MILLISECONDS = 5000;
const TICKET_REFRESH_MILLISECONDS = 3000;
const DOWNLOAD_LINK_LIFETIME_MILLISECONDS = 10000;

const pageContent = document.getElementById("view");
const signOutButton = document.getElementById("sign-out");

// The pending automatic refresh of whichever page is showing, if any.
let refreshTimer = null;

// ------------------------------------------------------- building the page

/**
 * Build a DOM node: element("p", { class: "muted" }, "Some text", anotherNode).
 *
 * Children are added as text or nodes only, so nothing a customer typed or
 * uploaded can ever be interpreted as HTML. Children that are null or false
 * are skipped, and lists of children are unpacked.
 */
function element(tagName, attributes, ...children) {
  const node = document.createElement(tagName);

  for (const [attributeName, attributeValue] of Object.entries(attributes || {})) {
    const isEventHandler = attributeName.startsWith("on");
    const isSwitchedOff = attributeValue === false || attributeValue == null;

    if (attributeName === "class") {
      node.className = attributeValue;
    } else if (isEventHandler) {
      // "onclick" listens for "click", "onkeydown" for "keydown", and so on.
      const eventName = attributeName.slice(2);
      node.addEventListener(eventName, attributeValue);
    } else if (!isSwitchedOff) {
      node.setAttribute(attributeName, attributeValue);
    }
  }

  for (const child of children.flat(Infinity)) {
    const isNothing = child == null || child === false;
    if (!isNothing) {
      node.append(child);
    }
  }
  return node;
}

/** A Material Symbols icon. The name must be in the stylesheet link's icon_names. */
function icon(iconName) {
  return element("span", { class: "material-symbols-outlined", "aria-hidden": "true" }, iconName);
}

function heading(iconName, title) {
  return element("h2", null, icon(iconName), title);
}

/** The coloured label showing a ticket's status. */
function statusBadge(status) {
  const display = STATUS_DISPLAY[status];
  const isKnownStatus = Boolean(display);
  if (!isKnownStatus) {
    return element("span", { class: "badge " + status }, status);
  }
  return element("span", { class: "badge " + status }, icon(display.iconName), display.label);
}

/** The device the customer picked: { type, label }. Older tickets have none. */
function deviceDisplay(pickedDevice) {
  if (!pickedDevice) {
    return element("span", { class: "muted" }, "Not recorded");
  }
  const iconName = ICON_NAME_BY_DEVICE_TYPE[pickedDevice.type] || ICON_NAME_FOR_UNKNOWN_DEVICE_TYPE;
  return element("span", { class: "device" }, icon(iconName), pickedDevice.label);
}

/** A date and time in the technician's own format, for example "6 Dec 2026, 14:30". */
function formatDateAndTime(isoTimestamp) {
  return new Date(isoTimestamp).toLocaleString([], { dateStyle: "medium", timeStyle: "short" });
}

function formatDate(isoTimestamp) {
  return new Date(isoTimestamp).toLocaleDateString([], { dateStyle: "medium" });
}

function formatTime(isoTimestamp) {
  return new Date(isoTimestamp).toLocaleTimeString([], { timeStyle: "short" });
}

// ------------------------------------------------------ talking to the server

/** Thrown when the server does not accept the staff key. */
class StaffKeyRejectedError extends Error {}

/**
 * Call the staff API with the staff key attached. Returns the response, or
 * throws with a message that can be shown to the technician.
 */
async function callStaffApi(address, fetchOptions = {}) {
  const staffKey = sessionStorage.getItem(STAFF_KEY_STORAGE_NAME) || "";
  const response = await fetch(address, {
    ...fetchOptions,
    headers: { "X-Staff-Key": staffKey },
  });

  if (response.status === 401) {
    throw new StaffKeyRejectedError();
  }
  if (!response.ok) {
    const responseBody = await readJsonBody(response);
    throw new Error(responseBody.error || `Request failed (${response.status}).`);
  }
  return response;
}

/** Run `refreshPage` after a delay, replacing any refresh already waiting. */
function scheduleRefresh(refreshPage, delayInMilliseconds) {
  clearTimeout(refreshTimer);
  refreshTimer = setTimeout(refreshPage, delayInMilliseconds);
}

// ---------------------------------------------------------------- sign in

/** Forget the staff key and ask for it, with an optional message above the button. */
function showSignIn(message) {
  clearTimeout(refreshTimer);
  sessionStorage.removeItem(STAFF_KEY_STORAGE_NAME);
  signOutButton.hidden = true;

  const staffKeyInput = element("input", {
    type: "password",
    id: "key",
    autocomplete: "off",
    required: "",
  });

  function signIn(submitEvent) {
    // Stop the browser sending the form itself and reloading the page.
    submitEvent.preventDefault();
    sessionStorage.setItem(STAFF_KEY_STORAGE_NAME, staffKeyInput.value);
    showCurrentPage();
  }

  const signInForm = element(
    "form",
    { class: "card login", onsubmit: signIn },
    heading("key", "Staff sign in"),
    element("label", { for: "key" }, "Staff access key"),
    staffKeyInput
  );
  if (message) {
    signInForm.append(element("p", { class: "error" }, message));
  }
  signInForm.append(element("button", { class: "primary", type: "submit" }, "Sign in"));

  pageContent.replaceChildren(signInForm);
  staffKeyInput.focus();
}

signOutButton.addEventListener("click", () => showSignIn());

/** Replace the page with an error, or with the sign-in form if the key was rejected. */
function showLoadingError(error) {
  if (error instanceof StaffKeyRejectedError) {
    showSignIn("That key was not accepted.");
    return;
  }
  pageContent.replaceChildren(
    element(
      "div",
      { class: "card" },
      element("p", { class: "error" }, error.message),
      element("button", { onclick: showCurrentPage }, icon("refresh"), "Try again")
    )
  );
}

/**
 * Tell the technician that something they clicked did not work. Returns true
 * if they were sent back to the sign-in form, so the page they were on is gone.
 */
function reportActionError(error) {
  if (error instanceof StaffKeyRejectedError) {
    showSignIn("Please sign in again.");
    return true;
  }
  alert(error.message);
  return false;
}

// ---------------------------------------------------------------- list

function openTicket(ticketId) {
  location.hash = "#/" + ticketId;
}

/** One box per status, saying how many tickets have it. */
function buildStatusCounts(ticketSummaries) {
  const countBoxes = [];
  for (const [status, display] of Object.entries(STATUS_DISPLAY)) {
    const ticketsWithThisStatus = ticketSummaries.filter(
      (ticketSummary) => ticketSummary.status === status
    );
    countBoxes.push(
      element(
        "div",
        { class: "count" },
        element("b", null, String(ticketsWithThisStatus.length)),
        icon(display.iconName),
        " ",
        display.label
      )
    );
  }
  return element("div", { class: "counts" }, countBoxes);
}

/** One ticket's row in the list. Clicking it, or pressing Enter on it, opens the ticket. */
function buildTicketRow(ticketSummary) {
  function openOnEnterKey(keyboardEvent) {
    if (keyboardEvent.key === "Enter") {
      openTicket(ticketSummary.id);
    }
  }

  return element(
    "tr",
    {
      class: "row",
      tabindex: "0",
      onclick: () => openTicket(ticketSummary.id),
      onkeydown: openOnEnterKey,
    },
    element("td", { class: "id" }, ticketSummary.id),
    element(
      "td",
      { class: "nowrap" },
      formatDate(ticketSummary.created_at),
      element("div", { class: "muted" }, formatTime(ticketSummary.created_at))
    ),
    element("td", null, ticketSummary.customer_name),
    element("td", null, deviceDisplay(ticketSummary.device)),
    element("td", { class: "issue" }, element("div", null, ticketSummary.preview)),
    element("td", null, String(ticketSummary.file_count)),
    element("td", null, statusBadge(ticketSummary.status))
  );
}

/** The table of every ticket, or a message if there are none yet. */
function buildTicketTable(ticketSummaries) {
  const thereAreNoTickets = ticketSummaries.length === 0;
  if (thereAreNoTickets) {
    return element("div", { class: "empty" }, icon("inbox"), "No repair requests yet.");
  }

  const headerCells = TICKET_LIST_COLUMN_TITLES.map((columnTitle) =>
    element("th", null, columnTitle)
  );
  const ticketRows = ticketSummaries.map(buildTicketRow);

  return element(
    "table",
    null,
    element("thead", null, element("tr", null, headerCells)),
    element("tbody", null, ticketRows)
  );
}

async function showTicketList() {
  let ticketSummaries;
  try {
    const response = await callStaffApi("/api/tickets");
    ticketSummaries = await response.json();
  } catch (error) {
    showLoadingError(error);
    return;
  }

  // The technician may have opened a ticket while the list was loading.
  const aTicketIsOpen = location.hash.length > 2;
  if (aTicketIsOpen) {
    return;
  }
  signOutButton.hidden = false;

  pageContent.replaceChildren(
    element("h1", null, "Incoming repair requests"),
    buildStatusCounts(ticketSummaries),
    element("div", { class: "card table-wrap" }, buildTicketTable(ticketSummaries))
  );

  scheduleRefresh(showTicketList, TICKET_LIST_REFRESH_MILLISECONDS);
}

// ------------------------------------------------- ticket: what a click does

async function downloadFile(ticketId, filename, downloadButton) {
  downloadButton.disabled = true;
  try {
    const response = await callStaffApi(
      `/api/tickets/${ticketId}/file?name=${encodeURIComponent(filename)}`
    );
    const fileContents = await response.blob();

    // Browsers only save a file in response to a link being clicked, so make
    // a link to the downloaded contents and click it.
    const temporaryUrl = URL.createObjectURL(fileContents);
    const temporaryLink = element("a", { href: temporaryUrl, download: filename });
    temporaryLink.click();
    setTimeout(() => URL.revokeObjectURL(temporaryUrl), DOWNLOAD_LINK_LIFETIME_MILLISECONDS);
  } catch (error) {
    reportActionError(error);
  } finally {
    downloadButton.disabled = false;
  }
}

async function rerunAnalysis(ticketId, rerunButton) {
  rerunButton.disabled = true;
  try {
    await callStaffApi(`/api/tickets/${ticketId}/reanalyze`, { method: "POST" });
  } catch (error) {
    const wasSentToSignIn = reportActionError(error);
    if (wasSentToSignIn) {
      return;
    }
  }
  showTicket(ticketId);
}

async function setTicketStatus(ticketId, statusSelect) {
  statusSelect.disabled = true;
  try {
    await callStaffApi(`/api/tickets/${ticketId}/status`, {
      method: "POST",
      body: JSON.stringify({ status: statusSelect.value }),
    });
  } catch (error) {
    const wasSentToSignIn = reportActionError(error);
    if (wasSentToSignIn) {
      return;
    }
  }
  showTicket(ticketId);
}

// ------------------------------------------ ticket: sections that open and close

// Which sections of the open ticket the technician has opened or closed by
// hand, so a refresh while the analysis runs does not undo their choice.
let sectionChoices = { ticketId: null, isOpenBySectionKey: new Map() };

/**
 * A collapsible block. `sectionKey` names it within the ticket and
 * `summaryContent` is what shows while it is closed. It opens as the
 * technician last left it, or else as `opensByDefault` says.
 */
function collapsibleSection(className, sectionKey, opensByDefault, summaryContent, ...bodyContent) {
  let startsOpen = opensByDefault;
  if (sectionChoices.isOpenBySectionKey.has(sectionKey)) {
    startsOpen = sectionChoices.isOpenBySectionKey.get(sectionKey);
  }

  const chevron = icon("chevron_right");
  chevron.classList.add("chevron");
  const summary = element("summary", null, summaryContent, chevron);

  const section = element(
    "details",
    {
      class: className,
      "data-key": sectionKey,
      open: startsOpen ? "" : null,
    },
    summary,
    bodyContent
  );

  summary.addEventListener("click", () => {
    // The click arrives before the browser opens or closes the section, so it
    // is about to become the opposite of what it is now.
    const willBeOpen = !section.open;
    sectionChoices.isOpenBySectionKey.set(sectionKey, willBeOpen);
  });
  return section;
}

/** One control to open or close every section and step of the ticket at once. */
function buildExpandAllButton(ticketPage) {
  const expandAllButton = element("button", { class: "link" });

  function findEverySection() {
    return [...ticketPage.querySelectorAll("details")];
  }

  function anySectionIsClosed() {
    return findEverySection().some((section) => !section.open);
  }

  function updateButtonLabel() {
    if (anySectionIsClosed()) {
      expandAllButton.replaceChildren(icon("unfold_more"), "Expand all");
    } else {
      expandAllButton.replaceChildren(icon("unfold_less"), "Collapse all");
    }
  }

  expandAllButton.addEventListener("click", () => {
    const shouldOpenEverything = anySectionIsClosed();
    for (const section of findEverySection()) {
      section.open = shouldOpenEverything;
      sectionChoices.isOpenBySectionKey.set(section.dataset.key, shouldOpenEverything);
    }
    updateButtonLabel();
  });

  // The label must follow sections opened or closed one at a time, too.
  // "toggle" does not bubble, so listen for it on the way down instead.
  ticketPage.addEventListener("toggle", updateButtonLabel, true);

  return { expandAllButton, updateButtonLabel };
}

// ------------------------------------------------ ticket: reading the ticket

/** True while the ticket is queued for analysis or being analysed. */
function isBeingAnalysed(ticket) {
  return ticket.status === "pending" || ticket.status === "processing";
}

/**
 * The ticket's analysis, or null if there is none that can be shown.
 *
 * An analysis made before the repair fields existed has a different shape.
 * Treat it as missing; "Re-run analysis" produces the new one.
 */
function usableAnalysis(ticket) {
  const hasCurrentShape = Boolean(ticket.analysis && ticket.analysis.possible_solutions);
  if (!hasCurrentShape) {
    return null;
  }
  return ticket.analysis;
}

/** The fault in a few words. */
function problemHeadline(analysis) {
  if (analysis.headline) {
    return analysis.headline;
  }
  // Analyses made before the headline field existed fall back to the first
  // sentence of the summary, or all of it if no sentence ending is found.
  const firstSentenceMatch = analysis.issue_summary.match(/^.*?[.!?](?=\s|$)/);
  if (firstSentenceMatch) {
    return firstSentenceMatch[0];
  }
  return analysis.issue_summary;
}

/** What the customer thinks caused the fault, or "" if they did not say. */
function describeCustomerCause(ticket) {
  // Tickets created before the repair form have no cause.
  if (!ticket.cause) {
    return "";
  }
  const causeParts = [];
  for (const tickedCause of ticket.cause.indications) {
    if (tickedCause) {
      causeParts.push(tickedCause);
    }
  }
  if (ticket.cause.details) {
    causeParts.push(ticket.cause.details);
  }
  return causeParts.join("; ");
}

// ------------------------------------------------ ticket: building the page

/** The device the customer picked on the form, as shown on the ticket. */
function pickedDeviceDisplay(ticket) {
  if (!ticket.device) {
    return deviceDisplay(null);
  }
  if (ticket.device.type === "other") {
    return deviceDisplay({ type: "other", label: "Other: " + ticket.device.label });
  }
  return deviceDisplay(ticket.device);
}

/** Shown in place of the analysis when there is none. */
function missingAnalysisNotice(ticket) {
  const noticeText = isBeingAnalysed(ticket) ? "Analysis in progress…" : "No analysis available.";
  return element("p", { class: "prose muted" }, noticeText);
}

/**
 * Tier 2: each suggested step shows its title; opening it gives the reasoning.
 * Returns null if the analysis suggested no steps.
 */
function buildSuggestedSteps(analysis) {
  if (analysis.possible_solutions.length === 0) {
    return null;
  }

  const stepSections = [];
  analysis.possible_solutions.forEach((solution, stepNumber) => {
    const likelihoodLabel = LIKELIHOOD_LABEL[solution.likelihood] || solution.likelihood;
    const stepTitle = element(
      "span",
      { class: "title" },
      element("b", null, solution.title),
      element("span", { class: "badge " + solution.likelihood }, likelihoodLabel)
    );
    const stepReasoning = element("p", { class: "prose muted" }, solution.details);

    stepSections.push(
      collapsibleSection("step", "step-" + stepNumber, false, stepTitle, stepReasoning)
    );
  });
  return element("div", { class: "steps" }, stepSections);
}

/** Tier 1: what a technician needs before touching the device. */
function buildAtAGlanceCard(ticket, analysis) {
  let deviceFact;
  let problemFact;
  if (analysis) {
    deviceFact = element("dd", null, analysis.device);
    problemFact = element("dd", { class: "problem" }, problemHeadline(analysis));
  } else {
    deviceFact = element("dd", null, pickedDeviceDisplay(ticket));
    problemFact = element("dd", null, missingAnalysisNotice(ticket));
  }

  const atAGlanceCard = element(
    "section",
    { class: "card glance" },
    heading("devices", "At a glance"),
    element(
      "dl",
      { class: "facts" },
      element("dt", null, "Device"),
      deviceFact,
      element("dt", null, "Problem"),
      problemFact
    )
  );

  if (analysis) {
    atAGlanceCard.append(
      element("p", { class: "tier-label" }, "Suggested steps · select one for the reasoning")
    );

    const suggestedSteps = buildSuggestedSteps(analysis);
    if (suggestedSteps) {
      atAGlanceCard.append(
        suggestedSteps,
        element(
          "p",
          { class: "ai-note muted" },
          icon("auto_awesome"),
          " AI suggestions based on the customer's description and photos. Confirm with a hands-on diagnosis."
        )
      );
    } else {
      atAGlanceCard.append(element("p", { class: "prose muted" }, "No steps were suggested."));
    }
  }
  return atAGlanceCard;
}

/** Each uploaded photo with a download button and what the AI saw in it. */
function buildPhotoList(ticket, analysis) {
  if (ticket.files.length === 0) {
    return element("p", { class: "prose muted" }, "No photos were uploaded.");
  }

  const observationByFilename = new Map();
  if (analysis) {
    for (const photoObservation of analysis.photos) {
      observationByFilename.set(photoObservation.filename, photoObservation.observation);
    }
  }

  const photoItems = [];
  for (const fileRecord of ticket.files) {
    const nameAndSize = element(
      "div",
      { class: "name" },
      fileRecord.name,
      " ",
      element("span", { class: "muted" }, "· " + formatFileSize(fileRecord.size))
    );
    if (observationByFilename.has(fileRecord.name)) {
      nameAndSize.append(
        element("div", { class: "muted" }, observationByFilename.get(fileRecord.name))
      );
    }

    const downloadButton = element("button", null, icon("download"), "Download");
    downloadButton.addEventListener("click", () => {
      downloadFile(ticket.id, fileRecord.name, downloadButton);
    });

    photoItems.push(element("li", null, nameAndSize, downloadButton));
  }
  return element("ul", { class: "files" }, photoItems);
}

/** The line under a section's title hinting at what is inside. */
function sectionHint(hintText) {
  return element("span", { class: "hint" }, hintText);
}

/**
 * Tier 3: background, closed until wanted. Each header carries a one-line
 * hint of what is inside.
 */
function buildBackgroundSections(ticket, analysis) {
  const backgroundSections = [];

  if (analysis) {
    backgroundSections.push(
      collapsibleSection(
        "more",
        "full",
        false,
        [
          icon("error"),
          "Problem and cause in full",
          sectionHint("summary, likely cause, device the customer picked"),
        ],
        element(
          "div",
          { class: "body" },
          element(
            "dl",
            { class: "facts" },
            element("dt", null, "Summary"),
            element("dd", null, analysis.issue_summary),
            element("dt", null, "Likely cause"),
            element("dd", null, analysis.likely_cause),
            element("dt", null, "Identified as"),
            element("dd", null, analysis.device),
            element("dt", null, "Customer picked"),
            element("dd", null, pickedDeviceDisplay(ticket))
          )
        )
      )
    );
  }

  const photoCount = ticket.files.length;
  const photosHintText = photoCount > 0 ? `${photoCount} uploaded` : "none uploaded";
  const photosBody = element("div", { class: "body" });
  if (analysis && photoCount > 0) {
    photosBody.append(
      element("p", { class: "prose", style: "margin-bottom:8px" }, analysis.photos_summary)
    );
  }
  photosBody.append(buildPhotoList(ticket, analysis));
  backgroundSections.push(
    collapsibleSection(
      "more",
      "photos",
      false,
      [icon("photo_camera"), "Photos", sectionHint(photosHintText)],
      photosBody
    )
  );

  const customerWordsBody = element(
    "div",
    { class: "body" },
    element("p", { class: "prose verbatim" }, ticket.request)
  );
  const customerCause = describeCustomerCause(ticket);
  if (customerCause) {
    customerWordsBody.append(
      element(
        "p",
        { class: "prose", style: "margin-top:10px" },
        element("b", null, "What they think caused it: "),
        customerCause
      )
    );
  }
  // Without an analysis the customer's own words are all there is to read, so
  // this section starts open.
  const customerWordsStartOpen = !analysis;
  backgroundSections.push(
    collapsibleSection(
      "more",
      "words",
      customerWordsStartOpen,
      [icon("format_quote"), "Customer's own words", sectionHint(ticket.request)],
      customerWordsBody
    )
  );

  return backgroundSections;
}

/**
 * The "Mark as" list: the technician's own mark on the ticket. A ticket the
 * analysis flagged has none yet, so the list starts on a placeholder.
 */
function buildStatusPicker(ticket) {
  const statusSelect = element("select", null);
  statusSelect.addEventListener("change", () => setTicketStatus(ticket.id, statusSelect));

  const technicianHasMarkedIt = STAFF_STATUSES.includes(ticket.status);
  if (!technicianHasMarkedIt) {
    statusSelect.append(element("option", { value: "", selected: "", disabled: "" }, "Choose…"));
  }
  for (const staffStatus of STAFF_STATUSES) {
    const isCurrentStatus = staffStatus === ticket.status;
    statusSelect.append(
      element(
        "option",
        { value: staffStatus, selected: isCurrentStatus ? "" : null },
        STATUS_DISPLAY[staffStatus].label
      )
    );
  }

  return element("label", { class: "mark" }, "Mark as", statusSelect);
}

/** The ticket's ID and status, with the controls for changing them. */
function buildTicketHeader(ticket) {
  const ticketHeader = element(
    "div",
    { class: "ticket-head" },
    element("h1", null, ticket.id),
    statusBadge(ticket.status),
    element("span", { class: "spacer", style: "flex:1" })
  );

  // Nothing can be changed while the analysis is running.
  if (!isBeingAnalysed(ticket)) {
    const rerunButton = element("button", null, icon("refresh"), "Re-run analysis");
    rerunButton.addEventListener("click", () => rerunAnalysis(ticket.id, rerunButton));

    ticketHeader.append(buildStatusPicker(ticket), rerunButton);
  }
  return ticketHeader;
}

function buildTicketPage(ticket, analysis) {
  const backToListButton = element(
    "button",
    { class: "link" },
    icon("arrow_back"),
    "All repair requests"
  );
  backToListButton.addEventListener("click", () => {
    location.hash = "";
  });

  const customerLine = element(
    "p",
    { class: "muted", style: "margin:0" },
    `${ticket.customer.name} · ${ticket.customer.email} · received ${formatDateAndTime(ticket.created_at)}`
  );

  const ticketPage = element(
    "div",
    null,
    backToListButton,
    buildTicketHeader(ticket),
    customerLine
  );

  if (ticket.review_reason) {
    ticketPage.append(
      element(
        "div",
        { class: "notice" },
        icon("warning"),
        element("div", null, element("b", null, "Manual review: "), ticket.review_reason)
      )
    );
  }

  const { expandAllButton, updateButtonLabel } = buildExpandAllButton(ticketPage);
  ticketPage.append(
    buildAtAGlanceCard(ticket, analysis),
    element("div", { class: "more-bar" }, expandAllButton),
    ...buildBackgroundSections(ticket, analysis)
  );

  // Every section is in place now, so the button can say what it will do.
  updateButtonLabel();
  return ticketPage;
}

async function showTicket(ticketId) {
  let ticket;
  try {
    const response = await callStaffApi("/api/tickets/" + encodeURIComponent(ticketId));
    ticket = await response.json();
  } catch (error) {
    showLoadingError(error);
    return;
  }

  // The technician may have gone elsewhere while the ticket was loading.
  const thisTicketIsStillOpen = location.hash === "#/" + ticketId;
  if (!thisTicketIsStillOpen) {
    return;
  }
  signOutButton.hidden = false;

  // The remembered open and closed sections belong to one ticket only.
  const openedADifferentTicket = sectionChoices.ticketId !== ticketId;
  if (openedADifferentTicket) {
    sectionChoices = { ticketId, isOpenBySectionKey: new Map() };
  }

  const analysis = usableAnalysis(ticket);
  pageContent.replaceChildren(buildTicketPage(ticket, analysis));

  if (isBeingAnalysed(ticket)) {
    scheduleRefresh(() => showTicket(ticketId), TICKET_REFRESH_MILLISECONDS);
  }
}

// ---------------------------------------------------------------- routing

/** Show whichever page the address asks for: one ticket, or the list of them all. */
function showCurrentPage() {
  clearTimeout(refreshTimer);

  const isSignedIn = Boolean(sessionStorage.getItem(STAFF_KEY_STORAGE_NAME));
  if (!isSignedIn) {
    showSignIn();
    return;
  }

  // The address ends in "#/REQ-..." while a ticket is open, and in nothing otherwise.
  const ticketId = location.hash.replace(/^#\/?/, "");
  if (ticketId) {
    showTicket(ticketId);
  } else {
    showTicketList();
  }
}

window.addEventListener("hashchange", showCurrentPage);
showCurrentPage();
