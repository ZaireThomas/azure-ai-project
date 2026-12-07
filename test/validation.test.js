/**
 * Tests for src/validation.js: the checks on a repair request as it arrives
 * from the portal's form.
 *
 * Run with:  npm test
 *
 * Each test builds a form the way a browser would, hands it to readSubmission
 * and looks at what comes back. Nothing is saved and nothing is sent anywhere.
 */

const assert = require("node:assert/strict");
const test = require("node:test");

const { readSubmission } = require("../src/validation");

const BYTES_PER_MEGABYTE = 1024 * 1024;

// The first bytes of a real PNG and a real JPEG, followed by a little filler.
const PNG_BYTES = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4]);
const JPEG_BYTES = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4]);

/** The text fields of a form that passes every check. */
const VALID_TEXT_FIELDS = {
  name: "Ada Lovelace",
  email: "ada@example.com",
  device_type: "laptop",
  request: "The screen flickers when the lid is moved.",
};

/**
 * A form with these text fields, ticked causes and photos.
 * Each photo is { name, bytes }.
 */
function buildForm(textFields, { causes = [], photos = [] } = {}) {
  const form = new FormData();
  for (const [fieldName, fieldValue] of Object.entries(textFields)) {
    form.append(fieldName, fieldValue);
  }
  for (const causeKey of causes) {
    form.append("causes", causeKey);
  }
  for (const photo of photos) {
    form.append("photos", new File([photo.bytes], photo.name));
  }
  return form;
}

// ------------------------------------------------------------- text fields

test("a complete form passes and comes back as ticket fields", async () => {
  const form = buildForm({ ...VALID_TEXT_FIELDS, cause_details: "  It fell off a desk.  " });
  const { fields, photos, errors } = await readSubmission(form);

  assert.deepEqual(errors, []);
  assert.deepEqual(photos, []);
  assert.deepEqual(fields, {
    name: "Ada Lovelace",
    email: "ada@example.com",
    device: { type: "laptop", label: "Laptop" },
    request: "The screen flickers when the lid is moved.",
    cause: { indications: [], details: "It fell off a desk." },
  });
});

test("an empty form gets one message per required field", async () => {
  const { errors } = await readSubmission(buildForm({}));

  assert.deepEqual(errors, [
    "Your name is required.",
    "A valid email address is required.",
    "Please choose the type of device.",
    "Please describe what is wrong with the device.",
  ]);
});

test("an email address without a dot after the @ is refused", async () => {
  const form = buildForm({ ...VALID_TEXT_FIELDS, email: "ada@example" });
  const { errors } = await readSubmission(form);

  assert.deepEqual(errors, ["A valid email address is required."]);
});

test("a device type that is not in the dropdown is refused", async () => {
  const form = buildForm({ ...VALID_TEXT_FIELDS, device_type: "toaster" });
  const { errors } = await readSubmission(form);

  assert.deepEqual(errors, ["Please choose the type of device."]);
});

test("'other' needs a description, which becomes the device's label", async () => {
  const withoutDescription = buildForm({ ...VALID_TEXT_FIELDS, device_type: "other" });
  const refused = await readSubmission(withoutDescription);
  assert.deepEqual(refused.errors, ["Please say what kind of device it is."]);

  const withDescription = buildForm({
    ...VALID_TEXT_FIELDS,
    device_type: "other",
    device_other: "Games console",
  });
  const accepted = await readSubmission(withDescription);
  assert.deepEqual(accepted.errors, []);
  assert.deepEqual(accepted.fields.device, { type: "other", label: "Games console" });
});

test("a description over 5000 characters is refused", async () => {
  const form = buildForm({ ...VALID_TEXT_FIELDS, request: "x".repeat(5001) });
  const { errors } = await readSubmission(form);

  assert.deepEqual(errors, ["The description must be 5000 characters or fewer."]);
});

test("ticked causes are stored as labels, once each, and unknown ones are dropped", async () => {
  const form = buildForm(VALID_TEXT_FIELDS, { causes: ["drop", "liquid", "drop", "made-up"] });
  const { fields, errors } = await readSubmission(form);

  assert.deepEqual(errors, []);
  assert.deepEqual(fields.cause.indications, ["Dropped or knocked", "Liquid or moisture"]);
});

// ------------------------------------------------------------------ photos

test("a real PNG and a real JPEG are accepted", async () => {
  const form = buildForm(VALID_TEXT_FIELDS, {
    photos: [
      { name: "front.png", bytes: PNG_BYTES },
      { name: "back.JPG", bytes: JPEG_BYTES },
    ],
  });
  const { photos, errors } = await readSubmission(form);

  assert.deepEqual(errors, []);
  assert.deepEqual(
    photos.map((photo) => [photo.name, photo.content_type, photo.size]),
    [
      ["front.png", "image/png", PNG_BYTES.length],
      ["back.JPG", "image/jpeg", JPEG_BYTES.length],
    ]
  );
});

test("a file whose contents do not match its extension is refused", async () => {
  const form = buildForm(VALID_TEXT_FIELDS, {
    photos: [{ name: "not-really.png", bytes: Buffer.from("just some text") }],
  });
  const { photos, errors } = await readSubmission(form);

  assert.deepEqual(photos, []);
  assert.deepEqual(errors, ["'not-really.png' does not look like a valid PNG file."]);
});

test("a file that is not a photo is refused", async () => {
  const form = buildForm(VALID_TEXT_FIELDS, {
    photos: [{ name: "invoice.pdf", bytes: Buffer.from("%PDF-1.7") }],
  });
  const { photos, errors } = await readSubmission(form);

  assert.deepEqual(photos, []);
  assert.deepEqual(errors, [
    "'invoice.pdf': unsupported file type. Photos can be PNG, JPG, WEBP or GIF.",
  ]);
});

test("an empty photo and a photo over 8 MB are refused", async () => {
  const tooBig = Buffer.alloc(8 * BYTES_PER_MEGABYTE + 1);
  PNG_BYTES.copy(tooBig);

  const form = buildForm(VALID_TEXT_FIELDS, {
    photos: [
      { name: "empty.png", bytes: Buffer.alloc(0) },
      { name: "huge.png", bytes: tooBig },
    ],
  });
  const { photos, errors } = await readSubmission(form);

  assert.deepEqual(photos, []);
  assert.deepEqual(errors, ["'empty.png' is empty.", "'huge.png' is larger than 8 MB."]);
});

test("more than five photos are refused", async () => {
  const sixPhotos = [];
  for (let photoNumber = 1; photoNumber <= 6; photoNumber = photoNumber + 1) {
    sixPhotos.push({ name: `photo-${photoNumber}.png`, bytes: PNG_BYTES });
  }
  const { photos, errors } = await readSubmission(
    buildForm(VALID_TEXT_FIELDS, { photos: sixPhotos })
  );

  assert.deepEqual(photos, []);
  assert.deepEqual(errors, ["At most 5 photos can be attached."]);
});

test("two photos with the same name are both kept, under different names", async () => {
  const form = buildForm(VALID_TEXT_FIELDS, {
    photos: [
      { name: "crack.png", bytes: PNG_BYTES },
      { name: "CRACK.png", bytes: PNG_BYTES },
    ],
  });
  const { photos, errors } = await readSubmission(form);

  assert.deepEqual(errors, []);
  assert.deepEqual(
    photos.map((photo) => photo.name),
    ["crack.png", "CRACK-2.png"]
  );
});

test("folders and unusual characters are removed from a photo's name", async () => {
  const form = buildForm(VALID_TEXT_FIELDS, {
    photos: [{ name: "..\\..\\secret/my <best> photo.png", bytes: PNG_BYTES }],
  });
  const { photos, errors } = await readSubmission(form);

  assert.deepEqual(errors, []);
  assert.equal(photos[0].name, "my _best_ photo.png");
});
