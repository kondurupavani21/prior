"""Safe Database Cleanup Utility for MedQueue AI.

Identifies unwanted demo/test patient records and stale test queue entries,
exports a full JSON backup before any modification, and supports --dry-run
(default) or --execute.

SAFETY GUARANTEES:
- Never deletes collections, schemas, indexes, ML models, or auth users.
- Preserves genuine medical history unless explicitly matched as test/demo data.
- Always writes a timestamped backup before deleting anything.
"""
import argparse
import json
import sys
from datetime import datetime, timezone
from pathlib import Path

BACKEND_DIR = Path(__file__).resolve().parent.parent
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

from app.database.mongodb import (
    get_patients_col,
    get_encounters_col,
    get_queue_entries_col,
    get_medical_documents_col,
    get_medical_history_col,
    get_ai_summaries_col,
    get_announcement_events_col,
    get_audit_events_col,
)

DEMO_NAME_PATTERNS = (
    "test",
    "demo",
    "sample",
    "john doe",
    "jane doe",
    "confidential patient name",
    "dummy",
)


def is_demo_patient(doc: dict) -> bool:
    """Return True if a patient record matches known demo/test patterns."""
    name = str(doc.get("full_name", "")).strip().lower()
    if not name:
        return True
    return any(pat in name for pat in DEMO_NAME_PATTERNS)


def run_cleanup(execute: bool = False) -> dict:
    """Inspect demo/test records, optionally back up and remove them."""
    patients_col = get_patients_col()
    encounters_col = get_encounters_col()
    queue_col = get_queue_entries_col()
    docs_col = get_medical_documents_col()
    history_col = get_medical_history_col()
    summaries_col = get_ai_summaries_col()
    ann_col = get_announcement_events_col()

    all_patients = list(patients_col.find({}))
    demo_patients = [p for p in all_patients if is_demo_patient(p)]
    demo_codes = [p.get("patient_code") for p in demo_patients if p.get("patient_code")]

    # Find stale COMPLETED/CANCELLED or demo-linked queue entries
    demo_queue = list(queue_col.find({
        "$or": [
            {"patient_code": {"$in": demo_codes}},
            {"patient_name": {"$regex": "test|demo|sample|dummy|confidential", "$options": "i"}},
        ]
    }))
    demo_encounters = list(encounters_col.find({"patient_code": {"$in": demo_codes}}))
    demo_docs = list(docs_col.find({"patient_code": {"$in": demo_codes}}))
    demo_summaries = list(summaries_col.find({"patient_id": {"$in": demo_codes}}))
    demo_anns = list(ann_col.find({"patient_code": {"$in": demo_codes}}))

    # Preserve genuine medical history: only report count of demo-linked history
    genuine_history_count = history_col.count_documents({"patient_code": {"$nin": demo_codes}})

    report = {
        "mode": "EXECUTE" if execute else "DRY_RUN",
        "timestamp": datetime.now(timezone.utc).isoformat(),
        "total_patients_scanned": len(all_patients),
        "matched_demo_patients": len(demo_patients),
        "matched_demo_patient_codes": demo_codes,
        "matched_demo_encounters": len(demo_encounters),
        "matched_demo_queue_entries": len(demo_queue),
        "matched_demo_documents": len(demo_docs),
        "matched_demo_summaries": len(demo_summaries),
        "matched_demo_announcements": len(demo_anns),
        "preserved_genuine_medical_history_records": genuine_history_count,
        "backup_file": None,
        "deleted": False,
    }

    if execute and (demo_patients or demo_queue or demo_encounters):
        backups_dir = BACKEND_DIR / "backups"
        backups_dir.mkdir(parents=True, exist_ok=True)
        ts = datetime.now(timezone.utc).strftime("%Y%m%d_%H%M%S")
        backup_path = backups_dir / f"cleanup_backup_{ts}.json"

        def serialize(items):
            out = []
            for item in items:
                copy_item = dict(item)
                if "_id" in copy_item:
                    copy_item["_id"] = str(copy_item["_id"])
                out.append(copy_item)
            return out

        backup_payload = {
            "created_at": report["timestamp"],
            "patients": serialize(demo_patients),
            "encounters": serialize(demo_encounters),
            "queue_entries": serialize(demo_queue),
            "medical_documents": serialize(demo_docs),
            "ai_summaries": serialize(demo_summaries),
            "announcement_events": serialize(demo_anns),
        }
        with open(backup_path, "w", encoding="utf-8") as f:
            json.dump(backup_payload, f, indent=2, default=str)
        report["backup_file"] = str(backup_path)

        # Perform targeted deletion (preserving collections, indexes, users, and genuine medical history)
        if demo_codes:
            patients_col.delete_many({"patient_code": {"$in": demo_codes}})
            encounters_col.delete_many({"patient_code": {"$in": demo_codes}})
            docs_col.delete_many({"patient_code": {"$in": demo_codes}})
            summaries_col.delete_many({"patient_id": {"$in": demo_codes}})
            ann_col.delete_many({"patient_code": {"$in": demo_codes}})

        queue_col.delete_many({
            "$or": [
                {"patient_code": {"$in": demo_codes}},
                {"patient_name": {"$regex": "test|demo|sample|dummy|confidential", "$options": "i"}},
            ]
        })

        get_audit_events_col().insert_one({
            "audit_id": f"AUD-CLEANUP-{ts}",
            "action": "SAFE_DEMO_CLEANUP",
            "resource_type": "database",
            "resource_id": "medqueue_ai",
            "timestamp": report["timestamp"],
            "details": f"Cleaned {len(demo_patients)} demo patients; backup saved to {backup_path.name}",
        })
        report["deleted"] = True

    return report


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description="MedQueue AI Safe Database Cleanup Utility")
    parser.add_argument("--execute", action="store_true", help="Execute deletion after creating JSON backup (default is --dry-run)")
    args = parser.parse_args()
    result = run_cleanup(execute=args.execute)
    print(json.dumps(result, indent=2))
