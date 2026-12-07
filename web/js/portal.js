/**
 * The customer portal's script: checks the repair request form, sends it to
 * POST /api/submissions and shows the reference number that comes back.
 *
 * Loaded by web/html/portal.html after shared.js, which provides
 * BYTES_PER_MEGABYTE, ICON_NAME_BY_DEVICE_TYPE, formatFileSize and readJsonBody.
 */

// These limits match the ones the server enforces in src/validation.js.
const MAX_PHOTO_COUNT = 5;
const MAX_PHOTO_MEGABYTES = 8;
const MAX_PHOTO_BYTES = MAX_PHOTO_MEGABYTES * BYTES_PER_MEGABYTE;

const ICON_NAME_BEFORE_A_DEVICE_IS_CHOSEN = "devices";

const SUBMIT_BUTTON_TEXT = "Submit repair request";
const SUBMIT_BUTTON_TEXT_WHILE_SENDING = "Submitting…";

// The parts of the page the script reads or changes.
const repairForm = document.getElementById("form");
const nameInput = document.getElementById("name");
const emailInput = document.getElementById("email");
const deviceTypeSelect = document.getElementById("device_type");
const deviceIcon = document.getElementById("device-icon");
const otherDeviceSection = document.getElementById("other-wrap");
const otherDeviceInput = document.getElementById("device_other");
const requestTextarea = document.getElementById("request");
const photoInput = document.getElementById("photos");
const chosenPhotoList = document.getElementById("file-list");
const errorBox = document.getElementById("errors");
const submitButton = document.getElementById("send");
const submitButtonLabel = document.getElementById("send-label");
const confirmationSection = document.getElementById("done");
const ticketIdDisplay = document.getElementById("ticket-id");
const submitAnotherButton = document.getElementById("again");

/** Show these messages above the submit button, or hide the box if there are none. */
function showErrors(errorMessages) {
  errorBox.replaceChildren();

  const thereAreErrors = errorMessages.length > 0;
  if (thereAreErrors) {
    const messageList = document.createElement("ul");
    for (const errorMessage of errorMessages) {
      const listItem = document.createElement("li");
      listItem.textContent = errorMessage;
      messageList.append(listItem);
    }
    errorBox.append(messageList);
  }
  errorBox.hidden = !thereAreErrors;
}

/** Show the chosen device's icon, and the free-text box only for "Other". */
function updateDeviceFields() {
  const chosenDeviceType = deviceTypeSelect.value;
  deviceIcon.textContent =
    ICON_NAME_BY_DEVICE_TYPE[chosenDeviceType] || ICON_NAME_BEFORE_A_DEVICE_IS_CHOSEN;
  otherDeviceSection.hidden = chosenDeviceType !== "other";
}

/** List each chosen photo's name and size under the file picker. */
function showChosenPhotos() {
  chosenPhotoList.replaceChildren();
  for (const photo of photoInput.files) {
    const photoName = document.createElement("span");
    photoName.textContent = photo.name;

    const photoSize = document.createElement("span");
    photoSize.textContent = formatFileSize(photo.size);

    const listItem = document.createElement("li");
    listItem.append(photoName, photoSize);
    chosenPhotoList.append(listItem);
  }
}

/**
 * The problems that can be spotted before anything is sent.
 *
 * The server re-checks everything; this only saves a wasted upload.
 */
function findProblemsBeforeSending() {
  const problems = [];

  const nameIsEmpty = nameInput.value.trim() === "";
  if (nameIsEmpty) {
    problems.push("Your name is required.");
  }

  const emailIsEmpty = emailInput.value.trim() === "";
  const emailLooksValid = emailInput.checkValidity();
  if (emailIsEmpty || !emailLooksValid) {
    problems.push("A valid email address is required.");
  }

  const chosenDeviceType = deviceTypeSelect.value;
  const otherDeviceIsEmpty = otherDeviceInput.value.trim() === "";
  if (!chosenDeviceType) {
    problems.push("Please choose the type of device.");
  } else if (chosenDeviceType === "other" && otherDeviceIsEmpty) {
    problems.push("Please say what kind of device it is.");
  }

  const requestIsEmpty = requestTextarea.value.trim() === "";
  if (requestIsEmpty) {
    problems.push("Please describe what is wrong with the device.");
  }

  const chosenPhotos = photoInput.files;
  if (chosenPhotos.length > MAX_PHOTO_COUNT) {
    problems.push(`At most ${MAX_PHOTO_COUNT} photos can be attached.`);
  }
  for (const photo of chosenPhotos) {
    if (photo.size > MAX_PHOTO_BYTES) {
      problems.push(`'${photo.name}' is larger than ${MAX_PHOTO_MEGABYTES} MB.`);
    }
  }

  return problems;
}

/** Send the form to the server, then show the reference number or the errors. */
async function submitRepairRequest() {
  const problems = findProblemsBeforeSending();
  showErrors(problems);
  if (problems.length > 0) {
    return;
  }

  submitButton.disabled = true;
  submitButtonLabel.textContent = SUBMIT_BUTTON_TEXT_WHILE_SENDING;
  try {
    const response = await fetch("/api/submissions", {
      method: "POST",
      body: new FormData(repairForm),
    });
    const responseBody = await readJsonBody(response);

    if (!response.ok) {
      showErrors(responseBody.errors || ["Something went wrong. Please try again."]);
      return;
    }

    ticketIdDisplay.textContent = responseBody.id;
    repairForm.hidden = true;
    confirmationSection.hidden = false;
  } catch {
    showErrors(["Could not reach the server. Check your connection and try again."]);
  } finally {
    submitButton.disabled = false;
    submitButtonLabel.textContent = SUBMIT_BUTTON_TEXT;
  }
}

/** Swap the confirmation for an empty form, ready for another request. */
function startAnotherRequest() {
  repairForm.reset();
  updateDeviceFields();
  chosenPhotoList.replaceChildren();
  showErrors([]);
  confirmationSection.hidden = true;
  repairForm.hidden = false;
}

deviceTypeSelect.addEventListener("change", () => {
  updateDeviceFields();
  if (deviceTypeSelect.value === "other") {
    otherDeviceInput.focus();
  }
});

photoInput.addEventListener("change", showChosenPhotos);

repairForm.addEventListener("submit", (submitEvent) => {
  // Stop the browser sending the form itself and reloading the page.
  submitEvent.preventDefault();
  submitRepairRequest();
});

submitAnotherButton.addEventListener("click", startAnotherRequest);
