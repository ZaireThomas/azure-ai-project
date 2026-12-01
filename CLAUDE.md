# Project notes for Claude

## Query log

Any user prompt beginning with `//` (or `//-`) is a query to document. After
answering it as usual, append a row to `Query_Log.xlsx` in the project root:

```powershell
.venv\Scripts\python.exe scripts\log_query.py "<query>" "<1-3 sentence summary of the answer>"
```

- Prompts without the prefix are handled normally and must not be logged.
- A prompt that is only `// previous message` means "log the message before this
  one"; it is not itself a query to log.

## Running locally

See `README.md`. `.\start.ps1` starts Azurite and the Functions host on port 7071.
`local.settings.json` holds the OpenAI key and is never committed.
