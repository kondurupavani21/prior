import React, { useState, useEffect, useCallback } from 'react';
import api from '../../services/api';
import { BookOpen, Search, ExternalLink, ShieldAlert, FileCheck2 } from 'lucide-react';

export default function ClinicalGuidelinesRAGPanel({
  encounterId = 'ENC-DEFAULT',
  chiefComplaint = '',
  symptoms = [],
}) {
  const [query, setQuery] = useState(chiefComplaint || '');
  const [results, setResults] = useState([]);
  const [disclaimer, setDisclaimer] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  const fetchTriageRefs = useCallback(async (cc, syms, encId) => {
    if (!cc || cc.trim().length < 2) return;
    setLoading(true);
    setError('');
    try {
      const data = await api.getTriageReferences(encId, cc, syms);
      setResults(data?.references || []);
      setDisclaimer(data?.disclaimer || '');
    } catch (err) {
      setError(err.message || 'Failed to retrieve clinical guidelines.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (chiefComplaint && chiefComplaint.trim().length >= 2) {
      setQuery(chiefComplaint);
      fetchTriageRefs(chiefComplaint, symptoms, encounterId);
    }
  }, [chiefComplaint, encounterId, fetchTriageRefs]);

  const handleSearch = async (e) => {
    e.preventDefault();
    if (!query || query.trim().length < 2) return;
    setLoading(true);
    setError('');
    try {
      const data = await api.searchGuidelines(query.trim(), null, 5);
      setResults(data?.references || []);
      setDisclaimer(data?.disclaimer || '');
    } catch (err) {
      setError(err.message || 'Guideline search failed.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="bg-white rounded-3xl p-6 border border-slate-200/80 shadow-xs space-y-4">
      <div className="flex items-center justify-between border-b border-slate-100 pb-3">
        <div className="flex items-center gap-2">
          <BookOpen className="w-5 h-5 text-indigo-600" />
          <div>
            <h3 className="text-sm font-bold text-slate-900">
              Evidence-Based Clinical Guidelines (RAG)
            </h3>
            <p className="text-[11px] text-slate-500">
              Approved medical reference retrieval with traceable source citations
            </p>
          </div>
        </div>
        <span className="px-2 py-0.5 rounded-md bg-indigo-50 text-indigo-700 border border-indigo-200 text-[10px] font-bold">
          ASSISTIVE ONLY
        </span>
      </div>

      <form onSubmit={handleSearch} className="flex gap-2">
        <div className="relative flex-1">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search guidelines (e.g., chest pain, stroke, sepsis, asthma)..."
            className="w-full pl-9 pr-3 py-2 rounded-xl border border-slate-200 text-xs text-slate-800 focus:outline-hidden focus:border-indigo-500"
          />
        </div>
        <button
          type="submit"
          disabled={loading}
          className="px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-semibold transition cursor-pointer"
        >
          {loading ? 'Searching...' : 'Retrieve'}
        </button>
      </form>

      {error && (
        <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-xs text-rose-700">
          {error}
        </div>
      )}

      {results.length > 0 ? (
        <div className="space-y-3 max-h-96 overflow-y-auto pr-1">
          {results.map((ref) => (
            <div
              key={ref.guideline_id}
              className="p-4 rounded-2xl bg-slate-50 border border-slate-200/80 space-y-2"
            >
              <div className="flex items-start justify-between gap-2">
                <div>
                  <div className="flex items-center gap-2">
                    <span className="text-[10px] font-mono font-bold px-2 py-0.5 rounded bg-indigo-100 text-indigo-800">
                      {ref.guideline_id}
                    </span>
                    <span className="text-[10px] uppercase font-semibold text-slate-500">
                      {ref.category} • {ref.year}
                    </span>
                  </div>
                  <h4 className="text-xs font-bold text-slate-900 mt-1">{ref.title}</h4>
                </div>
                <span className="text-[10px] font-mono font-semibold text-emerald-700 bg-emerald-50 border border-emerald-200 px-2 py-0.5 rounded shrink-0">
                  Match {ref.relevance_score}%
                </span>
              </div>

              <p className="text-xs text-slate-700 leading-relaxed">{ref.content}</p>

              <div className="flex items-center justify-between pt-2 border-t border-slate-200/60 text-[11px] text-slate-500">
                <span className="flex items-center gap-1 font-medium">
                  <FileCheck2 className="w-3.5 h-3.5 text-indigo-500" />
                  Source: {ref.source}
                </span>
                {ref.url && (
                  <a
                    href={ref.url}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1 text-indigo-600 hover:underline font-semibold"
                  >
                    <span>Reference</span>
                    <ExternalLink className="w-3 h-3" />
                  </a>
                )}
              </div>
            </div>
          ))}
        </div>
      ) : (
        !loading && (
          <p className="text-xs text-slate-400 text-center py-4">
            Enter a symptom or clinical topic to retrieve approved clinical guidelines.
          </p>
        )
      )}

      {disclaimer && (
        <div className="p-3 rounded-xl bg-amber-50 border border-amber-200/80 flex items-start gap-2 text-[11px] text-amber-800">
          <ShieldAlert className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
          <span>{disclaimer}</span>
        </div>
      )}
    </div>
  );
}
