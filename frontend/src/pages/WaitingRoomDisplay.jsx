import React, { useState, useEffect, useRef, useCallback } from 'react';
import { Link } from 'react-router-dom';
import api from '../services/api';

export default function WaitingRoomDisplay() {
  const [boardData, setBoardData] = useState({
    current_announcement: null,
    currently_serving_token: null,
    active_called_tokens: [],
    waiting_tokens: [],
    recent_call_history: [],
    severity_counts: { LOW: 0, MEDIUM: 0, HIGH: 0, CRITICAL: 0 },
    has_emergency_active: false,
    total_waiting: 0,
    average_wait_minutes: 0,
    server_time: new Date().toISOString(),
  });
  const [isAudioEnabled, setIsAudioEnabled] = useState(true);
  const [currentLanguage, setCurrentLanguage] = useState('both'); // 'en', 'te', 'both'
  const [currentTime, setCurrentTime] = useState(new Date().toLocaleTimeString());
  const [availableVoices, setAvailableVoices] = useState([]);
  const [isTeluguVoiceAvailable, setIsTeluguVoiceAvailable] = useState(false);

  const lastAnnouncedIdRef = useRef(null);
  const initialLoadRef = useRef(true);
  const isAudioEnabledRef = useRef(isAudioEnabled);
  const currentLanguageRef = useRef(currentLanguage);

  useEffect(() => {
    isAudioEnabledRef.current = isAudioEnabled;
  }, [isAudioEnabled]);

  useEffect(() => {
    currentLanguageRef.current = currentLanguage;
  }, [currentLanguage]);

  useEffect(() => {
    const timer = setInterval(() => {
      setCurrentTime(new Date().toLocaleTimeString());
    }, 1000);
    return () => clearInterval(timer);
  }, []);

  useEffect(() => {
    const updateVoices = () => {
      if (!('speechSynthesis' in window)) return;
      const voices = window.speechSynthesis.getVoices() || [];
      setAvailableVoices(voices);
      const hasTelugu = voices.some(
        (v) => (v.lang && v.lang.toLowerCase().includes('te')) || (v.name && v.name.toLowerCase().includes('telugu'))
      );
      setIsTeluguVoiceAvailable(hasTelugu);
    };

    updateVoices();
    if ('speechSynthesis' in window) {
      window.speechSynthesis.onvoiceschanged = updateVoices;
    }
    return () => {
      if ('speechSynthesis' in window) {
        window.speechSynthesis.onvoiceschanged = null;
      }
    };
  }, []);

  const speakAnnouncement = useCallback((announcement) => {
    if (!('speechSynthesis' in window) || !announcement) return;
    window.speechSynthesis.cancel();

    const voices = window.speechSynthesis.getVoices() || availableVoices;
    const enVoice =
      voices.find((v) => v.lang && (v.lang.startsWith('en-IN') || v.lang.startsWith('en_IN'))) ||
      voices.find((v) => v.lang && v.lang.startsWith('en-US')) ||
      voices.find((v) => v.lang && v.lang.startsWith('en'));

    const teVoice = voices.find(
      (v) => (v.lang && v.lang.toLowerCase().includes('te')) || (v.name && v.name.toLowerCase().includes('telugu'))
    );

    const langChoice = currentLanguageRef.current;
    // Privacy-safe speech: token number and room only
    const englishText = announcement.speech_text_en || `${announcement.token_display}, please proceed to ${announcement.room_number}.`;
    const teluguText = announcement.speech_text_te || `టోకెన్ ${announcement.token_number}, దయచేసి ${announcement.room_number} కి వెళ్లండి.`;

    if (langChoice === 'en') {
      const utterEn = new SpeechSynthesisUtterance(englishText);
      if (enVoice) utterEn.voice = enVoice;
      utterEn.lang = enVoice?.lang || 'en-US';
      utterEn.rate = 0.88;
      window.speechSynthesis.speak(utterEn);
      return;
    }

    if (langChoice === 'te') {
      const utter = new SpeechSynthesisUtterance(teVoice ? teluguText : englishText);
      if (teVoice) {
        utter.voice = teVoice;
        utter.lang = 'te-IN';
      } else if (enVoice) {
        utter.voice = enVoice;
        utter.lang = enVoice.lang || 'en-US';
      }
      utter.rate = 0.86;
      window.speechSynthesis.speak(utter);
      return;
    }

    const utterEn = new SpeechSynthesisUtterance(englishText);
    if (enVoice) utterEn.voice = enVoice;
    utterEn.lang = enVoice?.lang || 'en-US';
    utterEn.rate = 0.88;
    if (teVoice) {
      utterEn.onend = () => {
        const utterTe = new SpeechSynthesisUtterance(teluguText);
        utterTe.voice = teVoice;
        utterTe.lang = 'te-IN';
        utterTe.rate = 0.86;
        window.speechSynthesis.speak(utterTe);
      };
    }
    window.speechSynthesis.speak(utterEn);
  }, [availableVoices]);

  const handleManualPlay = useCallback(() => {
    if (boardData.current_announcement) {
      speakAnnouncement(boardData.current_announcement);
    }
  }, [boardData.current_announcement, speakAnnouncement]);

  const fetchBoard = useCallback(async () => {
    try {
      const data = await api.getPublicWaitingRoomBoard();
      const currentAnn = data?.current_announcement || null;
      setBoardData({
        current_announcement: currentAnn,
        currently_serving_token: data?.currently_serving_token || currentAnn?.token_display || null,
        active_called_tokens: data?.active_called_tokens || [],
        waiting_tokens: data?.waiting_tokens || [],
        recent_call_history: data?.recent_call_history || [],
        severity_counts: data?.severity_counts || { LOW: 0, MEDIUM: 0, HIGH: 0, CRITICAL: 0 },
        has_emergency_active: Boolean(data?.has_emergency_active),
        total_waiting: data?.total_waiting ?? 0,
        average_wait_minutes: data?.average_wait_minutes ?? 0,
        server_time: data?.server_time || new Date().toISOString(),
      });

      if (currentAnn && currentAnn.event_id) {
        if (initialLoadRef.current) {
          lastAnnouncedIdRef.current = currentAnn.event_id;
          initialLoadRef.current = false;
        } else if (currentAnn.event_id !== lastAnnouncedIdRef.current) {
          lastAnnouncedIdRef.current = currentAnn.event_id;
          if (isAudioEnabledRef.current) {
            speakAnnouncement(currentAnn);
          }
        }
      }
    } catch (err) {
      console.warn('Waiting room board fetch notice:', err.message);
    }
  }, [speakAnnouncement]);

  useEffect(() => {
    fetchBoard();
    const interval = setInterval(fetchBoard, 3500);
    const handleEvent = () => fetchBoard();
    window.addEventListener('medqueue_announcement', handleEvent);
    window.addEventListener('storage', handleEvent);
    return () => {
      clearInterval(interval);
      window.removeEventListener('medqueue_announcement', handleEvent);
      window.removeEventListener('storage', handleEvent);
    };
  }, [fetchBoard]);

  const handleToggleAudio = () => {
    const nextState = !isAudioEnabled;
    setIsAudioEnabled(nextState);
    if (!nextState && 'speechSynthesis' in window) {
      window.speechSynthesis.cancel();
    }
  };

  const curr = boardData.current_announcement;
  const sev = boardData.severity_counts || { LOW: 0, MEDIUM: 0, HIGH: 0, CRITICAL: 0 };

  return (
    <div className="min-h-screen bg-slate-950 text-white font-sans p-4 sm:p-6 flex flex-col justify-between">
      {/* Top Header Bar */}
      <header className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-800 pb-4 mb-5">
        <div className="flex items-center gap-4">
          <div className="h-12 w-12 rounded-xl bg-gradient-to-tr from-cyan-500 to-blue-600 flex items-center justify-center shadow-lg shadow-cyan-500/20 text-2xl font-black">
            🏥
          </div>
          <div>
            <h1 className="text-xl sm:text-2xl font-bold tracking-tight text-white flex flex-wrap items-center gap-2">
              <span>MedQueue AI — Public Waiting Room</span>
              <span className="text-[11px] px-2.5 py-0.5 rounded-full bg-emerald-500/10 text-emerald-400 border border-emerald-500/30 uppercase font-semibold">
                Token-Only Privacy Display
              </span>
            </h1>
            <p className="text-xs text-slate-400">
              {currentLanguage === 'te'
                ? 'అవుట్‌పేషెంట్ టోకెన్ ప్రదర్శన • వ్యక్తిగత వివరాలు గోప్యంగా ఉంచబడతాయి'
                : 'Outpatient Token Display & Bilingual Audio System • Token Numbers Only'}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <Link
            to="/track-queue"
            className="px-3 py-2 rounded-lg bg-blue-600 hover:bg-blue-700 text-xs font-bold text-white transition"
          >
            📱 Track My Queue
          </Link>
          <div className="bg-slate-900 border border-slate-800 px-3.5 py-1.5 rounded-lg text-right">
            <div className="text-lg font-mono font-bold text-cyan-400">{currentTime}</div>
            <div className="text-[10px] text-slate-500 uppercase tracking-wider">Hospital Time</div>
          </div>

          <div className="flex items-center gap-2 bg-slate-900 border border-slate-800 p-1.5 rounded-lg">
            <button
              onClick={handleToggleAudio}
              className={`px-3 py-1.5 rounded-md text-xs font-medium transition-all cursor-pointer ${
                isAudioEnabled
                  ? 'bg-cyan-500 text-slate-950 font-bold shadow-md shadow-cyan-500/30'
                  : 'bg-slate-800 text-slate-400 hover:text-white'
              }`}
            >
              {isAudioEnabled ? '🔊 Audio ON' : '🔇 Muted'}
            </button>

            <select
              value={currentLanguage}
              onChange={(e) => setCurrentLanguage(e.target.value)}
              className="bg-slate-800 text-xs text-slate-200 px-2 py-1.5 rounded border border-slate-700 focus:outline-none cursor-pointer"
            >
              <option value="both">EN + Telugu (ద్విభాష)</option>
              <option value="en">English Only</option>
              <option value="te">Telugu Only (తెలుగు)</option>
            </select>

            <button
              onClick={handleManualPlay}
              className="bg-slate-800 hover:bg-slate-700 text-xs px-2.5 py-1.5 rounded text-slate-300 hover:text-white transition-colors cursor-pointer"
            >
              ▶ Replay
            </button>
          </div>
        </div>
      </header>

      {/* Emergency Announcement Banner (No Patient PII) */}
      {boardData.has_emergency_active && (
        <div className="mb-5 rounded-2xl bg-rose-950/90 border-2 border-rose-500 px-5 py-3.5 flex flex-wrap items-center justify-between gap-3 animate-pulse">
          <div className="flex items-center gap-3">
            <span className="text-2xl">🚨</span>
            <div>
              <p className="text-sm font-black uppercase tracking-wider text-rose-200">
                {currentLanguage === 'te'
                  ? 'అత్యవసర ప్రాధాన్యత ప్రకటన (EMERGENCY PRIORITY ACTIVE)'
                  : 'EMERGENCY PRIORITY PROTOCOL ACTIVE'}
              </p>
              <p className="text-xs text-rose-100">
                {currentLanguage === 'te'
                  ? 'అత్యవసర కేసులకు తక్షణ ప్రాధాన్యత ఇవ్వబడుతోంది. దయచేసి సహకరించండి.'
                  : 'Emergency cases are being prioritized immediately. Routine queue times may adjust slightly.'}
              </p>
            </div>
          </div>
          <span className="px-3 py-1 rounded-full bg-rose-600 text-white text-xs font-black">
            CRITICAL: {sev.CRITICAL}
          </span>
        </div>
      )}

      {/* 4-Tier Severity Queue Counts Row */}
      <section className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4 mb-5">
        <div className="bg-rose-950/50 border border-rose-500/40 rounded-2xl p-4 flex items-center justify-between">
          <div>
            <div className="text-[11px] font-bold uppercase tracking-wider text-rose-300">
              {currentLanguage === 'te' ? 'క్రిటికల్ (CRITICAL)' : 'CRITICAL'}
            </div>
            <div className="text-3xl font-black text-white mt-0.5">{sev.CRITICAL}</div>
          </div>
          <span className="px-2.5 py-1 rounded-full bg-rose-500/20 text-rose-300 text-xs font-bold">Tier 1</span>
        </div>

        <div className="bg-orange-950/40 border border-orange-500/40 rounded-2xl p-4 flex items-center justify-between">
          <div>
            <div className="text-[11px] font-bold uppercase tracking-wider text-orange-300">
              {currentLanguage === 'te' ? 'అధిక ప్రాధాన్యత (HIGH)' : 'HIGH'}
            </div>
            <div className="text-3xl font-black text-white mt-0.5">{sev.HIGH}</div>
          </div>
          <span className="px-2.5 py-1 rounded-full bg-orange-500/20 text-orange-300 text-xs font-bold">Tier 2</span>
        </div>

        <div className="bg-amber-950/40 border border-amber-500/40 rounded-2xl p-4 flex items-center justify-between">
          <div>
            <div className="text-[11px] font-bold uppercase tracking-wider text-amber-300">
              {currentLanguage === 'te' ? 'మధ్యస్థం (MEDIUM)' : 'MEDIUM'}
            </div>
            <div className="text-3xl font-black text-white mt-0.5">{sev.MEDIUM}</div>
          </div>
          <span className="px-2.5 py-1 rounded-full bg-amber-500/20 text-amber-300 text-xs font-bold">Tier 3</span>
        </div>

        <div className="bg-emerald-950/40 border border-emerald-500/40 rounded-2xl p-4 flex items-center justify-between">
          <div>
            <div className="text-[11px] font-bold uppercase tracking-wider text-emerald-300">
              {currentLanguage === 'te' ? 'సాధారణ (LOW)' : 'LOW'}
            </div>
            <div className="text-3xl font-black text-white mt-0.5">{sev.LOW}</div>
          </div>
          <span className="px-2.5 py-1 rounded-full bg-emerald-500/20 text-emerald-300 text-xs font-bold">Tier 4</span>
        </div>
      </section>

      {/* Main Content Grid */}
      <main className="grid grid-cols-1 lg:grid-cols-3 gap-6 flex-1">
        {/* Left 2 Columns: Currently Serving Token Hero */}
        <div className="lg:col-span-2 flex flex-col justify-center items-center bg-gradient-to-b from-slate-900 via-slate-900/80 to-slate-950 border-2 border-cyan-500/40 rounded-3xl p-8 relative overflow-hidden shadow-2xl">
          <div className="absolute top-4 left-6 flex items-center gap-2">
            <span className="relative flex h-3.5 w-3.5">
              <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-75"></span>
              <span className="relative inline-flex rounded-full h-3.5 w-3.5 bg-emerald-500"></span>
            </span>
            <span className="text-xs uppercase tracking-widest font-bold text-emerald-400">
              {currentLanguage === 'te' ? 'ప్రస్తుతం పిలుస్తున్న టోకెన్' : 'CURRENTLY SERVING / NOW CALLING'}
            </span>
          </div>

          {curr || boardData.currently_serving_token ? (
            <div className="w-full text-center mt-6">
              <div className="inline-block bg-cyan-500/10 border border-cyan-500/30 rounded-2xl px-6 py-1.5 mb-3">
                <span className="text-cyan-400 text-xs font-bold uppercase tracking-wider">
                  {currentLanguage === 'te' ? 'రోగి టోకెన్ నంబర్' : 'Serving Token Number'}
                </span>
              </div>

              <div className="text-6xl md:text-8xl font-black text-transparent bg-clip-text bg-gradient-to-r from-cyan-300 via-blue-400 to-indigo-400 tracking-tight font-mono py-2">
                {curr?.token_display || boardData.currently_serving_token}
              </div>

              <div className="inline-flex items-center gap-2 px-4 py-1.5 rounded-full bg-emerald-500/20 border border-emerald-500/40 text-emerald-300 text-xs font-bold my-4">
                <span className="h-2 w-2 rounded-full bg-emerald-400"></span>
                <span>
                  {currentLanguage === 'te'
                    ? 'దయచేసి సంప్రదింపు గదికి వెళ్లండి'
                    : 'Please Proceed to Consultation Room'}
                </span>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4 max-w-xl mx-auto mt-2">
                <div className="bg-slate-800/80 border border-slate-700/80 rounded-2xl p-4">
                  <div className="text-xs text-slate-400 uppercase tracking-wider mb-1">
                    {currentLanguage === 'te' ? 'గది నంబర్ (Room)' : 'Consultation Room'}
                  </div>
                  <div className="text-2xl md:text-3xl font-extrabold text-amber-300">
                    {curr?.room_number || 'OPD Room 1'}
                  </div>
                </div>

                <div className="bg-slate-800/80 border border-slate-700/80 rounded-2xl p-4">
                  <div className="text-xs text-slate-400 uppercase tracking-wider mb-1">
                    {currentLanguage === 'te' ? 'విభాగం (Department)' : 'Department'}
                  </div>
                  <div className="text-lg md:text-xl font-bold text-slate-100 truncate">
                    {curr?.department || 'General Medicine'}
                  </div>
                </div>
              </div>

              {curr && (
                <div className="mt-6 bg-slate-950/80 border border-slate-800 rounded-2xl p-4 max-w-2xl mx-auto text-left">
                  <div className="text-xs text-slate-400 uppercase tracking-wider font-semibold mb-1 flex items-center justify-between">
                    <span>Bilingual Audio Subtitles (ద్విభాష సబ్-టైటిల్స్)</span>
                    {currentLanguage !== 'en' && !isTeluguVoiceAvailable && (
                      <span className="text-[10px] text-amber-300 bg-amber-500/10 px-2 py-0.5 rounded border border-amber-500/20">
                        Visual Telugu Active
                      </span>
                    )}
                  </div>
                  {currentLanguage !== 'te' && (
                    <p className="text-sm text-cyan-200 font-medium">&ldquo;{curr.speech_text_en}&rdquo;</p>
                  )}
                  {currentLanguage !== 'en' && (
                    <p className="text-sm text-amber-200/90 font-medium mt-1 font-serif">&ldquo;{curr.speech_text_te}&rdquo;</p>
                  )}
                </div>
              )}
            </div>
          ) : (
            <div className="text-center py-16">
              <div className="text-5xl mb-4">⏳</div>
              <h3 className="text-xl font-semibold text-slate-300">
                {currentLanguage === 'te' ? 'తదుపరి టోకెన్ త్వరలో పిలవబడుతుంది' : 'Consultation Rooms Standing By'}
              </h3>
              <p className="text-sm text-slate-500 mt-2 max-w-md mx-auto">
                {currentLanguage === 'te'
                  ? 'దయచేసి మీ OPD టోకెన్ సిద్ధంగా ఉంచుకోండి.'
                  : 'Next token will be called shortly. Please keep your OPD token ready.'}
              </p>
            </div>
          )}
        </div>

        {/* Right Column: Waiting Queue & Active Rooms (Token Numbers Only) */}
        <div className="flex flex-col gap-5">
          <div className="bg-slate-900 border border-slate-800 rounded-2xl p-5 flex items-center justify-between">
            <div>
              <div className="text-xs text-slate-400 uppercase font-semibold tracking-wider">
                {currentLanguage === 'te' ? 'వేచి ఉన్న టోకెన్లు' : 'Waiting In OPD Queue'}
              </div>
              <div className="text-4xl font-extrabold text-white mt-1">
                {boardData.total_waiting}{' '}
                <span className="text-sm font-normal text-slate-400">
                  tokens • Avg ~{boardData.average_wait_minutes || 0}m
                </span>
              </div>
            </div>
            <div className="h-14 w-14 rounded-2xl bg-blue-500/10 border border-blue-500/20 flex items-center justify-center text-2xl text-blue-400">
              👥
            </div>
          </div>

          <div className="bg-slate-900 border border-slate-800 rounded-2xl p-5 flex-1 flex flex-col">
            <h3 className="text-sm font-bold uppercase tracking-wider text-slate-300 mb-3 flex items-center justify-between">
              <span>{currentLanguage === 'te' ? 'వేచి ఉన్న క్యూ (Waiting Queue)' : 'Waiting Queue'}</span>
              <span className="text-[10px] px-2 py-0.5 rounded bg-emerald-500/10 text-emerald-400 border border-emerald-500/20">
                Token Only
              </span>
            </h3>
            {boardData.waiting_tokens.length > 0 ? (
              <div className="space-y-2.5 overflow-y-auto flex-1 max-h-80 pr-1">
                {boardData.waiting_tokens.slice(0, 10).map((wt) => (
                  <div
                    key={`${wt.token_number}-${wt.queue_position}`}
                    className="px-3.5 py-2.5 rounded-xl bg-slate-950 border border-slate-800 flex items-center justify-between text-xs"
                  >
                    <div className="flex items-center gap-2.5">
                      <span className="font-mono font-bold text-slate-400">#{wt.queue_position}</span>
                      <span className="font-mono font-black text-cyan-400 text-sm">{wt.token_display}</span>
                      <span className="text-[10px] px-2 py-0.5 rounded bg-amber-500/10 text-amber-300 border border-amber-500/20 font-bold">
                        {wt.queue_status || 'WAITING'}
                      </span>
                    </div>
                    <div className="text-right">
                      <span className="text-amber-300 font-semibold">~{wt.estimated_wait_minutes}m</span>
                      <div className="text-[10px] text-slate-500">{wt.department}</div>
                    </div>
                  </div>
                ))}
              </div>
            ) : (
              <div className="text-xs text-slate-500 text-center py-8">
                {currentLanguage === 'te' ? 'ప్రస్తుతం వేచి ఉన్న టోకెన్లు లేవు.' : 'No tokens currently waiting in queue.'}
              </div>
            )}
          </div>
        </div>
      </main>

      {/* Bottom Footer: Recent Called Tokens (Token + Room Only) */}
      <footer className="mt-5 bg-slate-900 border border-slate-800 rounded-2xl p-3.5 flex items-center gap-4 overflow-hidden">
        <div className="shrink-0 bg-slate-800 px-3 py-1.5 rounded-lg text-xs font-bold uppercase tracking-wider text-slate-300">
          📢 {currentLanguage === 'te' ? 'ఇటీవలి కాల్స్:' : 'Recent Calls:'}
        </div>
        <div className="flex items-center gap-3 overflow-x-auto py-0.5 flex-1">
          {boardData.recent_call_history.length > 0 ? (
            boardData.recent_call_history.map((hist, idx) => (
              <div
                key={hist.event_id || idx}
                className="shrink-0 flex items-center gap-2 px-3 py-1 rounded-lg bg-slate-950 border border-slate-800 text-xs"
              >
                <span className="font-mono font-bold text-cyan-400">{hist.token_display || `Token T-${hist.token_number}`}</span>
                <span className="text-slate-500">→</span>
                <span className="text-slate-300 font-medium">{hist.room_number}</span>
                <span className="text-[10px] px-1.5 py-0.5 rounded bg-emerald-500/10 text-emerald-400 font-bold uppercase">
                  CALLED
                </span>
              </div>
            ))
          ) : (
            <span className="text-xs text-slate-500">Awaiting initial token calls...</span>
          )}
        </div>
      </footer>
    </div>
  );
}
