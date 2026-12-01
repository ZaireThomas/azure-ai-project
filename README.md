# Document intake and analysis

An Azure Functions app (Python) that takes customer submissions with supporting
documents, analyses them with OpenAI, and shows the results on a staff dashboard.

| Path | What it is |
| --- | --- |
| `function_app.py` | HTTP routes, the queue worker, and the chat endpoint |
| `analysis.py` | The OpenAI step: turns one submission into a structured analysis |
| `store.py` | Blob Storage access for tickets and uploaded files |
| `web/` | The customer portal and staff dashboard pages |
| `scripts/log_query.py` | Appends a row to `Query_Log.xlsx` |
| `start.ps1` | Starts Azurite and the Functions host together |

## Setting up on a new machine

Install these once:

- Python 3.12
- Node.js (needed for Azurite)
- Azure Functions Core Tools v4: `winget install Microsoft.Azure.FunctionsCoreTools`
- Azurite, the local stand-in for Azure Storage: `npm install -g azurite`

Then, in the project folder:

```powershell
py -3.12 -m venv .venv
.venv\Scripts\Activate.ps1
pip install -r requirements.txt -r requirements-dev.txt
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
