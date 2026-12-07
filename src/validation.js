/**
 * Checks on a repair request as it arrives from the portal's form.
 *
 * readSubmission turns the raw form into clean fields and photos, plus a list
 * of problems to show the customer. Nothing here saves anything.
 */

const path = require("node:path");

const BYTES_PER_MEGABYTE = 1024 * 1024;

const MAX_PHOTO_COUNT = 5;
const MAX_PHOTO_MEGABYTES = 8;
const MAX_PHOTO_BYTES = MAX_PHOTO_MEGABYTES * BYTES_PER_MEGABYTE;

const MAX_NAME_CHARS = 100;
const MAX_EMAIL_CHARS = 254;
const MAX_DEVICE_CHARS = 60;
const MAX_REQUEST_CHARS = 5000;
const MAX_CAUSE_DETAILS_CHARS = 1000;

// How much of an uploaded file's name is kept.
const MAX_FILENAME_STEM_CHARS = 80;
const MAX_FILENAME_EXTENSION_CHARS = 12;

// The portal's device dropdown and "what might have caused it" checkboxes.
// The keys are the form values in web/html/portal.html; the labels are what gets
// stored on the ticket. test/in-sync.test.js checks the two still agree.
const DEVICE_LABEL_BY_TYPE = {
  phone: "Phone",
  desktop: "Desktop",
  laptop: "Laptop",
  tablet: "Tablet",
  other: "Other",
};
const CAUSE_LABEL_BY_KEY = {
  drop: "Dropped or knocked",
  liquid: "Liquid or moisture",
  power: "Power surge or charging problem",
  heat: "Overheating",
  software: "Started after a software update or install",
  wear: "Gradual wear over time",
  unknown: "Not sure",
};

// Accepted photo types. The content type comes from this table, never from
// what the browser claims.
const CONTENT_TYPE_BY_EXTENSION = {
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".gif": "image/gif",
};

// Something, an @, something, a dot, something: with no spaces or second @.
const EMAIL_PATTERN = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;

// The first bytes that every file of each type starts with.
const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
const JPEG_SIGNATURE = [0xff, 0xd8, 0xff];

// ---------------------------------------------------------------- filenames

/** Drop any path and unusual characters from a browser-supplied filename. */
function sanitizeFilename(rawFilename) {
  // Keep only what follows the last slash, whichever kind of slash was used.
  const withForwardSlashes = rawFilename.replaceAll("\\", "/");
  const pathSegments = withForwardSlashes.split("/");
  const lastSegment = pathSegments[pathSegments.length - 1];

  const withSafeCharacters = lastSegment.replace(/[^A-Za-z0-9._ -]/g, "_");
  const withoutLeadingSpacesAndDots = withSafeCharacters.replace(/^[ .]+/, "");
  const cleanFilename = withoutLeadingSpacesAndDots.replace(/[ .]+$/, "");

  const lastDotPosition = cleanFilename.lastIndexOf(".");
  const hasExtension = lastDotPosition > 0;
  if (!hasExtension) {
    return cleanFilename.slice(0, MAX_FILENAME_STEM_CHARS);
  }

  const stem = cleanFilename.slice(0, lastDotPosition);
  const extensionWithDot = cleanFilename.slice(lastDotPosition);
  return (
    stem.slice(0, MAX_FILENAME_STEM_CHARS) + extensionWithDot.slice(0, MAX_FILENAME_EXTENSION_CHARS)
  );
}

/**
 * A filename no earlier photo in this submission has used, so two uploads with
 * the same name do not overwrite each other. A repeat of "crack.jpg" becomes
 * "crack-2.jpg", then "crack-3.jpg". Names differing only in case count as
 * the same.
 */
function makeUniqueFilename(filename, extension, namesAlreadyUsed) {
  const stem = filename.slice(0, filename.length - extension.length);

  let uniqueFilename = filename;
  let copyNumber = 2;
  while (namesAlreadyUsed.has(uniqueFilename.toLowerCase())) {
    uniqueFilename = `${stem}-${copyNumber}${extension}`;
    copyNumber = copyNumber + 1;
  }

  namesAlreadyUsed.add(uniqueFilename.toLowerCase());
  return uniqueFilename;
}

// ------------------------------------------------------------ file contents

/** True if the file begins with exactly these byte values. */
function startsWithBytes(fileBytes, expectedByteValues) {
  const expectedBytes = Buffer.from(expectedByteValues);
  const actualBytes = fileBytes.subarray(0, expectedBytes.length);
  return actualBytes.equals(expectedBytes);
}

/** True if this text appears in the file at this position. */
function hasTextAt(fileBytes, position, expectedText) {
  const actualBytes = fileBytes.subarray(position, position + expectedText.length);
  return actualBytes.toString("latin1") === expectedText;
}

/** Cheap check that a file's bytes agree with its extension. */
function contentMatchesExtension(extension, fileBytes) {
  switch (extension) {
    case ".png":
      return startsWithBytes(fileBytes, PNG_SIGNATURE);
    case ".jpg":
    case ".jpeg":
      return startsWithBytes(fileBytes, JPEG_SIGNATURE);
    case ".gif":
      return hasTextAt(fileBytes, 0, "GIF87a") || hasTextAt(fileBytes, 0, "GIF89a");
    case ".webp":
      return hasTextAt(fileBytes, 0, "RIFF") && hasTextAt(fileBytes, 8, "WEBP");
    default:
      return false;
  }
}

// ------------------------------------------------------------- text fields

/** One text field of the form with surrounding spaces removed, or "" if absent. */
function readTextField(form, fieldName) {
  const fieldValue = form.get(fieldName);
  if (typeof fieldValue !== "string") {
    return "";
  }
  return fieldValue.trim();
}

/**
 * The labels of the causes the customer ticked, each one once.
 *
 * The ticked causes are only a hint, so unknown values are dropped, not rejected.
 */
function readTickedCauseLabels(form) {
  const tickedCauseLabels = [];
  for (const causeKey of form.getAll("causes")) {
    const isKnownCause =
      typeof causeKey === "string" && Object.hasOwn(CAUSE_LABEL_BY_KEY, causeKey);
    if (!isKnownCause) {
      continue;
    }
    const causeLabel = CAUSE_LABEL_BY_KEY[causeKey];
    const alreadyListed = tickedCauseLabels.includes(causeLabel);
    if (!alreadyListed) {
      tickedCauseLabels.push(causeLabel);
    }
  }
  return tickedCauseLabels;
}

/** The problems with the text the customer typed, as messages to show them. */
function findTextFieldProblems(textFields) {
  const { name, email, deviceType, otherDeviceDescription, requestText, causeDetails } = textFields;
  const problems = [];

  if (!name) {
    problems.push("Your name is required.");
  } else if (name.length > MAX_NAME_CHARS) {
    problems.push(`Name must be ${MAX_NAME_CHARS} characters or fewer.`);
  }

  const emailLooksValid = EMAIL_PATTERN.test(email) && email.length <= MAX_EMAIL_CHARS;
  if (!emailLooksValid) {
    problems.push("A valid email address is required.");
  }

  const isKnownDeviceType = Object.hasOwn(DEVICE_LABEL_BY_TYPE, deviceType);
  if (!isKnownDeviceType) {
    problems.push("Please choose the type of device.");
  } else if (deviceType === "other") {
    if (!otherDeviceDescription) {
      problems.push("Please say what kind of device it is.");
    } else if (otherDeviceDescription.length > MAX_DEVICE_CHARS) {
      problems.push(`Device must be ${MAX_DEVICE_CHARS} characters or fewer.`);
    }
  }

  if (!requestText) {
    problems.push("Please describe what is wrong with the device.");
  } else if (requestText.length > MAX_REQUEST_CHARS) {
    problems.push(`The description must be ${MAX_REQUEST_CHARS} characters or fewer.`);
  }

  if (causeDetails.length > MAX_CAUSE_DETAILS_CHARS) {
    problems.push(
      `The note on how it happened must be ${MAX_CAUSE_DETAILS_CHARS} characters or fewer.`
    );
  }

  return problems;
}

// ------------------------------------------------------------------ photos

/**
 * Check the attached photos. Returns { photos, problems }: the photos that
 * passed, ready to save, and a message for each one that did not.
 */
async function readPhotos(form) {
  const photos = [];
  const problems = [];

  // Browsers send one empty part when no file is chosen; ignore those.
  const uploads = [];
  for (const formValue of form.getAll("photos")) {
    const isRealFile = typeof formValue !== "string" && Boolean(formValue.name);
    if (isRealFile) {
      uploads.push(formValue);
    }
  }

  if (uploads.length > MAX_PHOTO_COUNT) {
    problems.push(`At most ${MAX_PHOTO_COUNT} photos can be attached.`);
    return { photos, problems };
  }

  const namesAlreadyUsed = new Set();
  for (const upload of uploads) {
    const filename = sanitizeFilename(upload.name);
    const extension = path.extname(filename).toLowerCase();

    const isAcceptedType = Object.hasOwn(CONTENT_TYPE_BY_EXTENSION, extension);
    if (!isAcceptedType) {
      problems.push(`'${filename}': unsupported file type. Photos can be PNG, JPG, WEBP or GIF.`);
      continue;
    }
    if (upload.size === 0) {
      problems.push(`'${filename}' is empty.`);
      continue;
    }
    if (upload.size > MAX_PHOTO_BYTES) {
      problems.push(`'${filename}' is larger than ${MAX_PHOTO_MEGABYTES} MB.`);
      continue;
    }

    const photoBytes = Buffer.from(await upload.arrayBuffer());
    if (!contentMatchesExtension(extension, photoBytes)) {
      const fileTypeName = extension.slice(1).toUpperCase();
      problems.push(`'${filename}' does not look like a valid ${fileTypeName} file.`);
      continue;
    }

    photos.push({
      name: makeUniqueFilename(filename, extension, namesAlreadyUsed),
      size: photoBytes.length,
      content_type: CONTENT_TYPE_BY_EXTENSION[extension],
      bytes: photoBytes,
    });
  }

  return { photos, problems };
}

// -------------------------------------------------------------- the whole form

/**
 * Validate the form. Returns { fields, photos, errors }.
 *
 * `fields` is the customer's text, ready to go on a ticket. `photos` is a
 * list of { name, size, content_type, bytes }. `errors` is a list of messages
 * for the customer; the submission is only acceptable when it is empty.
 */
async function readSubmission(form) {
  const textFields = {
    name: readTextField(form, "name"),
    email: readTextField(form, "email"),
    deviceType: readTextField(form, "device_type"),
    otherDeviceDescription: readTextField(form, "device_other"),
    requestText: readTextField(form, "request"),
    causeDetails: readTextField(form, "cause_details"),
  };
  const tickedCauseLabels = readTickedCauseLabels(form);

  const textFieldProblems = findTextFieldProblems(textFields);
  const { photos, problems: photoProblems } = await readPhotos(form);
  const errors = [...textFieldProblems, ...photoProblems];

  // For "other", the label is whatever the customer typed.
  let deviceLabel;
  if (textFields.deviceType === "other") {
    deviceLabel = textFields.otherDeviceDescription;
  } else {
    deviceLabel = DEVICE_LABEL_BY_TYPE[textFields.deviceType];
  }

  const fields = {
    name: textFields.name,
    email: textFields.email,
    device: { type: textFields.deviceType, label: deviceLabel },
    request: textFields.requestText,
    cause: { indications: tickedCauseLabels, details: textFields.causeDetails },
  };
  return { fields, photos, errors };
}

module.exports = {
  readSubmission,
  DEVICE_LABEL_BY_TYPE,
  CAUSE_LABEL_BY_KEY,
  MAX_PHOTO_COUNT,
  MAX_PHOTO_MEGABYTES,
};
