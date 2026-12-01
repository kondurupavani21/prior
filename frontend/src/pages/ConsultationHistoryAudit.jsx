import React, { useState, useEffect } from 'react';
import api from '../services/api';
import { ClipboardList, ShieldCheck, RefreshCw, Clock, UserCheck, ArrowRightLeft } from 'lucide-react';

export default function ConsultationHistoryAudit() {
  const [consultations, setConsultations] = useState([]);
  const [auditEvents, setAuditEvents] = useState([]);
  const [doctorOverrides, setDoctorOverrides] = useState([]);
  const [loading, setLoading] = useState(true);
  const [tab, setTab] = useState('consultations'); // 'consultations' | 'audit' | 'overrides'

  const fetchData = async () => {
    setLoading(true);
    try {
      const [cons, auditResp] = await Promise.all([
        api.getConsultations().catch(() => []),
        api.getConsultationAudit(150).catch(() => ({ audit_events: [], doctor_overrides: [] })),
      ]);
      setConsultations(Array.isArray(cons) ? cons : []);
      setAuditEvents(auditResp?.audit_events || []);
      setDoctorOverrides(auditResp?.doctor_overrides || []);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchData();
  }, []);

  return (
    <div className="space-y-6">
      <div className="bg-white rounded-3xl p-6 border border-slate-200/80 shadow-xs flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <div className="w-12 h-12 rounded-2xl bg-blue-600 text-white flex items-center justify-center shadow-md shadow-blue-500/20">
            <ClipboardList className="w-6 h-6" />
          </div>
          <div>
            <h2 className="text-xl sm:text-2xl font-black text-slate-900 tracking-tight">
              Consultation History &amp; Audit
            </h2>
            <p className="text-xs text-slate-500">
              Immutable visit consultations, prescriptions, doctor priority overrides, and clinical audit trail.
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={fetchData}
          disabled={loading}
          className="px-4 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-xs font-bold text-slate-700 flex items-center gap-2 cursor-pointer"
        >
          <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
          <span>Refresh</span>
        </button>
      </div>

      {/* Tabs */}
      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          onClick={() => setTab('consultations')}
          className={`px-4 py-2 rounded-xl text-xs font-bold transition cursor-pointer ${
            tab === 'consultations' ? 'bg-blue-600 text-white' : 'bg-white border border-slate-200 text-slate-600'
          }`}
        >
          Consultations ({consultations.length})
        </button>
        <button
          type="button"
          onClick={() => setTab('audit')}
          className={`px-4 py-2 rounded-xl text-xs font-bold transition cursor-pointer ${
            tab === 'audit' ? 'bg-blue-600 text-white' : 'bg-white border border-slate-200 text-slate-600'
          }`}
        >
          Clinical Audit Trail ({auditEvents.length})
        </button>
        <button
          type="button"
          onClick={() => setTab('overrides')}
          className={`px-4 py-2 rounded-xl text-xs font-bold transition cursor-pointer ${
            tab === 'overrides' ? 'bg-blue-600 text-white' : 'bg-white border border-slate-200 text-slate-600'
          }`}
        >
          Doctor Priority Overrides ({doctorOverrides.length})
        </button>
      </div>

      {tab === 'consultations' && (
        <div className="bg-white rounded-3xl p-6 border border-slate-200/80 shadow-xs space-y-3">
          {consultations.length === 0 ? (
            <p className="text-xs text-slate-400 text-center py-10">No completed consultations recorded in database yet.</p>
          ) : (
            consultations.map((c, idx) => (
              <div key={c.consultation_id || c.id || idx} className="p-4 rounded-2xl bg-slate-50 border border-slate-200/70 space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <span className="font-mono text-xs font-bold px-2 py-0.5 rounded bg-blue-100 text-blue-800">
                      {c.patient_code}
                    </span>
                    <span className="text-sm font-bold text-slate-900">{c.patient_name || c.patient_code}</span>
                    <span className="text-xs text-slate-500">• {c.consultation_date} {c.consultation_time || ''}</span>
                  </div>
                  <span className="text-xs font-semibold text-emerald-700 bg-emerald-50 border border-emerald-200 px-2.5 py-0.5 rounded-full flex items-center gap-1">
                    <UserCheck className="w-3.5 h-3.5" />
                    <span>{c.doctor_name}</span>
                  </span>
                </div>
                <p className="text-xs text-slate-800">
                  <strong>Diagnosis:</strong> {c.diagnosis}
                </p>
                {c.notes && (
                  <p className="text-xs text-slate-600">
                    <strong>Doctor Notes:</strong> {c.notes}
                  </p>
                )}
                {Array.isArray(c.prescription) && c.prescription.length > 0 && (
                  <div className="text-[11px] text-slate-600">
                    <strong>Prescriptions:</strong>{' '}
                    {c.prescription.map((p) => `${p.medicine || p.medicine_name || ''} ${p.dosage || ''}`).join(', ')}
                  </div>
                )}
              </div>
            ))
          )}
        </div>
      )}

      {tab === 'audit' && (
        <div className="bg-white rounded-3xl p-6 border border-slate-200/80 shadow-xs space-y-2.5">
          {auditEvents.length === 0 ? (
            <p className="text-xs text-slate-400 text-center py-10">No audit events recorded yet.</p>
          ) : (
            auditEvents.map((ev) => (
              <div key={ev.audit_id} className="p-3.5 rounded-xl bg-slate-50 border border-slate-200/70 flex flex-wrap items-center justify-between gap-2 text-xs">
                <div className="flex items-center gap-2.5">
                  <ShieldCheck className="w-4 h-4 text-blue-600 shrink-0" />
                  <div>
                    <span className="font-mono font-bold text-blue-700 mr-2">{ev.action}</span>
                    <span className="text-slate-700">{ev.details}</span>
                  </div>
                </div>
                <span className="text-[11px] font-mono text-slate-400 flex items-center gap-1">
                  <Clock className="w-3 h-3" />
                  {ev.timestamp}
                </span>
              </div>
            ))
          )}
        </div>
      )}

      {tab === 'overrides' && (
        <div className="bg-white rounded-3xl p-6 border border-slate-200/80 shadow-xs space-y-2.5">
          {doctorOverrides.length === 0 ? (
            <p className="text-xs text-slate-400 text-center py-10">No doctor priority overrides recorded yet.</p>
          ) : (
            doctorOverrides.map((ov) => (
              <div key={ov.override_id} className="p-4 rounded-xl bg-amber-50/70 border border-amber-200 text-xs space-y-1">
                <div className="flex items-center justify-between">
                  <span className="font-bold text-slate-900 flex items-center gap-1.5">
                    <ArrowRightLeft className="w-4 h-4 text-amber-600" />
                    {ov.patient_code}: Level {ov.previous_priority} → Level {ov.new_priority}
                  </span>
                  <span className="text-[11px] font-mono text-slate-500">{ov.timestamp}</span>
                </div>
                <p className="text-slate-700"><strong>Reason:</strong> {ov.override_reason}</p>
                <p className="text-[11px] text-slate-500">By: {ov.doctor_id}</p>
              </div>
            ))
          )}
        </div>
      )}
    </div>
  );
}
