/**
 * Tests that the pages in web/ and the backend in src/ still agree.
 *
 * Run with:  npm test
 *
 * A few lists have to be written out twice, once for the browser and once for
 * the server: the device types, the causes, the photo limits and the statuses
 * a technician can choose. These tests fail if one copy is changed without the
 * other. They read the files in web/ as text; no browser is needed.
 */

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");

const { WEB_FILES } = require("../src/pages");
const { STAFF_STATUSES } = require("../src/tickets");
const {
  DEVICE_LABEL_BY_TYPE,
  CAUSE_LABEL_BY_KEY,
  MAX_PHOTO_COUNT,
  MAX_PHOTO_MEGABYTES,
} = require("../src/validation");

const WEB_FOLDER = path.join(__dirname, "..", "web");

/** The text of one file in web/, for example readWebFile("js/portal.js"). */
function readWebFile(relativePath) {
  return fs.readFileSync(path.join(WEB_FOLDER, relativePath), "utf8");
}

/** Every match of `pattern` in `text`, as a list of its captured groups. */
function findAll(text, pattern) {
  return [...text.matchAll(pattern)].map((match) => match.slice(1));
}

const portalHtml = readWebFile("html/portal.html");
const dashboardHtml = readWebFile("html/dashboard.html");
const portalScript = readWebFile("js/portal.js");
const dashboardScript = readWebFile("js/dashboard.js");
const sharedScript = readWebFile("js/shared.js");

// ------------------------------------------------------- the portal's form

test("the device dropdown offers exactly the devices the server accepts", () => {
  // The first option, "Choose a device…", has an empty value and is skipped.
  const options = findAll(portalHtml, /<option value="([^"]+)">([^<]+)<\/option>/g);
  const labelByTypeInPage = Object.fromEntries(options);

  assert.deepEqual(labelByTypeInPage, DEVICE_LABEL_BY_TYPE);
});

test("the cause checkboxes are exactly the causes the server accepts", () => {
  const checkboxes = findAll(
    portalHtml,
    /<input type="checkbox" name="causes" value="([^"]+)"> ([^<]+)<\/label>/g
  );
  const labelByKeyInPage = Object.fromEntries(checkboxes);

  assert.deepEqual(labelByKeyInPage, CAUSE_LABEL_BY_KEY);
});

test("every device type has an icon", () => {
  // shared.js touches nothing on the page, so it can be run here to read its table.
  const iconNameByDeviceType = vm.runInNewContext(`${sharedScript}; ICON_NAME_BY_DEVICE_TYPE`);

  assert.deepEqual(
    Object.keys(iconNameByDeviceType).sort(),
    Object.keys(DEVICE_LABEL_BY_TYPE).sort()
  );
});

test("the portal's photo limits are the server's", () => {
  const [[photoCountInPage]] = findAll(portalScript, /const MAX_PHOTO_COUNT = (\d+);/g);
  const [[megabytesInPage]] = findAll(portalScript, /const MAX_PHOTO_MEGABYTES = (\d+);/g);

  assert.equal(Number(photoCountInPage), MAX_PHOTO_COUNT);
  assert.equal(Number(megabytesInPage), MAX_PHOTO_MEGABYTES);
});

// ----------------------------------------------------------- the dashboard

test("the dashboard's 'Mark as' list offers the statuses the server accepts", () => {
  const [[listInPage]] = findAll(dashboardScript, /const STAFF_STATUSES = (\[[^\]]*\]);/g);

  assert.deepEqual(JSON.parse(listInPage), STAFF_STATUSES);
});

// --------------------------------------------------------------- both pages

test("the decorative backdrop is the same on both pages", () => {
  const backdropPattern = /<div class="backdrop"[\s\S]*?\n<\/div>/;
  const portalBackdrop = portalHtml.match(backdropPattern);
  const dashboardBackdrop = dashboardHtml.match(backdropPattern);

  assert.ok(portalBackdrop, "portal.html has no backdrop");
  assert.ok(dashboardBackdrop, "dashboard.html has no backdrop");
  assert.equal(portalBackdrop[0], dashboardBackdrop[0]);
});

test("every file in web/ is served, and every served file exists", () => {
  const filesOnDisk = [];
  for (const subfolderName of fs.readdirSync(WEB_FOLDER)) {
    for (const filename of fs.readdirSync(path.join(WEB_FOLDER, subfolderName))) {
      // A file belongs in the folder named after its extension: web/css/x.css.
      assert.equal(path.extname(filename), `.${subfolderName}`);
      filesOnDisk.push(filename);
    }
  }
  const filesServed = WEB_FILES.map((webFile) => webFile.filename);

  assert.deepEqual(filesServed.sort(), filesOnDisk.sort());
});

test("every stylesheet and script a page asks for has an address", () => {
  const routes = WEB_FILES.map((webFile) => `/${webFile.route}`);

  for (const pageHtml of [portalHtml, dashboardHtml]) {
    const stylesheets = findAll(pageHtml, /<link rel="stylesheet" href="(\/[^"]+)">/g);
    const scripts = findAll(pageHtml, /<script src="(\/[^"]+)">/g);
    const addressesAskedFor = [...stylesheets, ...scripts].flat();

    assert.ok(addressesAskedFor.length >= 4, "expected two stylesheets and two scripts");
    for (const address of addressesAskedFor) {
      assert.ok(routes.includes(address), `${address} is not in WEB_FILES`);
    }
  }
});
