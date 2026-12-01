import React, { useState, useEffect, useCallback } from 'react';
import { Link } from 'react-router-dom';
import api from '../services/api';
import {
  Search,
  Clock,
  CheckCircle2,
  MapPin,
  RefreshCw,
  ShieldCheck,
  AlertCircle,
  Stethoscope,
  ArrowLeft,
  Users,
  Ticket,
  Globe,
} from 'lucide-react';

const TRANSLATIONS = {
  en: {
    title: 'Track My Queue',
    subtitle: 'Check your live OPD token position, patients ahead, and estimated wait time — no account required.',
    waitingRoomLink: 'Public Waiting Room',
    patientIdLabel: 'Patient ID *',
    patientIdPlaceholder: 'e.g., PAT-1001',
    tokenLabel: 'Token Number (Optional)',
    tokenPlaceholder: 'e.g., 1',
    trackButton: 'Track Queue',
    trackingButton: 'Checking Queue...',
    missingIdError: 'Please enter your Patient ID (e.g., PAT-1001).',
    tokenNumber: 'Your Token',
    queuePosition: 'Queue Position',
    patientsAhead: 'Patients Ahead',
    estimatedWait: 'Estimated Wait',
    visitStatus: 'Visit Status',
    currentlyServing: 'Currently Serving',
    assignedRoom: 'Assigned Room',
    lastUpdated: 'Last updated',
    autoRefresh: 'Auto-refreshing every 10s',
    privacyNote: 'Privacy Protected: Only your own queue status is shown. No medical records or other patients are visible.',
    notFoundTitle: 'No Active Queue Entry Found',
    friendly: {
      REGISTERED: 'Your registration is successful.',
      WAITING: 'You are currently waiting.',
      APPROACHING: 'Please be ready. Your turn is approaching.',
      CALLED: 'You are now being called.',
      IN_CONSULTATION: 'You are currently in consultation with the doctor.',
      COMPLETED: 'Your consultation is completed.',
      CANCELLED: 'Your queue entry has been cancelled.',
    },
  },
  te: {
    title: 'నా క్యూ స్థితి (Track My Queue)',
    subtitle: 'ఖాతా అవసరం లేకుండా మీ OPD టోకెన్ స్థానం మరియు అంచనా వేచి ఉండే సమయాన్ని చూడండి.',
    waitingRoomLink: 'పబ్లిక్ వెయిటింగ్ రూమ్',
    patientIdLabel: 'రోగి ID (Patient ID) *',
    patientIdPlaceholder: 'ఉదా., PAT-1001',
    tokenLabel: 'టోకెన్ నంబర్ (ఐచ్ఛికం)',
    tokenPlaceholder: 'ఉదా., 1',
    trackButton: 'క్యూ ట్రాక్ చేయండి',
    trackingButton: 'తనిఖీ చేస్తోంది...',
    missingIdError: 'దయచేసి మీ రోగి ID నమోదు చేయండి (ఉదా., PAT-1001).',
    tokenNumber: 'మీ టోకెన్',
    queuePosition: 'క్యూ స్థానం',
    patientsAhead: 'ముందున్న రోగులు',
    estimatedWait: 'అంచనా వేచి ఉండే సమయం',
    visitStatus: 'సందర్శన స్థితి',
    currentlyServing: 'ప్రస్తుతం పిలుస్తున్న టోకెన్',
    assignedRoom: 'కేటాయించిన గది',
    lastUpdated: 'చివరిగా నవీకరించబడింది',
    autoRefresh: 'ప్రతి 10 సెకన్లకు ఆటో-రిఫ్రెష్ అవుతుంది',
    privacyNote: 'గోప్యత రక్షించబడింది: మీ క్యూ స్థితి మాత్రమే చూపబడుతుంది. వైద్య రికార్డులు కనిపించవు.',
    notFoundTitle: 'క్రియాశీల క్యూ నమోదు కనుగొనబడలేదు',
    friendly: {
      REGISTERED: 'మీ రిజిస్ట్రేషన్ విజయవంతమైంది.',
      WAITING: 'మీరు ప్రస్తుతం క్యూలో వేచి ఉన్నారు.',
      APPROACHING: 'దయచేసి సిద్ధంగా ఉండండి. మీ వంతు దగ్గరపడుతోంది.',
      CALLED: 'మిమ్మల్ని ఇప్పుడు పిలుస్తున్నారు. దయచేసి గదికి వెళ్లండి.',
      IN_CONSULTATION: 'మీరు ప్రస్తుతం డాక్టర్ సంప్రదింపులో ఉన్నారు.',
      COMPLETED: 'మీ సంప్రదింపు పూర్తయింది.',
      CANCELLED: 'మీ క్యూ నమోదు రద్దు చేయబడింది.',
    },
  },
};

export default function PatientDashboard() {
  const [lang, setLang] = useState('en');
  const [patientCode, setPatientCode] = useState('');
  const [tokenNumber, setTokenNumber] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [lookupResult, setLookupResult] = useState(null);
  const [lastUpdated, setLastUpdated] = useState(null);

  const t = TRANSLATIONS[lang];

  const fetchQueueStatus = useCallback(async (code, tok) => {
    if (!code || !code.trim()) return;
    setLoading(true);
    setError('');
    try {
      const data = await api.getPatientQueueStatus(
        code.trim().toUpperCase(),
        tok ? Number(tok) : null
      );
      setLookupResult(data);
      setLastUpdated(new Date().toLocaleTimeString());
    } catch (err) {
      setError(err.message || 'Unable to retrieve queue status.');
    } finally {
      setLoading(false);
    }
  }, []);

  const handleSubmit = (e) => {
    e.preventDefault();
    if (!patientCode.trim()) {
      setError(t.missingIdError);
      return;
    }
    fetchQueueStatus(patientCode, tokenNumber);
  };

  useEffect(() => {
    if (!lookupResult?.found || !patientCode.trim()) return;
    const status = lookupResult.status?.queue_status;
    if (status === 'COMPLETED' || status === 'CANCELLED') return;

    const timer = setInterval(() => {
      fetchQueueStatus(patientCode, tokenNumber);
    }, 10000);
    return () => clearInterval(timer);
  }, [lookupResult, patientCode, tokenNumber, fetchQueueStatus]);

  const statusObj = lookupResult?.status;

  const getStatusBadge = (qStatus) => {
    switch (qStatus) {
      case 'CALLED':
        return 'bg-emerald-100 text-emerald-800 border-emerald-300';
      case 'IN_CONSULTATION':
        return 'bg-blue-100 text-blue-800 border-blue-300';
      case 'COMPLETED':
        return 'bg-slate-100 text-slate-700 border-slate-300';
      case 'REGISTERED':
        return 'bg-indigo-100 text-indigo-800 border-indigo-300';
      default:
        return 'bg-amber-100 text-amber-800 border-amber-300';
    }
  };

  const friendlyMessage = statusObj
    ? (t.friendly[statusObj.friendly_status_key] || statusObj.message)
    : '';

  return (
    <div className="min-h-screen bg-slate-50 flex flex-col justify-between p-4 sm:p-8">
      <div className="max-w-2xl w-full mx-auto space-y-6">
        {/* Header */}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="w-11 h-11 rounded-2xl bg-blue-600 text-white flex items-center justify-center shadow-md shadow-blue-500/20">
              <Stethoscope className="w-6 h-6" />
            </div>
            <div>
              <h1 className="text-xl sm:text-2xl font-black text-slate-900 tracking-tight">
                {t.title}
              </h1>
              <p className="text-xs text-slate-500">{t.subtitle}</p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setLang((l) => (l === 'en' ? 'te' : 'en'))}
              className="px-3 py-1.5 rounded-xl bg-white border border-slate-200 text-xs font-bold text-slate-700 hover:bg-slate-100 flex items-center gap-1.5 cursor-pointer"
            >
              <Globe className="w-3.5 h-3.5 text-blue-600" />
              <span>{lang === 'en' ? 'తెలుగు' : 'English'}</span>
            </button>
            <Link
              to="/waiting-room"
              className="text-xs font-semibold text-blue-600 hover:text-blue-700 flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-blue-50 border border-blue-100"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              <span>{t.waitingRoomLink}</span>
            </Link>
          </div>
        </div>

        {/* Lookup Form */}
        <form
          onSubmit={handleSubmit}
          className="bg-white rounded-3xl p-6 border border-slate-200/80 shadow-xs space-y-4"
        >
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1.5">
                {t.patientIdLabel}
              </label>
              <input
                type="text"
                value={patientCode}
                onChange={(e) => setPatientCode(e.target.value)}
                placeholder={t.patientIdPlaceholder}
                className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 text-sm text-slate-900 focus:outline-hidden focus:border-blue-500"
              />
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1.5">
                {t.tokenLabel}
              </label>
              <input
                type="number"
                min="1"
                value={tokenNumber}
                onChange={(e) => setTokenNumber(e.target.value)}
                placeholder={t.tokenPlaceholder}
                className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 text-sm text-slate-900 focus:outline-hidden focus:border-blue-500"
              />
            </div>
          </div>

          {error && (
            <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-xs text-rose-700 flex items-center gap-2">
              <AlertCircle className="w-4 h-4 shrink-0" />
              <span>{error}</span>
            </div>
          )}

          <button
            type="submit"
            disabled={loading}
            className="w-full py-3 rounded-xl bg-blue-600 hover:bg-blue-700 disabled:bg-blue-400 text-white font-bold text-sm shadow-md shadow-blue-500/20 flex items-center justify-center gap-2 transition cursor-pointer"
          >
            <Search className="w-4 h-4" />
            <span>{loading ? t.trackingButton : t.trackButton}</span>
          </button>
        </form>

        {/* Status Result Card */}
        {lookupResult && (
          <div className="bg-white rounded-3xl p-6 sm:p-7 border border-slate-200/80 shadow-sm space-y-5">
            {!lookupResult.found ? (
              <div className="text-center py-6 space-y-2">
                <AlertCircle className="w-10 h-10 text-amber-500 mx-auto" />
                <h3 className="text-base font-bold text-slate-800">{t.notFoundTitle}</h3>
                <p className="text-xs text-slate-500 max-w-md mx-auto">
                  {lookupResult.message}
                </p>
              </div>
            ) : (
              <>
                <div className="flex flex-wrap items-start justify-between gap-4 border-b border-slate-100 pb-4">
                  <div>
                    <div className="text-xs font-semibold text-slate-400 uppercase tracking-wider">
                      {t.tokenNumber}: {statusObj.token_display} • {statusObj.patient_code}
                    </div>
                    <h2 className="text-2xl font-black text-blue-700 mt-1 flex items-center gap-2 font-mono">
                      <Ticket className="w-5 h-5 text-blue-600" />
                      <span>{statusObj.token_display}</span>
                    </h2>
                    <p className="text-xs text-slate-500 mt-0.5">{statusObj.department}</p>
                  </div>

                  <div className="text-right">
                    <div className="text-[10px] font-bold uppercase text-slate-400 mb-1">{t.visitStatus}</div>
                    <span
                      className={`px-3 py-1 rounded-full text-xs font-bold border ${getStatusBadge(
                        statusObj.queue_status
                      )}`}
                    >
                      {statusObj.visit_status}
                    </span>
                  </div>
                </div>

                {/* Metrics Grid (Position, Patients Ahead, ETA, Serving Token, Room) */}
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
                  <div className="p-4 rounded-2xl bg-slate-50 border border-slate-200/70">
                    <div className="text-[11px] font-semibold text-slate-500 uppercase">
                      {t.queuePosition}
                    </div>
                    <div className="text-2xl font-black text-slate-900 mt-1">
                      {statusObj.current_position > 0 ? `#${statusObj.current_position}` : '—'}
                    </div>
                  </div>

                  <div className="p-4 rounded-2xl bg-slate-50 border border-slate-200/70">
                    <div className="text-[11px] font-semibold text-slate-500 uppercase flex items-center gap-1">
                      <Users className="w-3.5 h-3.5 text-indigo-500" />
                      <span>{t.patientsAhead}</span>
                    </div>
                    <div className="text-2xl font-black text-slate-900 mt-1">
                      {statusObj.patients_ahead}
                    </div>
                  </div>

                  <div className="p-4 rounded-2xl bg-slate-50 border border-slate-200/70">
                    <div className="text-[11px] font-semibold text-slate-500 uppercase flex items-center gap-1">
                      <Clock className="w-3.5 h-3.5 text-blue-500" />
                      <span>{t.estimatedWait}</span>
                    </div>
                    <div className="text-2xl font-black text-blue-700 mt-1">
                      {statusObj.estimated_wait_minutes} mins
                    </div>
                  </div>

                  <div className="p-4 rounded-2xl bg-blue-50/60 border border-blue-200/60">
                    <div className="text-[11px] font-semibold text-blue-700 uppercase">
                      {t.currentlyServing}
                    </div>
                    <div className="text-base font-mono font-black text-blue-900 mt-1">
                      {statusObj.currently_serving_token || 'Standby'}
                    </div>
                  </div>

                  <div className="p-4 rounded-2xl bg-slate-50 border border-slate-200/70 col-span-1 sm:col-span-2">
                    <div className="text-[11px] font-semibold text-slate-500 uppercase flex items-center gap-1">
                      <MapPin className="w-3.5 h-3.5 text-emerald-500" />
                      <span>{t.assignedRoom}</span>
                    </div>
                    <div className="text-base font-bold text-slate-900 mt-1">
                      {statusObj.assigned_room || 'Pending Room Call'}
                    </div>
                  </div>
                </div>

                {/* Friendly Guidance Message + Auto-Refresh */}
                <div className="p-4 rounded-2xl bg-blue-50/70 border border-blue-200/70 flex items-start gap-3">
                  <CheckCircle2 className="w-5 h-5 text-blue-600 shrink-0 mt-0.5" />
                  <div className="text-xs text-slate-700 leading-relaxed">
                    <p className="font-bold text-slate-900 text-sm">{friendlyMessage}</p>
                    {lastUpdated && (
                      <p className="text-[11px] text-slate-500 mt-1 flex items-center gap-1">
                        <RefreshCw className="w-3 h-3" />
                        <span>
                          {t.autoRefresh} • {t.lastUpdated}: {lastUpdated}
                        </span>
                      </p>
                    )}
                  </div>
                </div>
              </>
            )}
          </div>
        )}
      </div>

      {/* Privacy Notice Footer */}
      <footer className="max-w-2xl w-full mx-auto mt-8 pt-4 border-t border-slate-200 text-center text-[11px] text-slate-500 flex items-center justify-center gap-1.5">
        <ShieldCheck className="w-4 h-4 text-emerald-600 shrink-0" />
        <span>{t.privacyNote}</span>
      </footer>
    </div>
  );
}
