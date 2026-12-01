import React, { useState, useEffect } from 'react';
import api from '../services/api';
import { BarChart3, Cpu, Activity, Clock, Users, ShieldCheck, RefreshCw } from 'lucide-react';

export default function ReportsAnalytics() {
  const [dailyStats, setDailyStats] = useState(null);
  const [queueSummary, setQueueSummary] = useState(null);
  const [modelEval, setModelEval] = useState(null);
  const [simResults, setSimResults] = useState(null);
  const [loading, setLoading] = useState(true);

  const loadAnalytics = async () => {
    setLoading(true);
    try {
      const [stats, qSum, mEval, sim] = await Promise.all([
        api.getDailyStats().catch(() => null),
        api.getQueueSummary().catch(() => null),
        api.getModelEvaluation().catch(() => null),
        api.getSimulationResults().catch(() => null),
      ]);
      setDailyStats(stats);
      setQueueSummary(qSum);
      setModelEval(mEval);
      setSimResults(sim);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadAnalytics();
  }, []);

  return (
    <div className="space-y-6">
      <div className="bg-white rounded-3xl p-6 border border-slate-200/80 shadow-xs flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <div className="w-12 h-12 rounded-2xl bg-indigo-600 text-white flex items-center justify-center shadow-md shadow-indigo-500/20">
            <BarChart3 className="w-6 h-6" />
          </div>
          <div>
            <h2 className="text-xl sm:text-2xl font-black text-slate-900 tracking-tight">
              Reports &amp; Analytics
            </h2>
            <p className="text-xs text-slate-500">
              Live MongoDB operational KPIs, ML triage evaluation metrics, and queue policy simulation benchmarks.
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={loadAnalytics}
          disabled={loading}
          className="px-4 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-xs font-bold text-slate-700 flex items-center gap-2 cursor-pointer"
        >
          <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
          <span>Refresh Data</span>
        </button>
      </div>

      {/* Live Queue & Daily Stats */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white rounded-2xl p-5 border border-slate-200/80 shadow-xs">
          <div className="text-xs text-slate-500 font-semibold flex items-center gap-1.5">
            <Users className="w-4 h-4 text-blue-600" />
            <span>Total Patients Today</span>
          </div>
          <div className="text-3xl font-black text-slate-900 mt-2">
            {dailyStats?.total_patients_today ?? 0}
          </div>
        </div>

        <div className="bg-white rounded-2xl p-5 border border-slate-200/80 shadow-xs">
          <div className="text-xs text-slate-500 font-semibold flex items-center gap-1.5">
            <Clock className="w-4 h-4 text-amber-600" />
            <span>Waiting Now</span>
          </div>
          <div className="text-3xl font-black text-amber-600 mt-2">
            {queueSummary?.total_waiting ?? dailyStats?.waiting_count ?? 0}
          </div>
        </div>

        <div className="bg-white rounded-2xl p-5 border border-slate-200/80 shadow-xs">
          <div className="text-xs text-slate-500 font-semibold flex items-center gap-1.5">
            <Activity className="w-4 h-4 text-emerald-600" />
            <span>Completed Today</span>
          </div>
          <div className="text-3xl font-black text-emerald-600 mt-2">
            {queueSummary?.total_completed_today ?? dailyStats?.consulted_today_count ?? 0}
          </div>
        </div>

        <div className="bg-white rounded-2xl p-5 border border-slate-200/80 shadow-xs">
          <div className="text-xs text-slate-500 font-semibold flex items-center gap-1.5">
            <ShieldCheck className="w-4 h-4 text-indigo-600" />
            <span>Active Queue Policy</span>
          </div>
          <div className="text-sm font-mono font-bold text-indigo-700 mt-3">
            {queueSummary?.active_policy ?? 'DYNAMIC_HYBRID'}
          </div>
        </div>
      </div>

      {/* ML Triage Models Comparison */}
      <div className="bg-white rounded-3xl p-6 border border-slate-200/80 shadow-xs space-y-4">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Cpu className="w-5 h-5 text-blue-600" />
            <h3 className="text-base font-bold text-slate-900">ML Triage Model Evaluation</h3>
          </div>
          {modelEval?.champion_model && (
            <span className="px-3 py-1 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200 text-xs font-bold">
              Champion: {modelEval.champion_model}
            </span>
          )}
        </div>

        {modelEval?.models?.length > 0 ? (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-slate-200 text-slate-500 uppercase text-[11px]">
                  <th className="py-2.5 pr-4">Model</th>
                  <th className="py-2.5 pr-4">Feature Set</th>
                  <th className="py-2.5 pr-4">Macro F1</th>
                  <th className="py-2.5 pr-4">Balanced Acc</th>
                  <th className="py-2.5">Accuracy</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {modelEval.models.map((m) => (
                  <tr key={m.model_name} className="hover:bg-slate-50">
                    <td className="py-2.5 pr-4 font-mono font-bold text-slate-800">{m.model_name}</td>
                    <td className="py-2.5 pr-4 text-slate-600">{m.feature_set}</td>
                    <td className="py-2.5 pr-4 font-bold text-blue-700">{m.macro_f1}</td>
                    <td className="py-2.5 pr-4 font-semibold text-slate-700">{m.balanced_accuracy}</td>
                    <td className="py-2.5 text-slate-600">{m.accuracy}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <p className="text-xs text-slate-400">ML evaluation report unavailable (backend offline or not yet generated).</p>
        )}
      </div>

      {/* Queue Simulation Summary */}
      {simResults && (
        <div className="bg-white rounded-3xl p-6 border border-slate-200/80 shadow-xs space-y-2">
          <h3 className="text-base font-bold text-slate-900">Monte Carlo Queue Simulation</h3>
          <p className="text-xs text-slate-500">
            Simulation dataset calibrated from empirical arrival and consultation distributions.
          </p>
          <pre className="p-4 rounded-2xl bg-slate-50 border border-slate-200 text-[11px] font-mono text-slate-700 overflow-x-auto max-h-64">
            {JSON.stringify(simResults.summary || simResults.policies || simResults, null, 2)}
          </pre>
        </div>
      )}
    </div>
  );
}
