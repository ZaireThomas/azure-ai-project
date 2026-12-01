"""Blob Storage access for submissions.

Everything lives in the storage account named by the AzureWebJobsStorage
setting, in two containers:

    tickets/<ticket_id>.json           the ticket record: customer details,
                                       status and the AI analysis
    uploads/<ticket_id>/<filename>     the customer's original files, untouched
"""

import json
import logging
import os

from azure.core.exceptions import ResourceExistsError, ResourceNotFoundError
from azure.storage.blob import BlobServiceClient, ContentSettings

# The storage library logs every request and response in full by default,
# which buries the app's own log lines.
logging.getLogger("azure.core.pipeline.policies.http_logging_policy").setLevel(
    logging.WARNING
)

TICKETS = "tickets"
UPLOADS = "uploads"

_service: BlobServiceClient | None = None


def _client() -> BlobServiceClient:
    """Connect once per worker process and make sure the containers exist."""
    global _service
    if _service is None:
        connection = os.environ.get("AzureWebJobsStorage")
        if not connection:
            raise RuntimeError("AzureWebJobsStorage is not set")
        service = BlobServiceClient.from_connection_string(connection)
        for container in (TICKETS, UPLOADS):
            try:
                service.create_container(container)
            except ResourceExistsError:
                pass
        _service = service
    return _service


def save_ticket(ticket: dict) -> None:
    _client().get_blob_client(TICKETS, f"{ticket['id']}.json").upload_blob(
        json.dumps(ticket, indent=2),
        overwrite=True,
        content_settings=ContentSettings(content_type="application/json"),
    )


def load_ticket(ticket_id: str) -> dict | None:
    try:
        blob = _client().get_blob_client(TICKETS, f"{ticket_id}.json")
        return json.loads(blob.download_blob().readall())
    except ResourceNotFoundError:
        return None


def list_tickets() -> list[dict]:
    """Every ticket, newest first.

    Reads one blob per ticket, which is fine at demo scale. A real deployment
    would keep an index (for example in Table Storage) instead.
    """
    container = _client().get_container_client(TICKETS)
    tickets = [
        json.loads(container.download_blob(blob.name).readall())
        for blob in container.list_blobs()
    ]
    tickets.sort(key=lambda t: t.get("created_at", ""), reverse=True)
    return tickets


def save_upload(ticket_id: str, filename: str, data: bytes, content_type: str) -> None:
    _client().get_blob_client(UPLOADS, f"{ticket_id}/{filename}").upload_blob(
        data,
        overwrite=True,
        content_settings=ContentSettings(content_type=content_type),
    )


def load_upload(ticket_id: str, filename: str) -> bytes | None:
    try:
        blob = _client().get_blob_client(UPLOADS, f"{ticket_id}/{filename}")
        return blob.download_blob().readall()
    except ResourceNotFoundError:
        return None
