"""MongoDB Database Client and Collections Manager for MedQueue AI.

Provides resilient connection management with automated fallback to mongomock
when an external MongoDB instance is not available.
"""
import atexit
import json
import logging
import os
from pathlib import Path
from typing import Optional, Any
from pymongo import MongoClient, ASCENDING, DESCENDING
from pymongo.database import Database
from pymongo.errors import ConnectionFailure, ServerSelectionTimeoutError
from app.core.config import settings

logger = logging.getLogger("medqueue.mongodb")

_client_instance: Optional[Any] = None
_db_instance: Optional[Database] = None
_is_mock: bool = False
_LOCAL_STORE_PATH = Path(__file__).resolve().parent.parent.parent / "data" / "local_mongo_store.json"
_PERSISTED_COLLECTIONS = [
    "users",
    "patients",
    "encounters",
    "medical_documents",
    "document_extractions",
    "previous_consultations",
    "medical_history",
    "triage_assessments",
    "queue_entries",
    "doctor_overrides",
    "ai_summaries",
    "consultations",
    "announcement_events",
    "audit_events",
    "queue_config",
    "rag_queries",
]


def _load_local_store(db: Database) -> None:
    """Hydrate mongomock from disk when running without a live MongoDB daemon."""
    if os.getenv("PYTEST_CURRENT_TEST"):
        return
    if not _LOCAL_STORE_PATH.exists():
        return
    try:
        with open(_LOCAL_STORE_PATH, "r", encoding="utf-8") as f:
            payload = json.load(f)
        for col_name, docs in payload.items():
            if isinstance(docs, list) and docs:
                col = db[col_name]
                if col.count_documents({}) == 0:
                    col.insert_many(docs)
        logger.info(f"Loaded persistent local fallback store from {_LOCAL_STORE_PATH}")
    except Exception as exc:
        logger.warning(f"Could not load local store: {exc}")


def persist_local_store() -> None:
    """Flush mongomock collections to disk so records survive backend restarts."""
    if not _is_mock or _db_instance is None or os.getenv("PYTEST_CURRENT_TEST"):
        return
    try:
        _LOCAL_STORE_PATH.parent.mkdir(parents=True, exist_ok=True)
        out = {}
        for col_name in _PERSISTED_COLLECTIONS:
            docs = []
            for d in _db_instance[col_name].find({}):
                item = dict(d)
                if "_id" in item:
                    item["_id"] = str(item["_id"])
                docs.append(item)
            out[col_name] = docs
        with open(_LOCAL_STORE_PATH, "w", encoding="utf-8") as f:
            json.dump(out, f, indent=2, default=str)
    except Exception as exc:
        logger.warning(f"Could not persist local store: {exc}")


atexit.register(persist_local_store)


def get_mongo_client() -> Any:
    """Retrieve or initialize MongoDB client with resilient fallback."""
    global _client_instance, _is_mock

    if _client_instance is not None:
        return _client_instance

    if settings.USE_MONGOMOCK:
        logger.info("USE_MONGOMOCK is enabled. Initializing in-memory MongoMock client.")
        import mongomock
        _client_instance = mongomock.MongoClient()
        _is_mock = True
        return _client_instance

    # Resolve effective MongoDB URI (supports Atlas mongodb+srv:// and legacy MONGODB_URL)
    mongo_uri = settings.effective_mongodb_url

    try:
        is_atlas = "mongodb+srv" in mongo_uri or "mongodb.net" in mongo_uri
        timeout_ms = 5000 if is_atlas else 1500
        label = "MongoDB Atlas" if is_atlas else "MongoDB"

        logger.info(f"Connecting to {label} at {mongo_uri.split('@')[-1] if '@' in mongo_uri else mongo_uri} (timeout {timeout_ms}ms)...")
        real_client = MongoClient(
            mongo_uri,
            serverSelectionTimeoutMS=timeout_ms,
            connectTimeoutMS=timeout_ms,
            socketTimeoutMS=10000,
            retryWrites=True,
        )
        # Verify server connection
        real_client.admin.command("ping")
        logger.info(f"Successfully connected to {label} (database: {settings.MONGODB_DB_NAME}).")
        _client_instance = real_client
        _is_mock = False
        return _client_instance
    except (ConnectionFailure, ServerSelectionTimeoutError, Exception) as exc:
        logger.warning(
            f"Live MongoDB not accessible at {mongo_uri.split('@')[-1] if '@' in mongo_uri else mongo_uri} ({exc}). "
            "Falling back seamlessly to in-memory MongoMock for local execution."
        )
        import mongomock
        _client_instance = mongomock.MongoClient()
        _is_mock = True
        return _client_instance


def get_mongodb() -> Database:
    """Get the active MongoDB database object."""
    global _db_instance
    if _db_instance is not None:
        return _db_instance

    client = get_mongo_client()
    _db_instance = client[settings.MONGODB_DB_NAME]
    if _is_mock:
        _load_local_store(_db_instance)
    return _db_instance


def is_mongomock_active() -> bool:
    """Check if in-memory MongoMock is being used."""
    get_mongo_client()
    return _is_mock


# =========================================================================
# Collection Accessors (12 Dedicated Domain Collections)
# =========================================================================

def get_users_col():
    return get_mongodb()["users"]

def get_patients_col():
    return get_mongodb()["patients"]

def get_encounters_col():
    return get_mongodb()["encounters"]

def get_medical_documents_col():
    return get_mongodb()["medical_documents"]

def get_medical_history_col():
    return get_mongodb()["medical_history"]

def get_triage_assessments_col():
    return get_mongodb()["triage_assessments"]

def get_queue_entries_col():
    return get_mongodb()["queue_entries"]

def get_doctor_overrides_col():
    return get_mongodb()["doctor_overrides"]

def get_ai_summaries_col():
    return get_mongodb()["ai_summaries"]

def get_model_predictions_col():
    return get_mongodb()["model_predictions"]

def get_announcement_events_col():
    return get_mongodb()["announcement_events"]

def get_audit_events_col():
    return get_mongodb()["audit_events"]

def get_previous_consultations_col():
    return get_mongodb()["previous_consultations"]

def get_document_extractions_col():
    return get_mongodb()["document_extractions"]

def get_consultations_col():
    return get_mongodb()["consultations"]


def init_mongodb_indexes():
    """Create essential performance and uniqueness indexes across collections."""
    db = get_mongodb()
    try:
        # Users
        db["users"].create_index([("email", ASCENDING)], unique=True)
        db["users"].create_index([("role", ASCENDING)])

        # Patients
        db["patients"].create_index([("patient_code", ASCENDING)], unique=True)
        db["patients"].create_index([("contact", ASCENDING)])
        db["patients"].create_index([("full_name", ASCENDING)])

        # Encounters
        db["encounters"].create_index([("encounter_id", ASCENDING)], unique=True)
        db["encounters"].create_index([("patient_id", ASCENDING)])
        db["encounters"].create_index([("patient_code", ASCENDING)])
        db["encounters"].create_index([("arrival_time", DESCENDING)])
        db["encounters"].create_index([("status", ASCENDING)])

        # Medical Documents
        db["medical_documents"].create_index([("document_id", ASCENDING)], unique=True)
        db["medical_documents"].create_index([("patient_id", ASCENDING)])
        db["medical_documents"].create_index([("patient_code", ASCENDING)])
        db["medical_documents"].create_index([("verification_status", ASCENDING)])
        db["medical_documents"].create_index([("identity_match_status", ASCENDING)])

        # Document Extractions
        db["document_extractions"].create_index([("document_id", ASCENDING)], unique=True)
        db["document_extractions"].create_index([("patient_code", ASCENDING)])

        # Previous Consultations
        db["previous_consultations"].create_index([("consultation_id", ASCENDING)], unique=True)
        db["previous_consultations"].create_index([("patient_code", ASCENDING)])
        db["previous_consultations"].create_index([("consultation_date", DESCENDING)])

        # Medical History
        db["medical_history"].create_index([("history_id", ASCENDING)], unique=True)
        db["medical_history"].create_index([("patient_id", ASCENDING)])
        db["medical_history"].create_index([("patient_code", ASCENDING)])

        # Triage Assessments
        db["triage_assessments"].create_index([("assessment_id", ASCENDING)], unique=True)
        db["triage_assessments"].create_index([("encounter_id", ASCENDING)])

        # Queue Entries
        db["queue_entries"].create_index([("entry_id", ASCENDING)], unique=True)
        db["queue_entries"].create_index([("token_number", ASCENDING)])
        db["queue_entries"].create_index([("queue_status", ASCENDING)])
        db["queue_entries"].create_index([("clinician_approved_priority", ASCENDING)])

        # Doctor Overrides
        db["doctor_overrides"].create_index([("override_id", ASCENDING)], unique=True)
        db["doctor_overrides"].create_index([("encounter_id", ASCENDING)])

        # AI Summaries
        db["ai_summaries"].create_index([("summary_id", ASCENDING)], unique=True)
        db["ai_summaries"].create_index([("encounter_id", ASCENDING)], unique=True)
        db["ai_summaries"].create_index([("patient_id", ASCENDING)])

        # Audit Events
        db["audit_events"].create_index([("audit_id", ASCENDING)], unique=True)
        db["audit_events"].create_index([("timestamp", DESCENDING)])

        # Queue Config
        db["queue_config"].create_index([("config_id", ASCENDING)], unique=True)

        # RAG Queries
        db["rag_queries"].create_index([("query_id", ASCENDING)], unique=True)
        db["rag_queries"].create_index([("encounter_id", ASCENDING)])
        db["rag_queries"].create_index([("timestamp", DESCENDING)])

        logger.info("MongoDB domain collections and indexes successfully initialized.")

        try:
            from app.services.auth_service import seed_default_accounts
            seed_default_accounts()
        except Exception as seed_err:
            logger.warning(f"Note on seeding accounts: {seed_err}")
    except Exception as exc:
        logger.warning(f"Note on MongoDB index initialization: {exc}")
