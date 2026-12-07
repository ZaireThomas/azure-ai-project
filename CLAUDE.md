# Project notes for Claude

## Query log

Any user prompt beginning with `//` (or `//-`) is a query to document. After
answering it as usual, add it to `query-log/Query_Log.html` by editing that file
directly. It is the log itself: there is no spreadsheet or script behind it, and
its styles are in its own `<style>` block.

Each query needs two additions, numbered one higher than the last entry (`N`
below), each placed just above its marker comment:

1. A contents line, above `<!-- next contents line goes above this comment -->`:

   ```html
         <li><a href="#q-N"><span class="n">N</span><span class="q">The query</span></a></li>
   ```

2. An entry, above `<!-- next entry goes above this comment -->`:

   ```html
         <article class="entry" id="q-N">
           <a class="number" href="#q-N" aria-label="Link to entry N">N</a>
           <div class="exchange">
             <ul class="topics" aria-label="Topics"><li class="topic">Deployment</li><li class="topic">Azure</li></ul>
             <p class="label">Asked</p>
             <h3 class="asked">The query</h3>
             <div class="answered">
             <div class="lead"><p class="label">Short answer</p><p>One or two sentences that answer the query on their own.</p></div>
             <ul><li><strong>Label:</strong> a supporting point, with <code>code</code> marked up.</li></ul>
             <h4>A subheading</h4>
             <ol><li>A step, when the answer was a procedure.</li></ol>
             <aside class="note"><p class="label">Note</p><p>A caveat, such as something left untested.</p></aside>
             </div>
           </div>
         </article>
   ```

- Only the short answer is required; use the bullets, steps, subheadings and
  note where they help, rather than one dense paragraph.
- Reuse the topic names already in the log where they fit.
- Escape `&`, `<` and `>` in the query and answer text. The page shows no dates.
- The log is published with the repository. Never write a key, password or
  other secret value into it, even when the query contains one: write
  `[redacted]` in its place. Leave out account names, private links and the
  live site's address too.

- Prompts without the prefix are handled normally and must not be logged.
- A prompt that is only `// previous message` means "log the message before this
  one"; it is not itself a query to log.

## Running locally

See `README.md`. `.\start.ps1` starts Azurite and the Functions host on port 7071.
`local.settings.json` holds the OpenAI key and is never committed.

The app is Node.js (`src/` and `web/`). `npm test` runs the checks in `test/`;
`npm run format` runs Prettier over the JavaScript and CSS.

`query-log/` holds `Query_Log.html`, `Control_Flow_Artifact.pdf` and chat
transcripts (`.txt`). It is separate from the app and is never deployed.

The repository is public. The transcripts in git were redacted before they were
added. A new export is ignored by git until it has been redacted, and must not
be committed as it is. To publish one:

1. Read the whole file. Values are often split across wrapped lines.
2. Replace every private value with a `[REDACTED-...]` marker: API and staff
   keys, email addresses, real names, the Windows username in paths, Azure
   tenant and subscription IDs, the storage account name and the live site's
   address.
3. Run `npm test`; `test/no-secrets.test.js` must pass.
4. Add it with `git add -f`.

Never quote a key or other secret from a transcript or from
`local.settings.json`.
