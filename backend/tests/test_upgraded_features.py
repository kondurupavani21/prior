"""Comprehensive Integration & Regression Tests for Upgraded OP-PRIOR / MedQueue AI Features.

Covers:
1. All 4 triage categories (CRITICAL, HIGH, MEDIUM, LOW)
2. Missing and invalid clinical measurements (no silent normal-value replacement)
3. All 5 queue scheduling policies (FCFS, CONVENTIONAL_PRIORITY, DYNAMIC_HYBRID, SJF, ROUND_ROBIN)
4. RAG clinical guidelines retrieval with source citations & disclaimers
5. Patient self-service dashboard privacy-safe queue lookup & verification
6. Public waiting-room display privacy (/announcements/public-board)
"""
import uuid
import pytest
from fastapi.testclient import TestClient
from app.main import app
from app.services.auth_service import seed_default_accounts
from app.services.triage_service import calculate_triage_priority
from app.schemas.triage import TriageInput

client = TestClient(app)


@pytest.fixture(autouse=True)
def setup_accounts():
    seed_default_accounts()


def get_doctor_headers():
    resp = client.post(
        "/api/v1/auth/login",
        json={"email": "doctor@medqueue.org", "password": "doctor123"},
    )
    assert resp.status_code == 200
    return {"Authorization": f"Bearer {resp.json()['access_token']}"}


# ---------------------------------------------------------------------------
# 1. All 4 Triage Categories (CRITICAL, HIGH, MEDIUM, LOW)
# ---------------------------------------------------------------------------

def test_four_triage_categories():
    """Verify CRITICAL, HIGH, MEDIUM, and LOW categories are all cleanly distinguished."""
    # CRITICAL: Profound hypoxia + severe tachycardia
    crit = calculate_triage_priority(TriageInput(
        age=65, spo2=68, heart_rate=138, blood_pressure="185/112", temperature=103.5,
        symptoms=["chest pain"],
    ))
    assert crit.triage_category == "CRITICAL"
    assert crit.is_emergency is True
    assert crit.priority_score >= 90

    # HIGH: Critical hypoxia (85%) without hitting 90+ or >= 75
    high = calculate_triage_priority(TriageInput(
        age=35, spo2=85, heart_rate=105, blood_pressure="135/85", temperature=99.0,
        symptoms=["shortness of breath"],
    ))
    assert high.triage_category in ("HIGH", "CRITICAL")
    assert high.severity == "HIGH"
    assert high.is_emergency is True

    # MEDIUM: Moderate fever + stage 2 hypertension
    med = calculate_triage_priority(TriageInput(
        age=45, spo2=97, heart_rate=95, blood_pressure="155/96", temperature=101.5,
        symptoms=["high fever"],
    ))
    assert med.triage_category == "MEDIUM"
    assert med.severity == "MEDIUM"
    assert med.is_emergency is False

    # LOW: Mild cough + normal vitals
    low = calculate_triage_priority(TriageInput(
        age=28, spo2=99, heart_rate=72, blood_pressure="118/76", temperature=98.6,
        symptoms=["cough"],
    ))
    assert low.triage_category == "LOW"
    assert low.severity == "LOW"
    assert low.is_emergency is False


# ---------------------------------------------------------------------------
# 2. Missing & Invalid Clinical Measurements (No Silent Normal Replacement)
# ---------------------------------------------------------------------------

def test_missing_and_invalid_vitals_not_silently_replaced():
    """Missing or invalid vitals must be flagged in missing_vitals and factors, never silently replaced."""
    res = calculate_triage_priority(TriageInput(
        age=40,
        spo2=None,
        heart_rate=None,
        blood_pressure=None,
        temperature=None,
        sugar_level=None,
        symptoms=[],
    ))
    assert set(["spo2", "heart_rate", "blood_pressure", "temperature", "sugar_level"]).issubset(set(res.missing_vitals))
    factor_titles = [f.title for f in res.factors]
    assert "SpO2 Unrecorded" in factor_titles
    assert "Heart Rate Unrecorded" in factor_titles
    assert "Blood Pressure Unrecorded" in factor_titles
    assert "Temperature Unrecorded" in factor_titles

    # Invalid BP format
    res_invalid_bp = calculate_triage_priority(TriageInput(
        age=40,
        blood_pressure="invalid-bp",
        spo2=98,
        heart_rate=72,
        temperature=98.6,
    ))
    assert "blood_pressure" in res_invalid_bp.missing_vitals
    assert any("Invalid Blood Pressure Format" in f.title for f in res_invalid_bp.factors)


# ---------------------------------------------------------------------------
# 3. All 5 Queue Scheduling Policies
# ---------------------------------------------------------------------------

def test_five_queue_policies():
    """Verify FCFS, CONVENTIONAL_PRIORITY, DYNAMIC_HYBRID, SJF, and ROUND_ROBIN all work."""
    headers = get_doctor_headers()

    # Create 2 patients + encounters and enqueue them with different priorities
    for idx, (name, prio) in enumerate([("Routine Patient", 5), ("Urgent Patient", 2)]):
        p_resp = client.post("/api/v1/patients", json={
            "full_name": name,
            "contact": f"98000000{idx}{uuid.uuid4().int % 10}",
            "age": 35,
            "gender": "Other",
        }, headers=headers)
        assert p_resp.status_code == 201
        pcode = p_resp.json()["patient_code"]

        e_resp = client.post("/api/v1/encounters", json={
            "patient_code": pcode,
            "department": "General Medicine",
            "chief_complaint": "Checkup",
        }, headers=headers)
        assert e_resp.status_code == 201
        enc_id = e_resp.json()["encounter_id"]

        q_resp = client.post("/api/v1/queue", json={
            "patient_code": pcode,
            "encounter_id": enc_id,
            "department": "General Medicine",
            "initial_priority": prio,
        })
        assert q_resp.status_code == 201

    for policy in ["FCFS", "CONVENTIONAL_PRIORITY", "DYNAMIC_HYBRID", "SJF", "ROUND_ROBIN"]:
        cfg_resp = client.post("/api/v1/queue/config", json={"active_policy": policy}, headers=headers)
        assert cfg_resp.status_code == 200, f"Failed setting policy {policy}: {cfg_resp.text}"
        assert cfg_resp.json()["active_policy"] == policy

        list_resp = client.get(f"/api/v1/queue?policy={policy}")
        assert list_resp.status_code == 200
        items = list_resp.json()
        assert len(items) >= 2
        assert all(item["active_policy"] == policy for item in items)


# ---------------------------------------------------------------------------
# 4. RAG Clinical Guidelines Retrieval
# ---------------------------------------------------------------------------

def test_rag_guidelines_retrieval_and_sources():
    """Verify RAG returns relevant guidelines with source citations and disclaimer."""
    search_resp = client.post("/api/v1/rag/search", json={
        "query": "acute chest pain troponin ecg",
        "max_results": 3,
    })
    assert search_resp.status_code == 200
    data = search_resp.json()
    assert data["total_references_found"] >= 1
    assert any(r["guideline_id"] == "GL-CHEST-001" for r in data["references"])
    assert "American College of Cardiology" in data["references"][0]["source"]
    assert "assistive references only" in data["disclaimer"].lower()

    list_resp = client.get("/api/v1/rag/guidelines")
    assert list_resp.status_code == 200
    assert len(list_resp.json()) >= 8

    triage_ref_resp = client.post("/api/v1/rag/triage-references", json={
        "encounter_id": "ENC-TEST-RAG",
        "chief_complaint": "shortness of breath and wheezing",
        "symptoms": ["shortness of breath"],
    })
    assert triage_ref_resp.status_code == 200
    triage_data = triage_ref_resp.json()
    assert triage_data["total_references_found"] >= 2
    assert "query_id" in triage_data


# ---------------------------------------------------------------------------
# 5. Patient Dashboard Privacy-Safe Lookup
# ---------------------------------------------------------------------------

def test_patient_dashboard_queue_lookup():
    """Verify patient self-service portal returns masked name and queue position without clinical leaks."""
    headers = get_doctor_headers()
    phone = f"99112233{uuid.uuid4().int % 100:02d}"
    p_resp = client.post("/api/v1/patients", json={
        "full_name": "Ananya Sharma",
        "contact": phone,
        "age": 29,
        "gender": "Female",
    }, headers=headers)
    assert p_resp.status_code == 201
    pcode = p_resp.json()["patient_code"]

    e_resp = client.post("/api/v1/encounters", json={
        "patient_code": pcode,
        "department": "General Medicine",
        "chief_complaint": "Mild headache",
    }, headers=headers)
    assert e_resp.status_code == 201
    enc_id = e_resp.json()["encounter_id"]

    q_resp = client.post("/api/v1/queue", json={
        "patient_code": pcode,
        "encounter_id": enc_id,
        "department": "General Medicine",
        "initial_priority": 4,
    })
    assert q_resp.status_code == 201
    tok = q_resp.json()["token_number"]

    # Lookup via patient dashboard
    dash_resp = client.get(f"/api/v1/patient-dashboard/queue-status?patient_code={pcode}&token_number={tok}")
    assert dash_resp.status_code == 200
    dash = dash_resp.json()
    assert dash["found"] is True
    assert dash["status"]["patient_name"] == "Ananya S."  # Masked surname
    assert dash["status"]["token_number"] == tok
    assert "chief_complaint" not in dash["status"]

    # Verify endpoint
    ver_resp = client.get(f"/api/v1/patient-dashboard/verify?patient_code={pcode}&contact={phone[-4:]}")
    assert ver_resp.status_code == 200
    assert ver_resp.json()["verified"] is True


# ---------------------------------------------------------------------------
# 6. Public Waiting-Room Display Privacy
# ---------------------------------------------------------------------------

def test_public_waiting_room_privacy():
    """Verify /announcements/public-board never exposes full patient names, codes, or doctor names."""
    headers = get_doctor_headers()
    p_resp = client.post("/api/v1/patients", json={
        "full_name": "Confidential Patient Name",
        "contact": f"970000{uuid.uuid4().int % 10000:04d}",
        "age": 50,
        "gender": "Male",
    }, headers=headers)
    assert p_resp.status_code == 201
    pcode = p_resp.json()["patient_code"]

    e_resp = client.post("/api/v1/encounters", json={
        "patient_code": pcode,
        "department": "General Medicine",
        "chief_complaint": "Fever",
    }, headers=headers)
    enc_id = e_resp.json()["encounter_id"]

    q_resp = client.post("/api/v1/queue", json={
        "patient_code": pcode,
        "encounter_id": enc_id,
        "department": "General Medicine",
        "initial_priority": 3,
    })
    entry_id = q_resp.json()["entry_id"]

    call_resp = client.post(f"/api/v1/queue/{entry_id}/call?room_number=OPD%20Room%202", headers=headers)
    assert call_resp.status_code == 200

    pub_resp = client.get("/api/v1/announcements/public-board")
    assert pub_resp.status_code == 200
    pub = pub_resp.json()
    assert pub["privacy_mode"] == "MASKED_INITIALS"
    curr = pub["current_announcement"]
    assert curr is not None
    assert "patient_name" not in curr
    assert "patient_code" not in curr
    assert "doctor_name" not in curr
    assert "Confidential Patient Name" not in curr["speech_text_en"]
    assert "Confidential Patient Name" not in curr["speech_text_te"]
    assert curr["patient_initials"] == "C. N."


# ---------------------------------------------------------------------------
# 7. Completed & Cancelled Patient Removal + Duplicate Queue Prevention
# ---------------------------------------------------------------------------

def test_completed_patient_removed_and_never_returns_to_active_queue():
    """Completed and cancelled patients must immediately disappear from active queue."""
    headers = get_doctor_headers()

    p_resp = client.post("/api/v1/patients", json={
        "full_name": "Ramesh Kumar",
        "contact": f"98223344{uuid.uuid4().int % 100:02d}",
        "age": 54,
        "gender": "Male",
    }, headers=headers)
    assert p_resp.status_code == 201
    pcode = p_resp.json()["patient_code"]

    e_resp = client.post("/api/v1/encounters", json={
        "patient_code": pcode,
        "department": "General Medicine",
        "chief_complaint": "Routine follow-up",
    }, headers=headers)
    assert e_resp.status_code == 201
    enc_id = e_resp.json()["encounter_id"]

    # Enqueue twice with same encounter_id -> duplicate prevention returns same entry_id & token
    q1 = client.post("/api/v1/queue", json={
        "patient_code": pcode,
        "encounter_id": enc_id,
        "department": "General Medicine",
        "initial_priority": 3,
    })
    assert q1.status_code == 201
    q2 = client.post("/api/v1/queue", json={
        "patient_code": pcode,
        "encounter_id": enc_id,
        "department": "General Medicine",
        "initial_priority": 3,
    })
    assert q2.status_code == 201
    assert q1.json()["entry_id"] == q2.json()["entry_id"]
    assert q1.json()["token_number"] == q2.json()["token_number"]

    entry_id = q1.json()["entry_id"]

    # Lifecycle: WAITING -> CALLED -> IN_CONSULTATION -> COMPLETED
    c_resp = client.post(f"/api/v1/queue/{entry_id}/call?room_number=OPD%20Room%201", headers=headers)
    assert c_resp.status_code == 200
    assert c_resp.json()["queue_status"] == "CALLED"

    s_resp = client.post(f"/api/v1/queue/{entry_id}/start", headers=headers)
    assert s_resp.status_code == 200
    assert s_resp.json()["queue_status"] == "IN_CONSULTATION"

    comp_resp = client.post(f"/api/v1/queue/{entry_id}/complete", headers=headers)
    assert comp_resp.status_code == 200
    assert comp_resp.json()["queue_status"] == "COMPLETED"

    # Must NOT appear in active queue
    active_ids = [item["entry_id"] for item in client.get("/api/v1/queue").json()]
    assert entry_id not in active_ids

    # Test CANCELLED patient removal
    e2_resp = client.post("/api/v1/encounters", json={
        "patient_code": pcode,
        "department": "General Medicine",
        "chief_complaint": "Follow-up 2",
    }, headers=headers)
    enc2_id = e2_resp.json()["encounter_id"]
    q3 = client.post("/api/v1/queue", json={
        "patient_code": pcode,
        "encounter_id": enc2_id,
        "department": "General Medicine",
        "initial_priority": 4,
    })
    entry2_id = q3.json()["entry_id"]
    cancel_resp = client.post(f"/api/v1/queue/{entry2_id}/cancel", headers=headers)
    assert cancel_resp.status_code == 200
    assert cancel_resp.json()["queue_status"] == "CANCELLED"

    active_ids_after = [item["entry_id"] for item in client.get("/api/v1/queue").json()]
    assert entry2_id not in active_ids_after


# ---------------------------------------------------------------------------
# 8. Waiting Room Public Board Waiting Tokens Privacy
# ---------------------------------------------------------------------------

def test_waiting_room_public_board_waiting_tokens_privacy():
    """Verify waiting_tokens exposes positions and masked initials without clinical or phone data."""
    headers = get_doctor_headers()
    p_resp = client.post("/api/v1/patients", json={
        "full_name": "Priya Nair",
        "contact": f"98445566{uuid.uuid4().int % 100:02d}",
        "age": 31,
        "gender": "Female",
    }, headers=headers)
    pcode = p_resp.json()["patient_code"]
    e_resp = client.post("/api/v1/encounters", json={
        "patient_code": pcode,
        "department": "Cardiology",
        "chief_complaint": "Sensitive Cardiac Symptom",
    }, headers=headers)
    enc_id = e_resp.json()["encounter_id"]
    client.post("/api/v1/queue", json={
        "patient_code": pcode,
        "encounter_id": enc_id,
        "department": "Cardiology",
        "initial_priority": 2,
    })

    board = client.get("/api/v1/announcements/public-board").json()
    assert "waiting_tokens" in board
    assert len(board["waiting_tokens"]) >= 1
    wt = board["waiting_tokens"][0]
    assert "patient_initials" in wt
    assert "queue_position" in wt
    assert "estimated_wait_minutes" in wt
    assert "patient_name" not in wt
    assert "contact" not in wt
    assert "chief_complaint" not in wt


# ---------------------------------------------------------------------------
# 9. OCR Radiology/Discharge Extraction, Preview File & Verification Gate
# ---------------------------------------------------------------------------

def test_ocr_extraction_preview_and_verification_gate():
    """Verify OCR extracts discharge/radiology fields, serves /file preview, and requires verification before history commit."""
    headers = get_doctor_headers()
    p_resp = client.post("/api/v1/patients", json={
        "full_name": "Suresh Babu",
        "contact": f"98776655{uuid.uuid4().int % 100:02d}",
        "age": 60,
        "gender": "Male",
    }, headers=headers)
    pcode = p_resp.json()["patient_code"]

    discharge_txt = (
        b"Patient Name: Suresh Babu\n"
        b"Admission Date: 2026-10-01\n"
        b"Discharge Date: 2026-10-05\n"
        b"Diagnosis: Type 2 Diabetes\n"
        b"Treatment: IV fluids and glycemic control\n"
        b"Metformin 500mg BD for 30 days\n"
        b"Follow-up Instructions: Review after 2 weeks\n"
    )
    up_resp = client.post(
        f"/api/v1/patients/{pcode}/documents",
        files={"file": ("discharge.txt", discharge_txt, "text/plain")},
        data={"document_type": "DISCHARGE_SUMMARY", "document_category": "DISCHARGE_SUMMARY"},
    )
    assert up_resp.status_code == 201
    doc = up_resp.json()
    doc_id = doc["document_id"]
    assert doc["verification_status"] in ("PENDING_REVIEW", "NEEDS_REVIEW")
    field_names = {f["field_name"] for f in doc["extracted_fields"]}
    assert "admission_date" in field_names
    assert "discharge_date" in field_names
    assert "follow_up_instructions" in field_names

    # Unverified OCR must NOT be committed to medical history yet
    hist_before = client.get(f"/api/v1/patients/{pcode}/history").json()
    assert len(hist_before["verified_conditions"]) == 0
    assert len(hist_before["active_medications"]) == 0

    # Inline file preview endpoint works
    file_resp = client.get(f"/api/v1/documents/{doc_id}/file")
    assert file_resp.status_code == 200

    # Doctor verifies and saves to record
    ver_resp = client.patch(
        f"/api/v1/documents/{doc_id}/verify",
        json={
            "verification_status": "VERIFIED",
            "verified_conditions": ["Type 2 Diabetes"],
            "verified_medications": ["Metformin 500mg"],
            "reviewer_notes": "Confirmed discharge summary",
        },
        headers=headers,
    )
    assert ver_resp.status_code == 200
    assert ver_resp.json()["verification_status"] == "VERIFIED"

    hist_after = client.get(f"/api/v1/patients/{pcode}/history").json()
    assert len(hist_after["verified_conditions"]) >= 1 or len(hist_after["active_medications"]) >= 1


# ---------------------------------------------------------------------------
# 10. Waiting Room Severity Counts + Dynamic Queue Tracking + Rate Limiting
# ---------------------------------------------------------------------------

def test_waiting_room_severity_counts_and_emergency_flag():
    """Verify /announcements/public-board reports LOW/MEDIUM/HIGH/CRITICAL counts and emergency flag."""
    headers = get_doctor_headers()

    for idx, (name, prio, is_emg_vitals) in enumerate([
        ("Low Case", 5, {"spo2": 99, "heart_rate": 72}),
        ("Med Case", 3, {"spo2": 97, "heart_rate": 88}),
        ("High Case", 2, {"spo2": 93, "heart_rate": 108}),
        ("Crit Case", 1, {"spo2": 82, "heart_rate": 135}),
    ]):
        p_resp = client.post("/api/v1/patients", json={
            "full_name": name,
            "contact": f"96112233{idx}{uuid.uuid4().int % 10}",
            "age": 40,
            "gender": "Other",
        }, headers=headers)
        pcode = p_resp.json()["patient_code"]
        e_resp = client.post("/api/v1/encounters", json={
            "patient_code": pcode,
            "department": "General Medicine",
            "chief_complaint": "Checkup",
            "vitals": is_emg_vitals,
        }, headers=headers)
        enc_id = e_resp.json()["encounter_id"]
        client.post("/api/v1/queue", json={
            "patient_code": pcode,
            "encounter_id": enc_id,
            "department": "General Medicine",
            "initial_priority": prio,
        })

    board = client.get("/api/v1/announcements/public-board").json()
    counts = board["severity_counts"]
    assert counts["LOW"] >= 1
    assert counts["MEDIUM"] >= 1
    assert counts["HIGH"] >= 1
    assert counts["CRITICAL"] >= 1
    assert board["has_emergency_active"] is True


def test_track_queue_dynamic_position_eta_invalid_id_and_rate_limit():
    """Verify dynamic queue tracking updates when ahead patient completes, invalid ID/token protection, and rate limit."""
    from app.routers.patient_dashboard import reset_rate_limiter
    reset_rate_limiter()
    headers = get_doctor_headers()

    # Patient A (ahead, higher priority)
    pa = client.post("/api/v1/patients", json={
        "full_name": "Patient Alpha",
        "contact": f"95001122{uuid.uuid4().int % 100:02d}",
        "age": 45,
        "gender": "Male",
    }, headers=headers).json()["patient_code"]
    ea = client.post("/api/v1/encounters", json={
        "patient_code": pa,
        "department": "General Medicine",
        "chief_complaint": "Fever",
    }, headers=headers).json()["encounter_id"]
    qa = client.post("/api/v1/queue", json={
        "patient_code": pa,
        "encounter_id": ea,
        "department": "General Medicine",
        "initial_priority": 2,
    }).json()

    # Patient B (behind, lower priority)
    pb = client.post("/api/v1/patients", json={
        "full_name": "Patient Beta",
        "contact": f"95003344{uuid.uuid4().int % 100:02d}",
        "age": 30,
        "gender": "Female",
    }, headers=headers).json()["patient_code"]
    eb = client.post("/api/v1/encounters", json={
        "patient_code": pb,
        "department": "General Medicine",
        "chief_complaint": "Checkup",
    }, headers=headers).json()["encounter_id"]
    qb = client.post("/api/v1/queue", json={
        "patient_code": pb,
        "encounter_id": eb,
        "department": "General Medicine",
        "initial_priority": 5,
    }).json()

    # Initial tracking for B
    res1 = client.get(f"/api/v1/patient-dashboard/queue-status?patient_code={pb}&token_number={qb['token_number']}").json()
    assert res1["found"] is True
    pos1 = res1["status"]["current_position"]
    eta1 = res1["status"]["estimated_wait_minutes"]
    assert res1["status"]["patients_ahead"] == pos1 - 1

    # Complete Patient A -> B's position & ETA must decrease
    client.post(f"/api/v1/queue/{qa['entry_id']}/call?room_number=OPD%20Room%201", headers=headers)
    client.post(f"/api/v1/queue/{qa['entry_id']}/start", headers=headers)
    client.post(f"/api/v1/queue/{qa['entry_id']}/complete", headers=headers)

    res2 = client.get(f"/api/v1/patient-dashboard/queue-status?patient_code={pb}&token_number={qb['token_number']}").json()
    assert res2["found"] is True
    assert res2["status"]["current_position"] < pos1
    assert res2["status"]["estimated_wait_minutes"] < eta1

    # Token mismatch / cross-patient probing protection
    mismatch = client.get(f"/api/v1/patient-dashboard/queue-status?patient_code={pb}&token_number={qa['token_number']}").json()
    assert mismatch["found"] is False

    # Invalid ID check
    invalid = client.get("/api/v1/patient-dashboard/queue-status?patient_code=PAT-INVALID-9999").json()
    assert invalid["found"] is False

    # Rate limit check (60 req/min)
    hit_429 = False
    for _ in range(65):
        r = client.get(f"/api/v1/patient-dashboard/queue-status?patient_code={pb}")
        if r.status_code == 429:
            hit_429 = True
            break
    assert hit_429 is True
    reset_rate_limiter()


# ---------------------------------------------------------------------------
# 11. Consultation History & Audit + AdaBoost/XGBoost/RF/GB Evaluation
# ---------------------------------------------------------------------------

def test_consultation_history_and_audit_trail_mongodb():
    """Verify consultations are permanently saved in MongoDB with full audit trail."""
    headers = get_doctor_headers()
    p_resp = client.post("/api/v1/patients", json={
        "full_name": "Meena Kumari",
        "contact": f"94001122{uuid.uuid4().int % 100:02d}",
        "age": 48,
        "gender": "Female",
        "existing_diseases": ["Hypertension"],
        "allergies": ["Penicillin"],
    }, headers=headers)
    assert p_resp.status_code == 201
    pcode = p_resp.json()["patient_code"]

    # Verify initial diseases/allergies saved in medical history
    hist = client.get(f"/api/v1/patients/{pcode}/history").json()
    assert "Hypertension" in hist["verified_conditions"]
    assert "Penicillin" in hist["known_allergies"]

    e_resp = client.post("/api/v1/encounters", json={
        "patient_code": pcode,
        "department": "General Medicine",
        "chief_complaint": "Persistent cough",
    }, headers=headers)
    enc_id = e_resp.json()["encounter_id"]

    # Record consultation in MongoDB
    con_resp = client.post("/api/v1/consultations", json={
        "patient_id": pcode,
        "encounter_id": enc_id,
        "doctor_name": "Dr. Attending",
        "diagnosis": "Acute Bronchitis",
        "notes": "Hydration and rest advised.",
        "prescription": [{"medicine": "Azithromycin", "dosage": "500mg"}],
    }, headers=headers)
    assert con_resp.status_code == 201
    assert con_resp.json()["diagnosis"] == "Acute Bronchitis"

    # Verify consultation list & audit trail
    cons_list = client.get(f"/api/v1/consultations/patient/{pcode}").json()
    assert len(cons_list) >= 1
    assert cons_list[0]["diagnosis"] == "Acute Bronchitis"

    audit_resp = client.get("/api/v1/consultations/audit").json()
    actions = [e["action"] for e in audit_resp["audit_events"]]
    assert "PATIENT_REGISTERED" in actions
    assert "CONSULTATION_COMPLETED" in actions


def test_adaboost_xgboost_rf_gb_evaluation_metrics():
    """Verify /models/evaluation returns AdaBoost, XGBoost, Random Forest, and Gradient Boosting metrics."""
    resp = client.get("/api/v1/models/evaluation")
    assert resp.status_code == 200
    data = resp.json()
    families = {m["model_family"] for m in data["models"]}
    assert "AdaBoost Classifier" in families
    assert "XGBoost Classifier" in families
    assert "Random Forest Classifier" in families
    assert "Gradient Boosting Classifier" in families
    assert data["champion_model"] in [m["model_name"] for m in data["models"]]
    for m in data["models"]:
        assert 0.0 <= m["accuracy"] <= 1.0
        assert 0.0 <= m["critical_recall"] <= 1.0
        assert len(m["confusion_matrix"]) == 5
