import React, { useState, useEffect, useMemo, useCallback } from 'react';
import api from '../services/api';
import { useApp } from '../context/AppContext';
import {
  FileText,
  Upload,
  ZoomIn,
  ZoomOut,
  ChevronLeft,
  ChevronRight,
  AlertTriangle,
  CheckCircle2,
  Edit3,
  Save,
  ShieldCheck,
  RefreshCw,
  FileSearch,
  RotateCcw,
} from 'lucide-react';

const DOCUMENT_CATEGORIES = [
  { id: 'PRESCRIPTION', label: 'Prescription' },
  { id: 'LAB_REPORT', label: 'Lab Report' },
  { id: 'RADIOLOGY', label: 'Radiology' },
  { id: 'DISCHARGE_SUMMARY', label: 'Discharge Summary' },
];

const ALLOWED_EXTENSIONS = ['.pdf', '.jpg', '.jpeg', '.png'];
const MAX_SIZE_BYTES = 15 * 1024 * 1024;

export default function MedicalOCRReview() {
  const { patients: localPatients, addToast } = useApp();

  const [backendPatients, setBackendPatients] = useState([]);
  const [selectedPatientCode, setSelectedPatientCode] = useState('');
  const [category, setCategory] = useState('PRESCRIPTION');
  const [documents, setDocuments] = useState([]);
  const [selectedDoc, setSelectedDoc] = useState(null);
  const [rawPreviewText, setRawPreviewText] = useState('');
  const [uploading, setUploading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  // Left-column preview controls
  const [zoom, setZoom] = useState(100);
  const [pageNum, setPageNum] = useState(1);
  const [totalPages, setTotalPages] = useState(1);

  // Right-column Verify & Edit state
  const [isEditing, setIsEditing] = useState(false);
  const [editedFields, setEditedFields] = useState([]);
  const [editedFieldIndices, setEditedFieldIndices] = useState(new Set());
  const [reviewerNotes, setReviewerNotes] = useState('');

  // Load real patients from backend + merge with local patients
  useEffect(() => {
    api.searchPatients('')
      .then((list) => {
        if (Array.isArray(list)) {
          setBackendPatients(list);
          if (list.length > 0 && !selectedPatientCode) {
            setSelectedPatientCode(list[0].patient_code);
          }
        }
      })
      .catch(() => {});
  }, [selectedPatientCode]);

  const patientOptions = useMemo(() => {
    const map = new Map();
    backendPatients.forEach((p) => {
      map.set(p.patient_code, {
        code: p.patient_code,
        name: p.full_name,
      });
    });
    (localPatients || []).forEach((p) => {
      const code = p.patientId || p.patient_code;
      if (code && !map.has(code)) {
        map.set(code, { code, name: p.patientName || p.full_name || code });
      }
    });
    return Array.from(map.values());
  }, [backendPatients, localPatients]);

  const loadPatientDocuments = useCallback(async (pCode) => {
    if (!pCode) return;
    setError('');
    try {
      const docs = await api.getPatientDocuments(pCode);
      setDocuments(Array.isArray(docs) ? docs : []);
      if (Array.isArray(docs) && docs.length > 0) {
        setSelectedDoc(docs[0]);
      } else {
        setSelectedDoc(null);
      }
    } catch (err) {
      setDocuments([]);
      setSelectedDoc(null);
      setError(err.message || 'Unable to load patient documents.');
    }
  }, []);

  useEffect(() => {
    if (selectedPatientCode) {
      loadPatientDocuments(selectedPatientCode);
    }
  }, [selectedPatientCode, loadPatientDocuments]);

  // Sync edit buffer & page count whenever selectedDoc changes
  useEffect(() => {
    if (!selectedDoc) {
      setEditedFields([]);
      setEditedFieldIndices(new Set());
      setRawPreviewText('');
      setPageNum(1);
      setTotalPages(1);
      return;
    }
    setEditedFields((selectedDoc.extracted_fields || []).map((f) => ({ ...f })));
    setEditedFieldIndices(new Set());
    setIsEditing(false);
    setPageNum(1);
    setTotalPages(selectedDoc.page_count || 1);
    setReviewerNotes(selectedDoc.reviewer_notes || '');

    api.getDocumentContent(selectedDoc.document_id)
      .then((res) => setRawPreviewText(res?.extracted_text || selectedDoc.extracted_text_preview || ''))
      .catch(() => setRawPreviewText(selectedDoc.extracted_text_preview || ''));
  }, [selectedDoc]);

  const handleFileUpload = async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setError('');

    if (!selectedPatientCode) {
      setError('Please select a patient before uploading a medical document.');
      return;
    }

    const ext = file.name.slice(file.name.lastIndexOf('.')).toLowerCase();
    if (!ALLOWED_EXTENSIONS.includes(ext)) {
      setError(`Unsupported file type '${ext}'. Allowed: PDF, JPG, JPEG, PNG.`);
      return;
    }
    if (file.size > MAX_SIZE_BYTES) {
      setError('File exceeds maximum allowed size of 15 MB.');
      return;
    }

    setUploading(true);
    try {
      const uploaded = await api.uploadDocument(selectedPatientCode, file, category, {
        document_category: category,
      });
      addToast(`Uploaded & processed ${file.name} (${category})`, 'success');
      await loadPatientDocuments(selectedPatientCode);
      setSelectedDoc(uploaded);
    } catch (err) {
      setError(err.message || 'Document upload and OCR extraction failed.');
    } finally {
      setUploading(false);
      e.target.value = '';
    }
  };

  // Compute actual confidence percentage from extracted items (never fabricated)
  const confidenceMetrics = useMemo(() => {
    if (!selectedDoc) return { pct: null, uncertainCount: 0 };
    const scores = [];
    (selectedDoc.extracted_fields || []).forEach((f) => {
      if (typeof f.confidence === 'number') scores.push(f.confidence);
    });
    (selectedDoc.extracted_labs || []).forEach((l) => {
      if (typeof l.confidence === 'number') scores.push(l.confidence);
    });
    (selectedDoc.extracted_medications || []).forEach((m) => {
      if (typeof m.confidence === 'number') scores.push(m.confidence);
    });
    const avg = scores.length > 0 ? Math.round((scores.reduce((a, b) => a + b, 0) / scores.length) * 100) : null;
    const uncertainCount =
      (selectedDoc.extracted_fields || []).filter((f) => f.is_uncertain || (f.confidence ?? 1) < 0.8).length +
      (selectedDoc.extracted_medications || []).filter((m) => m.is_uncertain || (m.confidence ?? 1) < 0.8).length;
    return { pct: avg, uncertainCount };
  }, [selectedDoc]);

  const handleFieldEdit = (idx, newValue) => {
    setEditedFields((prev) =>
      prev.map((item, i) =>
        i === idx
          ? { ...item, extracted_value: newValue, status: 'VERIFIED', is_uncertain: false }
          : item
      )
    );
    setEditedFieldIndices((prev) => new Set(prev).add(idx));
  };

  const handleSaveToRecord = async () => {
    if (!selectedDoc) return;
    setSaving(true);
    setError('');
    try {
      const verifiedConditions = editedFields
        .filter((f) => ['condition', 'diagnosis'].includes(f.field_name) && f.extracted_value)
        .map((f) => f.extracted_value);
      const verifiedMedications = [
        ...editedFields
          .filter((f) => f.field_name === 'medication' && f.extracted_value)
          .map((f) => f.extracted_value),
        ...(selectedDoc.extracted_medications || [])
          .map((m) => `${m.medicine_name}${m.dosage ? ` ${m.dosage}` : ''}`.trim()),
      ].filter((v, i, a) => v && a.indexOf(v) === i);
      const verifiedAllergies = editedFields
        .filter((f) => f.field_name === 'allergy' && f.extracted_value)
        .map((f) => f.extracted_value);

      const verifiedPayload = {
        verification_status: 'VERIFIED',
        verified_conditions: verifiedConditions,
        verified_medications: verifiedMedications,
        verified_allergies: verifiedAllergies,
        reviewer_notes: reviewerNotes || 'Verified by clinician via Medical OCR Review',
      };
      const updated = await api.verifyDocument(selectedDoc.document_id, verifiedPayload);
      setSelectedDoc(updated);
      setDocuments((prev) => prev.map((d) => (d.document_id === updated.document_id ? updated : d)));
      setIsEditing(false);
      addToast('Verified OCR data saved to patient medical record & history.', 'success');
    } catch (err) {
      setError(err.message || 'Failed to save verified OCR record.');
    } finally {
      setSaving(false);
    }
  };

  const isPdf = selectedDoc?.filename?.toLowerCase().endsWith('.pdf');
  const isImage = /\.(png|jpg|jpeg)$/i.test(selectedDoc?.filename || '');
  const filePreviewUrl = selectedDoc
    ? `${api.getDocumentFileUrl(selectedDoc.document_id)}${isPdf ? `#page=${pageNum}&zoom=${zoom}` : ''}`
    : null;

  return (
    <div className="space-y-6">
      {/* Header & Step 1: Patient + Category + Upload */}
      <div className="bg-white rounded-3xl p-6 border border-slate-200/80 shadow-xs space-y-5">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <div className="w-12 h-12 rounded-2xl bg-blue-600 text-white flex items-center justify-center shadow-md shadow-blue-500/20">
              <FileSearch className="w-6 h-6" />
            </div>
            <div>
              <h2 className="text-xl sm:text-2xl font-black text-slate-900 tracking-tight">
                Medical OCR Review
              </h2>
              <p className="text-xs text-slate-500">
                Upload clinical documents, inspect OCR confidence, verify &amp; edit fields before saving to medical history.
              </p>
            </div>
          </div>

          {/* Patient Selector */}
          <div className="flex items-center gap-2">
            <label className="text-xs font-bold text-slate-600">Patient:</label>
            <select
              value={selectedPatientCode}
              onChange={(e) => setSelectedPatientCode(e.target.value)}
              className="px-3.5 py-2 rounded-xl border border-slate-200 text-xs font-semibold text-slate-800 bg-slate-50 focus:outline-hidden focus:border-blue-500 min-w-[220px]"
            >
              {patientOptions.length === 0 ? (
                <option value="">No registered patients found</option>
              ) : (
                patientOptions.map((p) => (
                  <option key={p.code} value={p.code}>
                    {p.name} ({p.code})
                  </option>
                ))
              )}
            </select>
          </div>
        </div>

        {/* 4 Document Categories + Upload Control */}
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 pt-4 border-t border-slate-100">
          <div className="flex flex-wrap items-center gap-2">
            {DOCUMENT_CATEGORIES.map((cat) => (
              <button
                key={cat.id}
                type="button"
                onClick={() => setCategory(cat.id)}
                className={`px-3.5 py-2 rounded-xl text-xs font-bold transition cursor-pointer ${
                  category === cat.id
                    ? 'bg-blue-600 text-white shadow-sm shadow-blue-500/20'
                    : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                }`}
              >
                {cat.label}
              </button>
            ))}
          </div>

          <label className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold shadow-sm cursor-pointer transition">
            <Upload className="w-4 h-4" />
            <span>{uploading ? 'Extracting OCR...' : `Upload ${DOCUMENT_CATEGORIES.find((c) => c.id === category)?.label} (PDF/JPG/PNG)`}</span>
            <input
              type="file"
              accept=".pdf,.jpg,.jpeg,.png"
              disabled={uploading || !selectedPatientCode}
              onChange={handleFileUpload}
              className="hidden"
            />
          </label>
        </div>

        {error && (
          <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-xs text-rose-700 flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 shrink-0" />
            <span>{error}</span>
          </div>
        )}
      </div>

      {/* Document Switcher Pills */}
      {documents.length > 0 && (
        <div className="flex items-center gap-2 overflow-x-auto pb-1">
          {documents.map((doc) => (
            <button
              key={doc.document_id}
              type="button"
              onClick={() => setSelectedDoc(doc)}
              className={`shrink-0 px-3.5 py-2 rounded-xl border text-xs font-semibold flex items-center gap-2 transition cursor-pointer ${
                selectedDoc?.document_id === doc.document_id
                  ? 'bg-blue-50 border-blue-400 text-blue-800'
                  : 'bg-white border-slate-200 text-slate-600 hover:bg-slate-50'
              }`}
            >
              <FileText className="w-3.5 h-3.5" />
              <span>{doc.filename}</span>
              <span
                className={`px-1.5 py-0.5 rounded text-[10px] font-bold ${
                  doc.verification_status === 'VERIFIED'
                    ? 'bg-emerald-100 text-emerald-700'
                    : 'bg-amber-100 text-amber-700'
                }`}
              >
                {doc.verification_status}
              </span>
            </button>
          ))}
        </div>
      )}

      {/* Step 2-5: Two-Column Document Preview & Structured Extraction */}
      {selectedDoc ? (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          {/* LEFT COLUMN: Document Preview with Zoom & Page Navigation */}
          <div className="bg-white rounded-3xl border border-slate-200/80 shadow-xs flex flex-col overflow-hidden">
            <div className="px-5 py-3.5 border-b border-slate-100 flex flex-wrap items-center justify-between gap-2 bg-slate-50">
              <div className="flex items-center gap-2">
                <span className="px-2.5 py-1 rounded-lg bg-blue-100 text-blue-800 text-[11px] font-bold uppercase">
                  {selectedDoc.document_category || selectedDoc.document_type || 'DOCUMENT'}
                </span>
                <span className="text-xs font-semibold text-slate-700 truncate max-w-[180px]">
                  {selectedDoc.filename}
                </span>
              </div>

              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => setZoom((z) => Math.max(50, z - 25))}
                  className="p-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-100 text-slate-600 cursor-pointer"
                  title="Zoom Out"
                >
                  <ZoomOut className="w-3.5 h-3.5" />
                </button>
                <span className="text-xs font-mono font-bold text-slate-600 px-1.5">{zoom}%</span>
                <button
                  type="button"
                  onClick={() => setZoom((z) => Math.min(200, z + 25))}
                  className="p-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-100 text-slate-600 cursor-pointer"
                  title="Zoom In"
                >
                  <ZoomIn className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => setZoom(100)}
                  className="p-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-100 text-slate-600 cursor-pointer"
                  title="Reset Zoom"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                </button>

                {totalPages > 1 && (
                  <div className="flex items-center gap-1 ml-2 pl-2 border-l border-slate-200">
                    <button
                      type="button"
                      disabled={pageNum <= 1}
                      onClick={() => setPageNum((p) => Math.max(1, p - 1))}
                      className="p-1 rounded-lg border border-slate-200 bg-white disabled:opacity-40 cursor-pointer"
                    >
                      <ChevronLeft className="w-3.5 h-3.5" />
                    </button>
                    <span className="text-[11px] font-mono text-slate-600">
                      {pageNum}/{totalPages}
                    </span>
                    <button
                      type="button"
                      disabled={pageNum >= totalPages}
                      onClick={() => setPageNum((p) => Math.min(totalPages, p + 1))}
                      className="p-1 rounded-lg border border-slate-200 bg-white disabled:opacity-40 cursor-pointer"
                    >
                      <ChevronRight className="w-3.5 h-3.5" />
                    </button>
                  </div>
                )}
              </div>
            </div>

            <div className="p-4 bg-slate-100/70 min-h-[460px] flex items-center justify-center overflow-auto">
              {isImage ? (
                <img
                  src={filePreviewUrl}
                  alt={selectedDoc.filename}
                  style={{ transform: `scale(${zoom / 100})`, transformOrigin: 'center top' }}
                  className="max-w-full rounded-xl shadow-md transition-transform"
                />
              ) : isPdf ? (
                <iframe
                  title={selectedDoc.filename}
                  src={filePreviewUrl}
                  className="w-full h-[460px] rounded-xl border border-slate-200 bg-white"
                />
              ) : (
                <pre className="w-full h-[440px] overflow-auto p-4 rounded-xl bg-white border border-slate-200 text-xs text-slate-700 whitespace-pre-wrap font-mono">
                  {rawPreviewText || 'No raw text preview available.'}
                </pre>
              )}
            </div>
          </div>

          {/* RIGHT COLUMN: Structured Extracted Information, Confidence & Verify/Save */}
          <div className="bg-white rounded-3xl border border-slate-200/80 shadow-xs p-6 flex flex-col justify-between space-y-5">
            <div className="space-y-4">
              {/* Confidence Header */}
              <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-slate-100">
                <div>
                  <h3 className="text-base font-bold text-slate-900">Extracted Information</h3>
                  <p className="text-[11px] text-slate-500">
                    Engine: {selectedDoc.ocr_engine_used || 'Clinical OCR'} • Unverified until saved by clinician
                  </p>
                </div>
                {confidenceMetrics.pct !== null && (
                  <span
                    className={`px-3 py-1 rounded-full text-xs font-bold border ${
                      confidenceMetrics.pct >= 85
                        ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                        : 'bg-amber-50 text-amber-700 border-amber-200'
                    }`}
                  >
                    {confidenceMetrics.pct}% Confidence
                  </span>
                )}
              </div>

              {/* Uncertain Text Warning */}
              {(selectedDoc.has_uncertain_fields || confidenceMetrics.uncertainCount > 0) && (
                <div className="p-3.5 rounded-2xl bg-amber-50 border border-amber-200 flex items-start gap-2.5 text-xs text-amber-900">
                  <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                  <div>
                    <p className="font-bold">Uncertain Text Warning</p>
                    <p className="text-[11px] text-amber-800 mt-0.5">
                      {confidenceMetrics.uncertainCount} low-confidence or incomplete field(s) detected. Please review and edit before saving to record.
                    </p>
                  </div>
                </div>
              )}

              {/* Structured Fields */}
              <div className="space-y-2.5 max-h-[280px] overflow-y-auto pr-1">
                {editedFields.length === 0 ? (
                  <p className="text-xs text-slate-400 italic">No structured fields detected in this document.</p>
                ) : (
                  editedFields.map((field, idx) => {
                    const isLowConf = field.is_uncertain || (field.confidence ?? 1) < 0.8;
                    const isModified = editedFieldIndices.has(idx);
                    return (
                      <div
                        key={`${field.field_name}-${idx}`}
                        className={`p-3 rounded-xl border text-xs transition ${
                          isModified
                            ? 'bg-blue-50/70 border-blue-300'
                            : isLowConf
                            ? 'bg-amber-50/80 border-amber-300'
                            : 'bg-slate-50 border-slate-200/80'
                        }`}
                      >
                        <div className="flex items-center justify-between mb-1">
                          <span className="font-bold uppercase tracking-wider text-[10px] text-slate-500">
                            {field.field_name.replace(/_/g, ' ')}
                          </span>
                          <div className="flex items-center gap-1.5">
                            {isModified && (
                              <span className="px-1.5 py-0.5 rounded bg-blue-100 text-blue-700 text-[10px] font-bold">
                                Edited
                              </span>
                            )}
                            {typeof field.confidence === 'number' && (
                              <span className="text-[10px] font-mono text-slate-500">
                                {Math.round(field.confidence * 100)}%
                              </span>
                            )}
                          </div>
                        </div>

                        {isEditing ? (
                          <input
                            type="text"
                            value={field.extracted_value || ''}
                            onChange={(e) => handleFieldEdit(idx, e.target.value)}
                            className="w-full px-2.5 py-1.5 rounded-lg border border-blue-300 bg-white text-xs text-slate-900 focus:outline-hidden focus:border-blue-600"
                          />
                        ) : (
                          <p className="font-semibold text-slate-800">{field.extracted_value}</p>
                        )}
                      </div>
                    );
                  })
                )}

                {/* Structured Medications */}
                {(selectedDoc.extracted_medications || []).length > 0 && (
                  <div className="pt-2">
                    <h4 className="text-[11px] font-bold uppercase tracking-wider text-slate-500 mb-1.5">
                      Extracted Medications
                    </h4>
                    <div className="space-y-1.5">
                      {selectedDoc.extracted_medications.map((m, idx) => (
                        <div
                          key={idx}
                          className={`p-2.5 rounded-xl border text-xs flex items-center justify-between ${
                            m.is_uncertain ? 'bg-amber-50 border-amber-300' : 'bg-slate-50 border-slate-200'
                          }`}
                        >
                          <div>
                            <span className="font-bold text-slate-900">{m.medicine_name}</span>{' '}
                            <span className="text-slate-600">
                              {m.dosage || '[Dosage uncertain]'} {m.frequency || ''} {m.duration ? `(${m.duration})` : ''}
                            </span>
                          </div>
                          <span className="text-[10px] font-mono text-slate-500">
                            {Math.round((m.confidence || 0.7) * 100)}%
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {/* Structured Lab Results */}
                {(selectedDoc.extracted_labs || []).length > 0 && (
                  <div className="pt-2">
                    <h4 className="text-[11px] font-bold uppercase tracking-wider text-slate-500 mb-1.5">
                      Extracted Lab Results
                    </h4>
                    <div className="space-y-1.5">
                      {selectedDoc.extracted_labs.map((l, idx) => (
                        <div
                          key={idx}
                          className="p-2.5 rounded-xl border bg-slate-50 border-slate-200 text-xs flex items-center justify-between"
                        >
                          <div>
                            <span className="font-bold text-slate-900">{l.test_name}:</span>{' '}
                            <span className="font-mono text-slate-800">
                              {l.result_value} {l.unit || ''}
                            </span>
                            {l.reference_range && (
                              <span className="text-[10px] text-slate-400 ml-2">(Ref: {l.reference_range})</span>
                            )}
                          </div>
                          {l.is_abnormal && (
                            <span className="px-2 py-0.5 rounded bg-rose-100 text-rose-700 text-[10px] font-bold">
                              {l.flag || 'ABNORMAL'}
                            </span>
                          )}
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>

              {/* Reviewer Notes */}
              <div>
                <label className="block text-[11px] font-bold text-slate-600 mb-1">
                  Clinician Verification Notes
                </label>
                <input
                  type="text"
                  value={reviewerNotes}
                  onChange={(e) => setReviewerNotes(e.target.value)}
                  placeholder="Optional verification notes..."
                  className="w-full px-3 py-2 rounded-xl border border-slate-200 text-xs text-slate-800 focus:outline-hidden focus:border-blue-500"
                />
              </div>
            </div>

            {/* Step 5: Prominent Verify & Edit and Save to Record Buttons */}
            <div className="pt-4 border-t border-slate-100 flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-1.5 text-[11px] text-slate-500">
                <ShieldCheck className="w-4 h-4 text-emerald-600" />
                <span>Status: <strong>{selectedDoc.verification_status}</strong></span>
              </div>

              <div className="flex items-center gap-2.5">
                <button
                  type="button"
                  onClick={() => setIsEditing((v) => !v)}
                  className={`px-4 py-2.5 rounded-xl text-xs font-bold flex items-center gap-2 border transition cursor-pointer ${
                    isEditing
                      ? 'bg-blue-50 border-blue-400 text-blue-700'
                      : 'bg-white border-slate-300 text-slate-700 hover:bg-slate-50'
                  }`}
                >
                  <Edit3 className="w-4 h-4" />
                  <span>{isEditing ? 'Done Editing' : 'Verify & Edit'}</span>
                </button>

                <button
                  type="button"
                  disabled={saving}
                  onClick={handleSaveToRecord}
                  className="px-5 py-2.5 rounded-xl bg-blue-600 hover:bg-blue-700 disabled:bg-blue-400 text-white text-xs font-bold shadow-md shadow-blue-500/20 flex items-center gap-2 transition cursor-pointer"
                >
                  {saving ? <RefreshCw className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />}
                  <span>{saving ? 'Saving...' : 'Save to Record'}</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      ) : (
        <div className="bg-white rounded-3xl p-12 border border-dashed border-slate-300 text-center space-y-2">
          <FileText className="w-12 h-12 text-slate-300 mx-auto" />
          <h3 className="text-base font-bold text-slate-700">No Medical Documents Selected</h3>
          <p className="text-xs text-slate-500 max-w-md mx-auto">
            Select a patient and upload a Prescription, Lab Report, Radiology report, or Discharge Summary (PDF, JPG, PNG) to begin OCR extraction and verification.
          </p>
        </div>
      )}
    </div>
  );
}
