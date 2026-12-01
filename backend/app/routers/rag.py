"""RAG Clinical Guidelines Retrieval Router.

Provides endpoints for searching clinical guidelines, retrieving
triage-relevant references, and listing available guidelines.
All results include explicit source citations and disclaimers.
"""
from fastapi import APIRouter, Depends, HTTPException, Query
from typing import List, Optional
from pydantic import BaseModel, Field

from app.services.rag_service import (
    search_guidelines,
    get_triage_references,
    save_rag_query,
    get_all_guidelines,
)

router = APIRouter(prefix="/rag", tags=["RAG Clinical Guidelines"])


class RAGSearchRequest(BaseModel):
    """Search clinical guidelines knowledge base."""
    query: str = Field(..., min_length=2, max_length=500, description="Search query terms")
    category: Optional[str] = Field(default=None, description="Filter by guideline category")
    max_results: int = Field(default=5, ge=1, le=20)


class RAGTriageRequest(BaseModel):
    """Retrieve triage-relevant clinical references."""
    encounter_id: str = Field(..., description="Encounter ID for audit trail")
    chief_complaint: str = Field(..., min_length=2, description="Patient's primary complaint")
    symptoms: Optional[List[str]] = Field(default_factory=list)
    vitals_summary: Optional[str] = Field(default=None, description="Summary of vital sign concerns")


class GuidelineReference(BaseModel):
    guideline_id: str
    title: str
    category: str
    source: str
    year: int
    url: str
    content: str
    relevance_score: float
    matched_terms: List[str]


class RAGSearchResponse(BaseModel):
    query_used: str
    total_references_found: int
    references: List[GuidelineReference]
    disclaimer: str
    retrieved_at: str


class GuidelineSummary(BaseModel):
    guideline_id: str
    title: str
    category: str
    source: str
    year: int
    url: str


@router.post("/search", response_model=RAGSearchResponse)
def search_clinical_guidelines(req: RAGSearchRequest):
    """Search clinical guidelines knowledge base by query terms."""
    results = search_guidelines(
        query=req.query,
        category=req.category,
        max_results=req.max_results,
    )
    return RAGSearchResponse(
        query_used=req.query,
        total_references_found=len(results),
        references=[GuidelineReference(**r) for r in results],
        disclaimer=(
            "These clinical guidelines are assistive references only. They do NOT replace "
            "clinical judgment, emergency screening protocols, or ML triage predictions."
        ),
        retrieved_at="",
    )


@router.post("/triage-references")
def get_encounter_triage_references(req: RAGTriageRequest):
    """Retrieve relevant clinical guidelines for a patient's triage assessment."""
    result = get_triage_references(
        chief_complaint=req.chief_complaint,
        symptoms=req.symptoms,
        vitals_summary=req.vitals_summary,
    )

    # Save audit trail
    query_id = save_rag_query(
        encounter_id=req.encounter_id,
        query=req.chief_complaint,
        results=result,
        requested_by="system",
    )
    result["query_id"] = query_id

    return result


@router.get("/guidelines", response_model=List[GuidelineSummary])
def list_all_guidelines():
    """List all available clinical guidelines in the knowledge base."""
    return [GuidelineSummary(**g) for g in get_all_guidelines()]


@router.get("/guidelines/{guideline_id}")
def get_guideline_detail(guideline_id: str):
    """Get full details of a specific clinical guideline."""
    from app.services.rag_service import CLINICAL_GUIDELINES_KB
    for gl in CLINICAL_GUIDELINES_KB:
        if gl["guideline_id"] == guideline_id:
            return gl
    raise HTTPException(status_code=404, detail=f"Guideline '{guideline_id}' not found.")
