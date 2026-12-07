/**
 * Tests that nothing private is about to be published.
 *
 * Run with:  npm test
 *
 * The repository is public, so every file git tracks can be read by anyone.
 * These tests read those files, plus every chat transcript in query-log/
 * whether or not it has been added to git yet, and fail if one still holds an
 * API key, a personal email address, a Windows user folder or the live site's
 * address. A transcript must pass before it is committed.
 *
 * Transcripts are terminal output, so a long value is often split across
 * lines. The key checks therefore also look at each file with its line breaks
 * removed.
 */

const assert = require("node:assert/strict");
const { execFileSync } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");

const PROJECT_FOLDER = path.join(__dirname, "..");
const QUERY_LOG_FOLDER = path.join(PROJECT_FOLDER, "query-log");
const LOCAL_SETTINGS_PATH = path.join(PROJECT_FOLDER, "local.settings.json");

// Files with nothing readable in them, or written by a tool rather than a person.
const SKIPPED_EXTENSIONS = [".pdf", ".png", ".jpg", ".jpeg", ".gif", ".webp", ".xlsx"];
const SKIPPED_FILENAMES = ["package-lock.json"];

// How short a piece of the real key still counts as a leak.
const KEY_PIECE_CHARS = 12;

// Addresses that are fine to publish: invented customers and automatic ones.
const ALLOWED_EMAIL_ENDINGS = ["@example.com", "@users.noreply.github.com", "@anthropic.com"];

// The made-up site name used in instructions, as in https://your-app.azurewebsites.net.
const ALLOWED_SITE_NAMES = ["your-app"];

/** Every file to check, as a path from the project folder with forward slashes. */
function listFilesToCheck() {
  const trackedFiles = execFileSync("git", ["ls-files", "-z"], { cwd: PROJECT_FOLDER })
    .toString("utf8")
    .split("\0")
    .filter(Boolean);

  const transcripts = fs
    .readdirSync(QUERY_LOG_FOLDER)
    .filter((filename) => filename.endsWith(".txt"))
    .map((filename) => `query-log/${filename}`);

  const everyFile = new Set([...trackedFiles, ...transcripts]);
  return [...everyFile].filter((relativePath) => {
    const extension = path.extname(relativePath).toLowerCase();
    const filename = path.basename(relativePath);
    const fileExists = fs.existsSync(path.join(PROJECT_FOLDER, relativePath));
    return (
      fileExists && !SKIPPED_EXTENSIONS.includes(extension) && !SKIPPED_FILENAMES.includes(filename)
    );
  });
}

/** The file's text, and the same text with wrapped lines joined back together. */
function readFileBothWays(relativePath) {
  const text = fs.readFileSync(path.join(PROJECT_FOLDER, relativePath), "utf8");
  const textWithLinesJoined = text.replace(/\r?\n[ \t│]*/g, "");
  return { text, textWithLinesJoined };
}

/** The real OpenAI key on this machine, or "" if there is none to compare with. */
function readLocalOpenAiKey() {
  if (!fs.existsSync(LOCAL_SETTINGS_PATH)) {
    return "";
  }
  const settings = JSON.parse(fs.readFileSync(LOCAL_SETTINGS_PATH, "utf8"));
  const key = (settings.Values && settings.Values.OPENAI_API_KEY) || "";
  return key.startsWith("sk-") ? key : "";
}

const filesToCheck = listFilesToCheck();

test("no file holds something shaped like an OpenAI key", () => {
  for (const relativePath of filesToCheck) {
    const { textWithLinesJoined } = readFileBothWays(relativePath);
    const keyShapedStrings = textWithLinesJoined.match(/sk-[A-Za-z0-9_-]{16,}/g) || [];

    assert.equal(keyShapedStrings.length, 0, `${relativePath} holds an OpenAI key`);
  }
});

test("no file holds any piece of the real key in local.settings.json", (context) => {
  const localKey = readLocalOpenAiKey();
  if (!localKey) {
    context.skip("there is no key in local.settings.json to compare with");
    return;
  }

  const keyPieces = [];
  for (let start = 0; start + KEY_PIECE_CHARS <= localKey.length; start = start + 1) {
    keyPieces.push(localKey.slice(start, start + KEY_PIECE_CHARS));
  }

  for (const relativePath of filesToCheck) {
    const { textWithLinesJoined } = readFileBothWays(relativePath);
    const pieceFound = keyPieces.some((keyPiece) => textWithLinesJoined.includes(keyPiece));

    assert.equal(pieceFound, false, `${relativePath} holds part of the real OpenAI key`);
  }
});

test("no file holds a personal email address", () => {
  const anyEmailPattern = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.(?:com|net|org|edu)(?![A-Za-z])/g;
  // With lines joined, the text after an address runs straight on from it, so
  // only the well-known mail providers are looked for there.
  const mailProviderPattern =
    /[A-Za-z0-9._%+-]*@(?:gmail|outlook|hotmail|yahoo|icloud|live|proton)\.(?:com|me)/gi;

  for (const relativePath of filesToCheck) {
    const { text, textWithLinesJoined } = readFileBothWays(relativePath);
    const emailsFound = [
      ...(text.match(anyEmailPattern) || []),
      ...(textWithLinesJoined.match(mailProviderPattern) || []),
    ];
    const personalEmails = emailsFound.filter(
      (email) => !ALLOWED_EMAIL_ENDINGS.some((ending) => email.toLowerCase().endsWith(ending))
    );

    assert.equal(personalEmails.length, 0, `${relativePath} holds an email address`);
  }
});

test("no file names a Windows user folder", () => {
  // A name straight after "Users\" or "Users/" in a path, unless it is the
  // [REDACTED-USER] marker. (Spelled out rather than shown, so that this file
  // does not fail its own check.)
  const userFolderPattern = /Users[\\/]+(?!\[REDACTED-USER\])[A-Za-z0-9._-]+/g;

  for (const relativePath of filesToCheck) {
    const { text } = readFileBothWays(relativePath);
    const userFolders = text.match(userFolderPattern) || [];

    assert.equal(userFolders.length, 0, `${relativePath} names a Windows user folder`);
  }
});

test("no file gives the live site's address", () => {
  const sitePattern = /([A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*)\.azurewebsites\.net/g;

  for (const relativePath of filesToCheck) {
    const { textWithLinesJoined } = readFileBothWays(relativePath);
    const siteNames = [...textWithLinesJoined.matchAll(sitePattern)].map((match) => match[1]);
    const realSiteNames = siteNames.filter((siteName) => !ALLOWED_SITE_NAMES.includes(siteName));

    assert.equal(realSiteNames.length, 0, `${relativePath} gives a real azurewebsites.net address`);
  }
});
