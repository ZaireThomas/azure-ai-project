/**
 * The pages: the customer portal, the staff dashboard, and their stylesheets
 * and scripts, served from web/.
 */

const fs = require("node:fs/promises");
const path = require("node:path");

const { app } = require("@azure/functions");

const WEB_FOLDER = path.join(__dirname, "..", "web");

const CONTENT_TYPE_BY_EXTENSION = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
};

// Every file in web/ that a browser can ask for, and the address it is served
// at. A new file in web/ needs a line here before it can be loaded.
//
// Files are grouped by type, so portal.html is in web/html/, portal.css in
// web/css/ and portal.js in web/js/. The two pages are served without their
// folder or extension; everything else keeps both.
const WEB_FILES = [
  { functionName: "portal_page", route: "portal", filename: "portal.html" },
  { functionName: "dashboard_page", route: "dashboard", filename: "dashboard.html" },
  { functionName: "shared_css", route: "css/shared.css", filename: "shared.css" },
  { functionName: "portal_css", route: "css/portal.css", filename: "portal.css" },
  { functionName: "dashboard_css", route: "css/dashboard.css", filename: "dashboard.css" },
  { functionName: "shared_js", route: "js/shared.js", filename: "shared.js" },
  { functionName: "portal_js", route: "js/portal.js", filename: "portal.js" },
  { functionName: "dashboard_js", route: "js/dashboard.js", filename: "dashboard.js" },
];

/**
 * Serve one file from web/.
 *
 * The filename always comes from WEB_FILES, never from the request.
 */
async function serveWebFile(filename) {
  const extensionWithDot = path.extname(filename);
  const subfolderName = extensionWithDot.slice(1);
  const filePath = path.join(WEB_FOLDER, subfolderName, filename);

  const fileText = await fs.readFile(filePath, "utf8");
  return {
    body: fileText,
    headers: {
      "Content-Type": CONTENT_TYPE_BY_EXTENSION[extensionWithDot],
      "X-Content-Type-Options": "nosniff",
      "Cache-Control": "no-store",
    },
  };
}

for (const { functionName, route, filename } of WEB_FILES) {
  app.http(functionName, {
    methods: ["GET"],
    authLevel: "anonymous",
    route,
    handler: () => serveWebFile(filename),
  });
}

module.exports = { WEB_FILES };
