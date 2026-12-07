# Device repair intake and analysis

An Azure Functions app (Node.js) that takes customer repair requests (device,
description of the fault, likely cause and photos), analyses them with OpenAI,
and shows a summary and possible solutions on a staff dashboard.

## What is where

```
src/                    the backend (runs on Azure Functions)
  app.js                the entry point: lists every URL and loads the files below
  pages.js              serves the portal, the dashboard, their stylesheets and scripts
  submit.js             receives a repair request from the portal
  staff.js              the dashboard's API, and the staff key check
  queue.js              the background worker that analyses each new ticket
  validation.js         checks a submitted form and its photos
  tickets.js            what a ticket is; creating and updating one
  analysis.js           the OpenAI step: one repair request in, analysis out
  store.js              saving and loading tickets and photos (Blob Storage)
  http.js               the JSON response helper the API files share
web/                    the two pages customers and staff see
  html/
    portal.html         customer repair request form
    dashboard.html      staff dashboard
  css/
    shared.css          what both pages share: colours, font, backdrop, top bar
    portal.css          styles for the portal only
    dashboard.css       styles for the dashboard only
  js/
    shared.js           helpers both pages use
    portal.js           checks and sends the repair request form
    dashboard.js        the staff dashboard: sign in, ticket list, ticket view
test/                   automated checks, run with `npm test`
  validation.test.js    the form and photo checks in src/validation.js
  in-sync.test.js       things that must match between the pages and the backend
  no-secrets.test.js    that no published file holds a key or private details
query-log/              a record of building this (separate from the site, never
                        deployed)
  Query_Log.html        the log of questions asked along the way
  Control_Flow_Artifact.pdf
                        "Repair Request Flow", a two-page diagram of the system
  *.txt                 chat transcripts from building this, with keys and
                        private details replaced by [REDACTED-...] markers

scripts/
  seed-tickets.js       sends ten made-up repair requests, for testing

start.ps1               run the whole thing on this machine
package.json            the Node packages the backend needs, and the npm commands
host.json               Azure Functions settings
local.settings.json     your local settings and OpenAI key (not in git)
.funcignore             what is left out when deploying to Azure
.editorconfig           indentation and line endings, for any editor
.gitattributes          keeps line endings the same on every machine
.prettierrc.json        settings for Prettier, which formats the code
.vscode/                lets VS Code's Azure Functions extension run and debug the app
```

To change how the site looks, edit `web/css/`. To change what a page does in the
browser, edit `web/js/`. To change what the server does, edit `src/`. A new
file in `web/` also needs a line in `WEB_FILES` in `src/pages.js`.
`node_modules/` (installed packages) and `.azurite/` (local storage data) are
created on your machine and are not in git.

## Setting up on a new machine

Install these once:

- Node.js 20 or later
- Azure Functions Core Tools v4: `winget install Microsoft.Azure.FunctionsCoreTools`
- Azurite, the local stand-in for Azure Storage: `npm install -g azurite`

Then, in the project folder:

```powershell
npm install
Copy-Item local.settings.example.json local.settings.json
```

Open `local.settings.json` and replace `PASTE-YOUR-OPENAI-KEY-HERE` with a real
OpenAI API key. That file is ignored by git on purpose, so the key never ends up
in the repository. Bring the key over separately (a password manager works well)
or create a new one at <https://platform.openai.com/api-keys>.

## Running

```powershell
.\start.ps1
```

- Customer portal: <http://localhost:7071/portal>
- Staff dashboard: <http://localhost:7071/dashboard> (asks for the staff key, which
  is the `STAFF_ACCESS_KEY` value in `local.settings.json`)

Stop with Ctrl+C.

Submissions made locally are stored by Azurite in `.azurite/`, which is not in
git. Each machine starts with its own empty set of tickets.

To fill the dashboard with ten made-up repair requests while the app is running:

```powershell
node scripts/seed-tickets.js
```

Each one is analysed by OpenAI like a real request, so it uses a little of the
key's credit.

## Checking your changes

```powershell
npm test          # runs the checks in test/
npm run format    # tidies the layout of the JavaScript and CSS with Prettier
```

The tests need neither Azurite nor an OpenAI key, and cost nothing to run.

### Adding a chat transcript

A transcript exported into `query-log/` as a `.txt` file is ignored by git at
first, because a fresh export can contain the OpenAI key, your email address,
Azure IDs and the live site's address. To publish one:

1. Replace every private value in it with a marker such as `[REDACTED-EMAIL]`.
2. Run `npm test`. It reads every transcript in the folder and fails if one
   still holds a key, an email address, a Windows user folder or the live
   site's address.
3. Add it on purpose: `git add -f query-log/<name>.txt`, then commit.

## Deploying to Azure

Create a Function App with the **Node.js** runtime, then add these under
**Settings → Environment variables**: `OPENAI_API_KEY`, `OPENAI_MODEL` and
`STAFF_ACCESS_KEY` (a long random value, not the local `dev-staff-key`).

Publish from the project folder, after `npm install`:

```powershell
func azure functionapp publish <app-name>
```

`node_modules/` is uploaded with the code. `.funcignore` lists what is left out.
The upload includes Prettier, which the running app does not use. To leave it
out, run `npm prune --omit=dev` before publishing and `npm install` afterwards
to get it back.

## Query log

Open `query-log/Query_Log.html` in a browser to read the log. It is a single
self-contained file, styles included, and new entries are added by editing it
directly.
