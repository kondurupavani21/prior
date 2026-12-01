"""RAG (Retrieval-Augmented Generation) Clinical Guidelines Service.

Provides evidence-based clinical reference retrieval for triage decision support.
Retrieves approved medical guidelines and displays their sources.
All responses are grounded in vetted reference material with explicit citations.

IMPORTANT: RAG outputs are assistive references only. They do NOT override
emergency screening, ML predictions, or clinician judgment.
"""
import logging
import uuid
from datetime import datetime, timezone
from typing import Dict, Any, List, Optional
from app.database.mongodb import get_mongodb, get_audit_events_col
from app.core.config import settings

logger = logging.getLogger("medqueue.services.rag")


# Built-in clinical guidelines knowledge base (approved references)
# In production, these would be loaded from verified medical databases
CLINICAL_GUIDELINES_KB = [
    {
        "guideline_id": "GL-TRIAGE-001",
        "title": "Emergency Severity Index (ESI) Triage Algorithm v4",
        "category": "triage",
        "source": "Agency for Healthcare Research and Quality (AHRQ)",
        "year": 2020,
        "url": "https://www.ahrq.gov/patient-safety/settings/emergency-dept/esi.html",
        "content": (
            "ESI Level 1: Immediate life-saving intervention required. Unstable airway, pulselessness, "
            "unresponsive. ESI Level 2: High-risk situation, confused/lethargic, severe pain/distress, "
            "vital sign abnormalities outside acceptable ranges. ESI Level 3: Multiple resources needed "
            "(labs, imaging, IV medications, specialty consultation). ESI Level 4: One resource expected "
            "(simple laceration repair, single diagnostic). ESI Level 5: No resources expected (medication "
            "refill, simple wound check)."
        ),
        "keywords": ["triage", "esi", "emergency", "severity", "acuity", "classification"],
    },
    {
        "guideline_id": "GL-VITALS-001",
        "title": "Normal Adult Vital Sign Ranges",
        "category": "vitals",
        "source": "American Heart Association / WHO Clinical Guidelines",
        "year": 2023,
        "url": "https://www.heart.org/en/health-topics/high-blood-pressure",
        "content": (
            "Normal vital sign ranges for adults: Blood Pressure: Systolic 90-120 mmHg, Diastolic 60-80 mmHg. "
            "Heart Rate: 60-100 bpm. Respiratory Rate: 12-20 breaths/min. Temperature: 97.8-99.1°F (36.5-37.3°C). "
            "SpO2: 95-100%. Critical thresholds requiring immediate evaluation: SpO2 < 90%, SBP > 180 or < 90, "
            "HR > 130 or < 45, RR > 30 or < 10, Temperature > 104°F."
        ),
        "keywords": ["vitals", "blood pressure", "heart rate", "spo2", "oxygen", "temperature", "respiratory"],
    },
    {
        "guideline_id": "GL-CHEST-001",
        "title": "Acute Chest Pain Evaluation Protocol",
        "category": "chest_pain",
        "source": "American College of Cardiology / American Heart Association",
        "year": 2021,
        "url": "https://www.acc.org/guidelines",
        "content": (
            "All patients presenting with acute chest pain should receive: 12-lead ECG within 10 minutes of arrival, "
            "Serial troponin measurements (high-sensitivity preferred), Chest radiograph. Risk stratification using "
            "HEART score or TIMI score. ST-elevation MI (STEMI): Activate cardiac catheterization lab immediately. "
            "Non-STEMI: Admit for serial troponins and cardiology consultation. Low-risk chest pain: Consider "
            "observation unit with stress testing."
        ),
        "keywords": ["chest pain", "cardiac", "heart attack", "stemi", "troponin", "ecg", "myocardial"],
    },
    {
        "guideline_id": "GL-STROKE-001",
        "title": "Acute Stroke Assessment - BE-FAST Protocol",
        "category": "stroke",
        "source": "American Stroke Association",
        "year": 2022,
        "url": "https://www.stroke.org",
        "content": (
            "BE-FAST screening: Balance (sudden loss), Eyes (vision changes), Face (drooping), "
            "Arms (weakness), Speech (slurred/confused), Time (call emergency services). "
            "Door-to-needle time for IV alteplase: < 60 minutes. CT head without contrast within 25 minutes. "
            "Large vessel occlusion: Consider mechanical thrombectomy within 24 hours of symptom onset. "
            "Blood pressure management: Permissive hypertension up to 220/120 unless thrombolysis planned."
        ),
        "keywords": ["stroke", "cva", "facial drooping", "slurred speech", "neurological", "alteplase"],
    },
    {
        "guideline_id": "GL-RESP-001",
        "title": "Acute Respiratory Distress Management",
        "category": "respiratory",
        "source": "Global Initiative for Asthma (GINA) / BTS Guidelines",
        "year": 2023,
        "url": "https://ginasthma.org",
        "content": (
            "Acute asthma/COPD exacerbation: Administer inhaled SABA (salbutamol 2.5-5mg nebulized). "
            "Oxygen therapy targeting SpO2 94-98% (88-92% in COPD). Systemic corticosteroids within 1 hour. "
            "Severe exacerbation indicators: inability to speak in sentences, RR > 25, HR > 110, SpO2 < 92%. "
            "Life-threatening: silent chest, bradycardia, cyanosis, exhaustion, altered consciousness."
        ),
        "keywords": ["breathing", "respiratory", "asthma", "copd", "dyspnea", "shortness of breath", "wheezing"],
    },
    {
        "guideline_id": "GL-SEPSIS-001",
        "title": "Sepsis Screening and Management (Surviving Sepsis Campaign)",
        "category": "sepsis",
        "source": "Society of Critical Care Medicine / ESICM",
        "year": 2021,
        "url": "https://www.sccm.org/SurvivingSepsisCampaign",
        "content": (
            "qSOFA criteria (≥2 indicates high risk): Respiratory rate ≥ 22, Altered mentation, "
            "Systolic BP ≤ 100 mmHg. Sepsis Hour-1 Bundle: Measure lactate, obtain blood cultures before "
            "antibiotics, administer broad-spectrum antibiotics, begin rapid administration of 30ml/kg "
            "crystalloid for hypotension or lactate ≥ 4 mmol/L, apply vasopressors if hypotensive during "
            "or after fluid resuscitation to maintain MAP ≥ 65 mmHg."
        ),
        "keywords": ["sepsis", "infection", "fever", "hypotension", "tachycardia", "qsofa", "lactate"],
    },
    {
        "guideline_id": "GL-HYPOGLYCEMIA-001",
        "title": "Hypoglycemia and Diabetic Emergency Management",
        "category": "endocrine",
        "source": "American Diabetes Association Standards of Care",
        "year": 2024,
        "url": "https://diabetesjournals.org/care",
        "content": (
            "Hypoglycemia (<70 mg/dL): Administer 15-20g fast-acting glucose, recheck in 15 minutes. "
            "Severe hypoglycemia (<54 mg/dL or altered consciousness): IV dextrose 25g or IM glucagon 1mg. "
            "DKA criteria: Blood glucose >250 mg/dL, arterial pH <7.3, bicarbonate <18, ketones present. "
            "DKA management: IV normal saline bolus, continuous insulin infusion, potassium monitoring. "
            "HHS: Blood glucose >600 mg/dL, serum osmolality >320, IV fluid resuscitation priority."
        ),
        "keywords": ["diabetes", "sugar", "glucose", "hypoglycemia", "dka", "hyperglycemia", "insulin"],
    },
    {
        "guideline_id": "GL-PAIN-001",
        "title": "Acute Pain Assessment and Management",
        "category": "pain",
        "source": "WHO Analgesic Ladder / IASP Guidelines",
        "year": 2022,
        "url": "https://www.iasp-pain.org",
        "content": (
            "Pain assessment: Use validated Numeric Rating Scale (NRS 0-10). Mild pain (1-3): Non-opioid "
            "analgesics (paracetamol, NSAIDs). Moderate pain (4-6): Weak opioids or combination therapy. "
            "Severe pain (7-10): Strong opioids with appropriate monitoring. Acute abdomen: Analgesia should "
            "NOT be withheld pending surgical evaluation. Document pain reassessment within 30 minutes of "
            "analgesic administration."
        ),
        "keywords": ["pain", "analgesic", "headache", "abdominal pain", "injury", "fracture"],
    },
]


def search_guidelines(
    query: str,
    category: Optional[str] = None,
    max_results: int = 5,
) -> List[Dict[str, Any]]:
    """Search clinical guidelines knowledge base using keyword matching.

    Returns ranked results with relevance scores and source citations.
    """
    if not query or not query.strip():
        return []

    query_terms = set(query.lower().split())
    results = []

    for guideline in CLINICAL_GUIDELINES_KB:
        # Category filter
        if category and guideline["category"] != category:
            continue

        # Compute relevance score based on keyword overlap
        keywords = set(guideline["keywords"])
        content_lower = guideline["content"].lower()
        title_lower = guideline["title"].lower()

        # Keyword match score
        keyword_matches = sum(1 for term in query_terms if any(term in kw for kw in keywords))
        # Content match score
        content_matches = sum(1 for term in query_terms if term in content_lower)
        # Title match score (weighted higher)
        title_matches = sum(2 for term in query_terms if term in title_lower)

        total_score = keyword_matches * 3 + content_matches + title_matches

        if total_score > 0:
            results.append({
                "guideline_id": guideline["guideline_id"],
                "title": guideline["title"],
                "category": guideline["category"],
                "source": guideline["source"],
                "year": guideline["year"],
                "url": guideline["url"],
                "content": guideline["content"],
                "relevance_score": round(total_score / (len(query_terms) * 6) * 100, 1),
                "matched_terms": [t for t in query_terms if any(t in kw for kw in keywords) or t in content_lower],
            })

    # Sort by relevance score descending
    results.sort(key=lambda x: x["relevance_score"], reverse=True)
    return results[:max_results]


def get_triage_references(
    chief_complaint: str,
    symptoms: Optional[List[str]] = None,
    vitals_summary: Optional[str] = None,
) -> Dict[str, Any]:
    """Retrieve relevant clinical guidelines for a triage assessment.

    Combines chief complaint, symptoms, and vital sign concerns to find
    the most relevant approved clinical references.
    """
    # Build comprehensive query
    query_parts = [chief_complaint]
    if symptoms:
        query_parts.extend(symptoms)
    if vitals_summary:
        query_parts.append(vitals_summary)
    query = " ".join(query_parts)

    references = search_guidelines(query, max_results=5)

    # Always include triage and vitals baseline
    baseline_ids = {"GL-TRIAGE-001", "GL-VITALS-001"}
    existing_ids = {r["guideline_id"] for r in references}
    for gl in CLINICAL_GUIDELINES_KB:
        if gl["guideline_id"] in baseline_ids and gl["guideline_id"] not in existing_ids:
            references.append({
                "guideline_id": gl["guideline_id"],
                "title": gl["title"],
                "category": gl["category"],
                "source": gl["source"],
                "year": gl["year"],
                "url": gl["url"],
                "content": gl["content"],
                "relevance_score": 10.0,
                "matched_terms": ["baseline_reference"],
            })

    return {
        "query_used": query[:200],
        "total_references_found": len(references),
        "references": references,
        "disclaimer": (
            "These clinical guidelines are assistive references only. They do NOT replace "
            "clinical judgment, emergency screening protocols, or ML triage predictions. "
            "The treating clinician remains responsible for all diagnostic and therapeutic decisions."
        ),
        "retrieved_at": datetime.now(timezone.utc).isoformat(),
    }


def save_rag_query(
    encounter_id: str,
    query: str,
    results: Dict[str, Any],
    requested_by: str,
) -> str:
    """Persist RAG query and results for audit trail."""
    db = get_mongodb()
    query_id = f"RAG-{uuid.uuid4().hex[:8].upper()}"

    db.rag_queries.insert_one({
        "query_id": query_id,
        "encounter_id": encounter_id,
        "query_text": query,
        "results_count": results.get("total_references_found", 0),
        "guideline_ids": [r["guideline_id"] for r in results.get("references", [])],
        "requested_by": requested_by,
        "timestamp": datetime.now(timezone.utc).isoformat(),
    })

    get_audit_events_col().insert_one({
        "audit_id": f"AUD-{uuid.uuid4().hex[:10]}",
        "action": "RAG_QUERY",
        "resource_type": "rag_query",
        "resource_id": query_id,
        "user_id": requested_by,
        "timestamp": datetime.now(timezone.utc).isoformat(),
        "details": f"RAG query for encounter {encounter_id}: {query[:100]}",
    })

    return query_id


def get_all_guidelines() -> List[Dict[str, Any]]:
    """Return all available clinical guidelines in the knowledge base."""
    return [
        {
            "guideline_id": gl["guideline_id"],
            "title": gl["title"],
            "category": gl["category"],
            "source": gl["source"],
            "year": gl["year"],
            "url": gl["url"],
        }
        for gl in CLINICAL_GUIDELINES_KB
    ]
