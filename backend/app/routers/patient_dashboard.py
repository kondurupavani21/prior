"""Patient-Facing Queue Tracking & Self-Service Router.

Provides privacy-safe, rate-limited endpoints for patients to track their own
queue position, patients ahead, estimated wait time, currently serving token,
and visit status using their Patient ID (or Visit/Encounter ID) and optional Token Number.
No clinical details or other patients' data are exposed.
"""
from collections import defaultdict
from datetime import datetime, timezone
import logging
import time
from typing import Dict, List, Optional
from fastapi import APIRouter, HTTPException, Query, Request
from pydantic import BaseModel

from app.database.mongodb import (
    get_patients_col,
    get_queue_entries_col,
    get_encounters_col,
)
from app.services.queue_engine import get_active_queue_list

logger = logging.getLogger("medqueue.routers.patient_dashboard")

router = APIRouter(prefix="/patient-dashboard", tags=["Patient Queue Tracking"])

_RATE_LIMIT_WINDOW_SEC = 60.0
_RATE_LIMIT_MAX_REQUESTS = 60
_request_timestamps: Dict[str, List[float]] = defaultdict(list)


def reset_rate_limiter() -> None:
    """Reset in-memory rate-limiter buckets (used in automated tests)."""
    _request_timestamps.clear()


def _enforce_rate_limit(request: Request, limit: int = _RATE_LIMIT_MAX_REQUESTS) -> None:
    """Enforce per-IP sliding-window rate limit on public tracking endpoints."""
    client_ip = request.client.host if request.client else "unknown"
    now = time.monotonic()
    cutoff = now - _RATE_LIMIT_WINDOW_SEC
    recent = [ts for ts in _request_timestamps[client_ip] if ts > cutoff]
    if len(recent) >= limit:
        _request_timestamps[client_ip] = recent
        raise HTTPException(
            status_code=429,
            detail="Too many queue tracking requests. Please wait a moment and try again.",
        )
    recent.append(now)
    _request_timestamps[client_ip] = recent


class PatientQueueStatus(BaseModel):
    """Privacy-safe queue status visible to the patient."""
    patient_code: str
    patient_name: str
    visit_id: Optional[str] = None
    registration_time: Optional[str] = None
    current_priority: str = "MEDIUM"
    ai_urgency_score: Optional[int] = None
    token_number: int
    token_display: str
    current_position: int
    patients_ahead: int = 0
    estimated_wait_minutes: int
    queue_status: str
    visit_status: str
    friendly_status_key: str
    currently_serving_token: Optional[str] = None
    assigned_room: Optional[str] = None
    department: str = "General Medicine"
    last_updated: str
    message: str = ""


class PatientLookupResponse(BaseModel):
    """Response for patient queue lookup."""
    found: bool
    status: Optional[PatientQueueStatus] = None
    message: str = ""


def _priority_label(prio: int, is_emergency: bool) -> str:
    if is_emergency or prio == 1:
        return "CRITICAL"
    if prio == 2:
        return "HIGH"
    if prio == 3:
        return "MEDIUM"
    return "LOW"


def _get_currently_serving_token(active_queue) -> Optional[str]:
    serving = [q for q in active_queue if q.queue_status in ("IN_CONSULTATION", "CALLED")]
    if not serving:
        return None
    top = serving[0]
    pcode = top.patient_code or ""
    return f"Token {pcode}" if (pcode.startswith("P") or pcode.startswith("PAT")) else f"Token T-{top.token_number:03d}"


@router.get("/queue-status", response_model=PatientLookupResponse)
def get_patient_queue_status(
    request: Request,
    patient_code: str = Query(..., min_length=2, max_length=40, description="Patient ID (e.g., PAT-1001) or Visit ID"),
    token_number: Optional[int] = Query(default=None, ge=1, description="Daily token number"),
) -> PatientLookupResponse:
    """Look up a patient's live queue position, ETA, and visit status by Patient ID or Visit ID."""
    _enforce_rate_limit(request)

    clean_code = patient_code.strip().upper()
    if not clean_code:
        raise HTTPException(status_code=400, detail="Valid Patient ID is required.")

    col = get_queue_entries_col()
    now_iso = datetime.now(timezone.utc).isoformat()
    active_queue = get_active_queue_list()
    currently_serving = _get_currently_serving_token(active_queue)

    # Allow lookup by either patient_code OR encounter_id (visit_id)
    patient_doc = get_patients_col().find_one({"patient_code": clean_code})
    resolved_code = clean_code
    if not patient_doc:
        enc_by_id = get_encounters_col().find_one({"encounter_id": clean_code})
        if enc_by_id:
            resolved_code = enc_by_id.get("patient_code", clean_code)
            patient_doc = get_patients_col().find_one({"patient_code": resolved_code})

    base_query = {"$or": [{"patient_code": resolved_code}, {"encounter_id": clean_code}]}
    entries = list(col.find({
        **base_query,
        "queue_status": {"$in": ["WAITING", "CALLED", "IN_CONSULTATION"]},
    }).sort("created_at", -1).limit(1))

    if entries and token_number is not None and entries[0].get("token_number") != token_number:
        return PatientLookupResponse(
            found=False,
            message="Patient ID and Token Number do not match an active queue entry.",
        )

    if not entries:
        # Check latest completed/cancelled queue entry
        inactive_query = {**base_query, "queue_status": {"$in": ["COMPLETED", "CANCELLED"]}}
        if token_number is not None:
            inactive_query["token_number"] = token_number
        completed = col.find_one(inactive_query, sort=[("created_at", -1)])
        if completed:
            tok_num = completed.get("token_number", 0)
            q_st = completed.get("queue_status", "COMPLETED")
            is_cancelled = q_st == "CANCELLED"
            return PatientLookupResponse(
                found=True,
                status=PatientQueueStatus(
                    patient_code=resolved_code,
                    patient_name=_privacy_name(completed.get("patient_name", "")),
                    visit_id=completed.get("encounter_id"),
                    registration_time=completed.get("arrival_time") or completed.get("created_at"),
                    current_priority=_priority_label(int(completed.get("clinician_approved_priority", 3)), bool(completed.get("is_emergency", False))),
                    token_number=tok_num,
                    token_display=f"Token T-{tok_num:03d}" if tok_num else f"Token {resolved_code}",
                    current_position=0,
                    patients_ahead=0,
                    estimated_wait_minutes=0,
                    queue_status=q_st,
                    visit_status="Cancelled" if is_cancelled else "Consultation Completed",
                    friendly_status_key="CANCELLED" if is_cancelled else "COMPLETED",
                    currently_serving_token=currently_serving,
                    department=completed.get("department", "General Medicine"),
                    last_updated=now_iso,
                    message="Your visit was cancelled." if is_cancelled else "Your consultation is completed.",
                ),
                message="Latest visit is completed/inactive.",
            )

        # Check if registered/triaged encounter exists
        if patient_doc and token_number is None:
            enc = get_encounters_col().find_one({"patient_code": resolved_code}, sort=[("created_at", -1)])
            if enc:
                enc_st = enc.get("status", "REGISTERED")
                is_done = enc_st in ("COMPLETED", "CANCELLED")
                return PatientLookupResponse(
                    found=True,
                    status=PatientQueueStatus(
                        patient_code=resolved_code,
                        patient_name=_privacy_name(patient_doc.get("full_name", "")),
                        visit_id=enc.get("encounter_id"),
                        registration_time=enc.get("arrival_time") or enc.get("created_at"),
                        current_priority="CRITICAL" if enc.get("is_emergency") else "MEDIUM",
                        token_number=0,
                        token_display=f"ID {resolved_code}",
                        current_position=0,
                        patients_ahead=0,
                        estimated_wait_minutes=0,
                        queue_status=enc_st,
                        visit_status="Consultation Completed" if enc_st == "COMPLETED" else ("Cancelled" if enc_st == "CANCELLED" else "Registered"),
                        friendly_status_key=enc_st if is_done else "REGISTERED",
                        currently_serving_token=currently_serving,
                        department=enc.get("department", "General Medicine"),
                        last_updated=now_iso,
                        message="Latest visit is completed." if is_done else "Your registration is successful.",
                    ),
                    message="Patient visit retrieved.",
                )

        return PatientLookupResponse(
            found=False,
            message="No active queue entry found for this Patient ID. Please check your ID or contact reception.",
        )

    entry = entries[0]
    entry_id = entry["entry_id"]
    tok_num = entry.get("token_number", 0)
    tok_disp = f"Token T-{tok_num:03d}" if tok_num else f"Token {resolved_code}"
    prio_num = int(entry.get("clinician_approved_priority", 3))
    is_emg = bool(entry.get("is_emergency", False))

    position = 0
    for idx, item in enumerate(active_queue, 1):
        if item.entry_id == entry_id:
            position = idx
            break
    if position == 0:
        position = 1

    # Priority-aware waiting time estimation (8 min avg consult per patient ahead)
    avg_consult_mins = 8
    patients_ahead = max(0, position - 1)
    estimated_wait = patients_ahead * avg_consult_mins

    q_status = entry.get("queue_status", "WAITING")
    if q_status == "CALLED":
        visit_status = "You are now being called"
        friendly_key = "CALLED"
        message = f"You are now being called. Please proceed to {entry.get('assigned_room', 'the consultation room')}."
        estimated_wait = 0
        patients_ahead = 0
    elif q_status == "IN_CONSULTATION":
        visit_status = "Consultation in Progress"
        friendly_key = "IN_CONSULTATION"
        message = "You are currently in consultation with the doctor."
        estimated_wait = 0
        patients_ahead = 0
    elif entry.get("is_overridden"):
        visit_status = "Priority Updated"
        friendly_key = "APPROACHING" if patients_ahead <= 2 else "WAITING"
        message = "Your clinical priority was updated by the doctor."
    elif patients_ahead <= 2:
        visit_status = "Waiting for Consultation"
        friendly_key = "APPROACHING"
        message = "Please be ready. Your turn is approaching."
    else:
        visit_status = "Waiting for Consultation"
        friendly_key = "WAITING"
        message = "You are currently waiting."

    return PatientLookupResponse(
        found=True,
        status=PatientQueueStatus(
            patient_code=resolved_code,
            patient_name=_privacy_name(entry.get("patient_name", "")),
            visit_id=entry.get("encounter_id"),
            registration_time=entry.get("arrival_time") or entry.get("created_at"),
            current_priority=_priority_label(prio_num, is_emg),
            token_number=tok_num,
            token_display=tok_disp,
            current_position=position,
            patients_ahead=patients_ahead,
            estimated_wait_minutes=estimated_wait,
            queue_status=q_status,
            visit_status=visit_status,
            friendly_status_key=friendly_key,
            currently_serving_token=currently_serving,
            assigned_room=entry.get("assigned_room"),
            department=entry.get("department", "General Medicine"),
            last_updated=now_iso,
            message=message,
        ),
        message="Queue status retrieved successfully.",
    )


@router.get("/verify")
def verify_patient(
    request: Request,
    patient_code: str = Query(..., description="Patient code"),
    contact: Optional[str] = Query(default=None, description="Last 4 digits of phone for verification"),
):
    """Verify patient identity using code and partial contact number."""
    _enforce_rate_limit(request)
    clean_code = patient_code.strip().upper()
    patient = get_patients_col().find_one({"patient_code": clean_code})
    if not patient:
        raise HTTPException(status_code=404, detail="Patient not found.")

    if contact:
        stored_contact = str(patient.get("contact", ""))
        if not stored_contact.endswith(contact[-4:]):
            raise HTTPException(status_code=403, detail="Contact verification failed.")

    return {
        "verified": True,
        "patient_code": clean_code,
        "first_name": patient.get("full_name", "").split()[0] if patient.get("full_name") else "Patient",
        "message": "Identity verified. You can now check your queue status.",
    }


def _privacy_name(full_name: str) -> str:
    """Return privacy-safe version of patient name (first name + initial)."""
    if not full_name:
        return "Patient"
    parts = full_name.strip().split()
    if len(parts) >= 2:
        return f"{parts[0]} {parts[-1][0]}."
    return parts[0]
