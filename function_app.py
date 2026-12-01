"""Document intake and analysis backend.

Pages
    GET  /portal                       customer submission form
    GET  /dashboard                    staff dashboard (asks for the staff key)

Customer API
    POST /api/submissions              multipart form: name, email, request,
                                       documents (0-5 files) -> {"id", "status"}

Staff API (every call needs the X-Staff-Key header)
    GET  /api/tickets                  all submissions, newest first
    GET  /api/tickets/{id}             one ticket with its analysis
    GET  /api/tickets/{id}/file?name=  download one uploaded file
    POST /api/tickets/{id}/reanalyze   run the AI analysis again

Background
    Queue "analysis-jobs"              one message per ticket; `process`
                                       picks it up and calls OpenAI

A ticket's status is one of: pending, processing, completed, manual_review.
"""

import asyncio
import hmac
import json
import logging
import os
import pathlib
import re
import secrets
from datetime import datetime, timezone

import azure.functions as func
from agents import Agent, Runner

import analysis
import store

# Pages and the submission endpoint are public; the staff endpoints check the
# staff key themselves (see _staff_only).
app = func.FunctionApp(http_auth_level=func.AuthLevel.ANONYMOUS)

WEB_DIR = pathlib.Path(__file__).parent / "web"
QUEUE = "analysis-jobs"
STORAGE = "AzureWebJobsStorage"

MAX_FILES = 5
MAX_FILE_BYTES = 8 * 1024 * 1024
MAX_BODY_BYTES = 25 * 1024 * 1024
MAX_NAME_CHARS = 100
MAX_REQUEST_CHARS = 5000

# Accepted upload types. The content type comes from this table, never from
# what the browser claims.
ALLOWED_TYPES = {
    ".pdf": "application/pdf",
    ".png": "image/png",
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
    ".webp": "image/webp",
    ".gif": "image/gif",
    ".txt": "text/plain",
    ".md": "text/plain",
    ".csv": "text/csv",
}

TICKET_ID = re.compile(r"^REQ-\d{8}-[0-9A-F]{8}$")
EMAIL = re.compile(r"^[^@\s]+@[^@\s]+\.[^@\s]+$")


def _json(body, status: int = 200) -> func.HttpResponse:
    return func.HttpResponse(
        json.dumps(body), status_code=status, mimetype="application/json"
    )


def _now() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


# ---------------------------------------------------------------- pages


def _page(filename: str) -> func.HttpResponse:
    return func.HttpResponse(
        (WEB_DIR / filename).read_text(encoding="utf-8"),
        mimetype="text/html",
        headers={"X-Content-Type-Options": "nosniff", "Cache-Control": "no-store"},
    )


@app.route(route="portal", methods=["GET"])
def portal_page(req: func.HttpRequest) -> func.HttpResponse:
    return _page("portal.html")


@app.route(route="dashboard", methods=["GET"])
def dashboard_page(req: func.HttpRequest) -> func.HttpResponse:
    return _page("dashboard.html")


# ---------------------------------------------------------------- submitting


def _safe_filename(raw: str) -> str:
    """Drop any path and unusual characters from a browser-supplied filename."""
    name = raw.replace("\\", "/").rsplit("/", 1)[-1]
    name = re.sub(r"[^A-Za-z0-9._ -]", "_", name).strip(" .")
    stem, dot, ext = name.rpartition(".")
    return f"{stem[:80]}{dot}{ext}" if dot else name[:80]


def _content_matches(ext: str, data: bytes) -> bool:
    """Cheap check that a file's bytes agree with its extension."""
    if ext == ".pdf":
        return data.startswith(b"%PDF-")
    if ext == ".png":
        return data.startswith(b"\x89PNG\r\n\x1a\n")
    if ext in (".jpg", ".jpeg"):
        return data.startswith(b"\xff\xd8\xff")
    if ext == ".gif":
        return data.startswith((b"GIF87a", b"GIF89a"))
    if ext == ".webp":
        return data[:4] == b"RIFF" and data[8:12] == b"WEBP"
    return b"\x00" not in data  # text formats


def _read_submission(req: func.HttpRequest):
    """Validate the form. Returns (fields, files, errors)."""
    errors = []
    name = (req.form.get("name") or "").strip()
    email = (req.form.get("email") or "").strip()
    request_text = (req.form.get("request") or "").strip()

    if not name:
        errors.append("Your name is required.")
    elif len(name) > MAX_NAME_CHARS:
        errors.append(f"Name must be {MAX_NAME_CHARS} characters or fewer.")
    if not EMAIL.match(email) or len(email) > 254:
        errors.append("A valid email address is required.")
    if not request_text:
        errors.append("Please describe your request.")
    elif len(request_text) > MAX_REQUEST_CHARS:
        errors.append(f"Request must be {MAX_REQUEST_CHARS} characters or fewer.")

    # Browsers send one empty part when no file is chosen; ignore those.
    uploads = [u for u in req.files.getlist("documents") if u.filename]
    if len(uploads) > MAX_FILES:
        errors.append(f"At most {MAX_FILES} documents can be attached.")
        uploads = []

    files, used_names = [], set()
    for upload in uploads:
        safe = _safe_filename(upload.filename)
        ext = pathlib.PurePath(safe).suffix.lower()
        data = upload.read()
        if ext not in ALLOWED_TYPES:
            errors.append(
                f"'{safe}': unsupported file type. Allowed: PDF, PNG, JPG, "
                "WEBP, GIF, TXT, MD, CSV."
            )
        elif not data:
            errors.append(f"'{safe}' is empty.")
        elif len(data) > MAX_FILE_BYTES:
            errors.append(
                f"'{safe}' is larger than {MAX_FILE_BYTES // (1024 * 1024)} MB."
            )
        elif not _content_matches(ext, data):
            errors.append(f"'{safe}' does not look like a valid {ext[1:].upper()} file.")
        else:
            # Two uploads with the same name must not overwrite each other.
            stem, final, n = safe[: -len(ext)], safe, 2
            while final.lower() in used_names:
                final = f"{stem}-{n}{ext}"
                n += 1
            used_names.add(final.lower())
            files.append(
                {
                    "name": final,
                    "size": len(data),
                    "content_type": ALLOWED_TYPES[ext],
                    "data": data,
                }
            )

    fields = {"name": name, "email": email, "request": request_text}
    return fields, files, errors


@app.route(route="api/submissions", methods=["POST"])
@app.queue_output(arg_name="job", queue_name=QUEUE, connection=STORAGE)
def submit(req: func.HttpRequest, job: func.Out[str]) -> func.HttpResponse:
    if len(req.get_body()) > MAX_BODY_BYTES:
        return _json({"errors": ["The submission is too large."]}, 413)
    try:
        fields, files, errors = _read_submission(req)
    except Exception:
        logging.exception("Could not parse submission")
        return _json({"errors": ["The submission could not be read."]}, 400)
    if errors:
        return _json({"errors": errors}, 400)

    now = datetime.now(timezone.utc)
    ticket_id = f"REQ-{now:%Y%m%d}-{secrets.token_hex(4).upper()}"

    # Originals first, then the ticket record, then the queue message, so a
    # ticket never points at files that were not saved.
    for f in files:
        store.save_upload(ticket_id, f["name"], f.pop("data"), f["content_type"])
    store.save_ticket(
        {
            "id": ticket_id,
            "created_at": _now(),
            "updated_at": _now(),
            "status": "pending",
            "customer": {"name": fields["name"], "email": fields["email"]},
            "request": fields["request"],
            "files": files,
            "analysis": None,
            "review_reason": None,
        }
    )
    job.set(ticket_id)
    logging.info("Created ticket %s with %d file(s)", ticket_id, len(files))
    return _json({"id": ticket_id, "status": "pending"}, 202)


# ---------------------------------------------------------------- analysing


def _update(ticket: dict, **changes) -> None:
    ticket.update(changes, updated_at=_now())
    store.save_ticket(ticket)


@app.queue_trigger(arg_name="msg", queue_name=QUEUE, connection=STORAGE)
async def process(msg: func.QueueMessage) -> None:
    # Async so the OpenAI call runs on the worker's long-lived event loop.
    # Storage calls are blocking, so they go to a thread to keep that loop free.
    ticket_id = msg.get_body().decode()
    ticket = await asyncio.to_thread(store.load_ticket, ticket_id)
    if ticket is None:
        logging.error("Queue message for unknown ticket %s", ticket_id)
        return

    await asyncio.to_thread(_update, ticket, status="processing", review_reason=None)
    try:
        files = []
        for info in ticket["files"]:
            data = await asyncio.to_thread(store.load_upload, ticket_id, info["name"])
            if data is None:
                raise FileNotFoundError(info["name"])
            files.append((info, data))
        result = await analysis.analyze(ticket, files)
    except Exception as exc:
        # Do not rethrow: a failed analysis goes to a person rather than
        # being retried by the queue. Staff can re-run it from the dashboard.
        logging.exception("Analysis failed for %s", ticket_id)
        if not os.environ.get("OPENAI_API_KEY"):
            reason = "Automatic analysis could not run: no OpenAI API key is configured on the server."
        else:
            reason = f"Automatic analysis failed ({type(exc).__name__}). Review the original files."
        await asyncio.to_thread(
            _update, ticket, status="manual_review", review_reason=reason
        )
        return

    flagged = result["needs_manual_review"]
    await asyncio.to_thread(
        _update,
        ticket,
        analysis=result,
        status="manual_review" if flagged else "completed",
        review_reason=(result["review_reason"] or "Flagged by the analysis.") if flagged else None,
    )
    logging.info("Ticket %s analysed: %s", ticket_id, ticket["status"])


# ---------------------------------------------------------------- staff API


def _staff_only(req: func.HttpRequest) -> func.HttpResponse | None:
    """Return an error response unless the request carries the staff key.

    Bare-bones access control: one shared key in the STAFF_ACCESS_KEY setting.
    Replace with real sign-in (Microsoft Entra ID / App Service
    Authentication) before putting real customer data behind it.
    """
    expected = os.environ.get("STAFF_ACCESS_KEY", "")
    if not expected:
        return _json({"error": "Dashboard access is not configured on the server."}, 503)
    supplied = req.headers.get("X-Staff-Key", "")
    if not hmac.compare_digest(supplied.encode(), expected.encode()):
        return _json({"error": "Not authorised."}, 401)
    return None


def _load_for_staff(req: func.HttpRequest):
    """Shared start of every per-ticket staff call. Returns (ticket, error)."""
    denied = _staff_only(req)
    if denied:
        return None, denied
    ticket_id = req.route_params.get("id", "")
    ticket = store.load_ticket(ticket_id) if TICKET_ID.match(ticket_id) else None
    if ticket is None:
        return None, _json({"error": "Ticket not found."}, 404)
    return ticket, None


@app.route(route="api/tickets", methods=["GET"])
def list_tickets(req: func.HttpRequest) -> func.HttpResponse:
    denied = _staff_only(req)
    if denied:
        return denied
    rows = []
    for t in store.list_tickets():
        summary = (t.get("analysis") or {}).get("request_summary") or t["request"]
        rows.append(
            {
                "id": t["id"],
                "created_at": t["created_at"],
                "status": t["status"],
                "customer_name": t["customer"]["name"],
                "preview": summary[:160],
                "file_count": len(t["files"]),
            }
        )
    return _json(rows)


@app.route(route="api/tickets/{id}", methods=["GET"])
def get_ticket(req: func.HttpRequest) -> func.HttpResponse:
    ticket, error = _load_for_staff(req)
    return error or _json(ticket)


@app.route(route="api/tickets/{id}/file", methods=["GET"])
def get_file(req: func.HttpRequest) -> func.HttpResponse:
    ticket, error = _load_for_staff(req)
    if error:
        return error
    # Only names recorded on the ticket can be fetched.
    wanted = req.params.get("name", "")
    info = next((f for f in ticket["files"] if f["name"] == wanted), None)
    data = store.load_upload(ticket["id"], info["name"]) if info else None
    if data is None:
        return _json({"error": "File not found."}, 404)
    return func.HttpResponse(
        data,
        mimetype=info["content_type"],
        headers={
            "Content-Disposition": f'attachment; filename="{info["name"]}"',
            "X-Content-Type-Options": "nosniff",
        },
    )


@app.route(route="api/tickets/{id}/reanalyze", methods=["POST"])
@app.queue_output(arg_name="job", queue_name=QUEUE, connection=STORAGE)
def reanalyze(req: func.HttpRequest, job: func.Out[str]) -> func.HttpResponse:
    ticket, error = _load_for_staff(req)
    if error:
        return error
    if ticket["status"] in ("pending", "processing"):
        return _json({"error": "This ticket is already being analysed."}, 409)
    _update(ticket, status="pending", review_reason=None)
    job.set(ticket["id"])
    return _json({"id": ticket["id"], "status": "pending"}, 202)


# ---------------------------------------------------------------- chat
# The original single-turn chat endpoint, unchanged apart from its route now
# spelling out "api/" (host.json no longer adds that prefix automatically).

chat_agent = Agent(
    name="Assistant",
    instructions=os.environ.get(
        "AGENT_INSTRUCTIONS",
        "You are a helpful assistant. Answer clearly and concisely.",
    ),
    model=os.environ.get("OPENAI_MODEL", "gpt-5-mini"),
)


@app.route(route="api/chat", methods=["POST"], auth_level=func.AuthLevel.FUNCTION)
async def chat(req: func.HttpRequest) -> func.HttpResponse:
    try:
        body = req.get_json()
    except ValueError:
        return _json({"error": "Request body must be JSON."}, 400)

    message = body.get("message") if isinstance(body, dict) else None
    if not isinstance(message, str) or not message.strip():
        return _json({"error": "'message' must be a non-empty string."}, 400)

    previous_response_id = body.get("previous_response_id")
    if previous_response_id is not None and not isinstance(previous_response_id, str):
        return _json({"error": "'previous_response_id' must be a string."}, 400)

    if not os.environ.get("OPENAI_API_KEY"):
        logging.error("OPENAI_API_KEY is not set")
        return _json({"error": "Server is missing its OpenAI API key."}, 500)

    try:
        # previous_response_id lets OpenAI carry the conversation history,
        # so the function itself stays stateless.
        result = await Runner.run(
            chat_agent, message, previous_response_id=previous_response_id
        )
    except Exception:
        logging.exception("Agent run failed")
        return _json({"error": "The agent failed to produce a reply."}, 502)

    return _json(
        {"reply": str(result.final_output), "response_id": result.last_response_id}
    )
