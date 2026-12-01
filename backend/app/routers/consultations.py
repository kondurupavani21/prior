"""Consultations & Audit Trail API router (MongoDB-backed with SQLite fallback)."""
from datetime import datetime, timezone
import uuid
from typing import Any, Dict, List, Optional
from fastapi import APIRouter, Depends, HTTPException, Query, status
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from app.database.session import get_db
from app.database.mongodb import (
    get_consultations_col,
    get_patients_col,
    get_encounters_col,
    get_queue_entries_col,
    get_audit_events_col,
    get_doctor_overrides_col,
    persist_local_store,
)
from app.schemas.consultation import ConsultationCreate, ConsultationResponse
from app.services.consultation_service import (
    create_consultation as sqlite_create_consultation,
    get_consultations_by_patient as sqlite_get_consultations_by_patient,
    list_recent_consultations as sqlite_list_recent_consultations,
)

router = APIRouter(prefix="/consultations", tags=["Consultations & Audit"])


class MongoConsultationCreate(BaseModel):
    """Create consultation record in MongoDB."""
    patient_id: str = Field(..., description="Patient code e.g. PAT-1001")
    encounter_id: Optional[str] = None
    doctor_name: Optional[str] = "Dr. Attending Physician"
    diagnosis: str = Field(..., min_length=2)
    symptoms: Optional[List[str]] = Field(default_factory=list)
    prescription: Optional[List[Dict[str, Any]]] = Field(default_factory=list)
    vital_signs: Optional[Dict[str, Any]] = Field(default_factory=dict)
    notes: Optional[str] = ""
    follow_up_date: Optional[str] = None
    ai_priority: Optional[str] = None
    ai_urgency_score: Optional[int] = None


@router.post(
    "",
    status_code=status.HTTP_201_CREATED,
    summary="Record a doctor consultation in MongoDB",
)
def record_consultation(
    payload: MongoConsultationCreate,
    db: Session = Depends(get_db),
):
    """Save consultation permanently in MongoDB, mark queue COMPLETED, and log audit event."""
    now = datetime.now(timezone.utc)
    now_iso = now.isoformat()
    patient_code = payload.patient_id.strip()

    patient = get_patients_col().find_one({"patient_code": patient_code})
    if not patient:
        # Fallback to SQLite legacy check
        try:
            return sqlite_create_consultation(db, ConsultationCreate(**payload.model_dump()))
        except ValueError as val_err:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(val_err))

    consult_id = f"CON-{uuid.uuid4().hex[:8].upper()}"
    consult_doc = {
        "consultation_id": consult_id,
        "patient_code": patient_code,
        "patient_name": patient.get("full_name", "Unknown"),
        "encounter_id": payload.encounter_id,
        "doctor_name": payload.doctor_name or "Dr. Attending Physician",
        "consultation_date": now.strftime("%Y-%m-%d"),
        "consultation_time": now.strftime("%I:%M %p"),
        "diagnosis": payload.diagnosis,
        "symptoms": payload.symptoms or [],
        "prescription": payload.prescription or [],
        "vital_signs": payload.vital_signs or {},
        "notes": payload.notes or "",
        "follow_up_date": payload.follow_up_date,
        "ai_priority": payload.ai_priority,
        "ai_urgency_score": payload.ai_urgency_score,
        "created_at": now_iso,
    }
    get_consultations_col().insert_one(consult_doc)

    # Mark active queue entry & encounter as COMPLETED
    q_col = get_queue_entries_col()
    active_q = q_col.find_one({
        "patient_code": patient_code,
        "queue_status": {"$in": ["WAITING", "CALLED", "IN_CONSULTATION"]},
    })
    if active_q:
        q_col.update_one(
            {"entry_id": active_q["entry_id"]},
            {"$set": {"queue_status": "COMPLETED", "completed_at": now_iso, "updated_at": now_iso}},
        )
    if payload.encounter_id or (active_q and active_q.get("encounter_id")):
        enc_id = payload.encounter_id or active_q.get("encounter_id")
        get_encounters_col().update_one(
            {"encounter_id": enc_id},
            {"$set": {"status": "COMPLETED", "completed_at": now_iso, "updated_at": now_iso}},
        )

    get_audit_events_col().insert_one({
        "audit_id": f"AUD-{uuid.uuid4().hex[:10]}",
        "action": "CONSULTATION_COMPLETED",
        "resource_type": "consultation",
        "resource_id": consult_id,
        "user_id": payload.doctor_name or "Doctor",
        "timestamp": now_iso,
        "details": f"Completed consultation {consult_id} for {patient_code}. Dx: {payload.diagnosis}",
    })
    persist_local_store()

    consult_doc.pop("_id", None)
    return consult_doc


@router.get(
    "",
    summary="List consultations from MongoDB",
)
def get_consultations(
    date: Optional[str] = Query(default=None, description="Date filter YYYY-MM-DD"),
    limit: int = Query(default=50, ge=1, le=200),
    db: Session = Depends(get_db),
):
    """Retrieve historical consultations (MongoDB primary, SQLite fallback)."""
    query: Dict[str, Any] = {}
    if date:
        query["consultation_date"] = date
    docs = list(get_consultations_col().find(query).sort("created_at", -1).limit(limit))
    for d in docs:
        d.pop("_id", None)
    if docs:
        return docs
    return sqlite_list_recent_consultations(db, date_str=date, limit=limit)


@router.get(
    "/audit",
    summary="Get Consultation History & Clinical Audit Trail",
)
def get_consultation_audit_trail(limit: int = Query(default=100, ge=1, le=500)):
    """Return chronological audit events and doctor priority overrides."""
    audits = list(get_audit_events_col().find({}).sort("timestamp", -1).limit(limit))
    overrides = list(get_doctor_overrides_col().find({}).sort("timestamp", -1).limit(limit))
    for a in audits:
        a.pop("_id", None)
    for o in overrides:
        o.pop("_id", None)
    return {
        "audit_events": audits,
        "doctor_overrides": overrides,
        "total_events": len(audits),
    }


@router.get(
    "/patient/{patient_id}",
    summary="Get patient consultation history",
)
def get_patient_consultations(
    patient_id: str,
    db: Session = Depends(get_db),
):
    """Fetch consultations for a single patient."""
    docs = list(get_consultations_col().find({"patient_code": patient_id}).sort("created_at", -1))
    for d in docs:
        d.pop("_id", None)
    if docs:
        return docs
    return sqlite_get_consultations_by_patient(db, patient_id)
