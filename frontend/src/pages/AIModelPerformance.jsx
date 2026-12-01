import React, { useState, useEffect } from 'react';
import api from '../services/api';
import { Cpu, ShieldAlert, CheckCircle2, RefreshCw } from 'lucide-react';

export default function AIModelPerformance() {
  const [evalData, setEvalData] = useState(null);
  const [modelStatus, setModelStatus] = useState(null);
  const [loading, setLoading] = useState(true);
  const [selectedCmModel, setSelectedCmModel] = useState(null);

  const loadData = async () => {
    setLoading(true);
    try {
      const [ev, st] = await Promise.all([
        api.getModelEvaluation().catch(() => null),
        api.getModelsStatus().catch(() => null),
      ]);
      setEvalData(ev);
      setModelStatus(st);
      if (ev?.models?.length > 0) {
        const champ = ev.models.find((m) => m.model_name === ev.champion_model) || ev.models[0];
        setSelectedCmModel(champ);
      }
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadData();
  }, []);

  return (
    <div className="space-y-6">
      <div className="bg-white rounded-3xl p-6 border border-slate-200/80 shadow-xs flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <div className="w-12 h-12 rounded-2xl bg-indigo-600 text-white flex items-center justify-center shadow-md shadow-indigo-500/20">
            <Cpu className="w-6 h-6" />
          </div>
          <div>
            <h2 className="text-xl sm:text-2xl font-black text-slate-900 tracking-tight">
              AI Model Performance Dashboard
            </h2>
            <p className="text-xs text-slate-500">
              Comparative evaluation of AdaBoost, XGBoost, Random Forest, and Gradient Boosting on real triage dataset ({evalData?.train_samples || 0} train / {evalData?.val_samples || 0} val).
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={loadData}
          disabled={loading}
          className="px-4 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-xs font-bold text-slate-700 flex items-center gap-2 cursor-pointer"
        >
          <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
          <span>Refresh Metrics</span>
        </button>
      </div>

      {/* Selected Production Model Banner */}
      {evalData?.champion_model && (
        <div className="p-5 rounded-3xl bg-emerald-50 border border-emerald-200 flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <CheckCircle2 className="w-7 h-7 text-emerald-600 shrink-0" />
            <div>
              <p className="text-xs font-bold uppercase tracking-wider text-emerald-700">
                Selected Production Champion Model
              </p>
              <h3 className="text-lg font-black text-slate-900 font-mono">{evalData.champion_model}</h3>
              <p className="text-xs text-slate-600">
                Selected via clinical safety priority (Critical-Class Recall + Macro F1), not accuracy alone.
              </p>
            </div>
          </div>
          <span className="px-3 py-1 rounded-full bg-white border border-emerald-300 text-xs font-bold text-emerald-800">
            Status: {modelStatus?.is_trained ? 'Loaded & Active' : 'Unavailable'}
          </span>
        </div>
      )}

      {/* Model Comparison Table */}
      <div className="bg-white rounded-3xl p-6 border border-slate-200/80 shadow-xs space-y-4">
        <h3 className="text-base font-bold text-slate-900">Algorithm Comparison</h3>
        {evalData?.models?.length > 0 ? (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-slate-200 text-slate-500 uppercase text-[11px]">
                  <th className="py-2.5 pr-4">Model</th>
                  <th className="py-2.5 pr-4">Accuracy</th>
                  <th className="py-2.5 pr-4">Precision</th>
                  <th className="py-2.5 pr-4">Recall</th>
                  <th className="py-2.5 pr-4">Macro F1</th>
                  <th className="py-2.5 pr-4">ROC-AUC</th>
                  <th className="py-2.5 pr-4">Critical Recall</th>
                  <th className="py-2.5">Emerg FNR</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {evalData.models.map((m) => {
                  const isChamp = m.model_name === evalData.champion_model;
                  return (
                    <tr
                      key={m.model_name}
                      onClick={() => setSelectedCmModel(m)}
                      className={`cursor-pointer transition ${
                        selectedCmModel?.model_name === m.model_name ? 'bg-blue-50/70' : 'hover:bg-slate-50'
                      }`}
                    >
                      <td className="py-3 pr-4 font-bold text-slate-900">
                        <div>{m.model_family}</div>
                        <div className="text-[10px] font-mono text-slate-400">
                          {m.model_name} {isChamp && '★ CHAMPION'}
                        </div>
                      </td>
                      <td className="py-3 pr-4 font-mono">{(m.accuracy * 100).toFixed(2)}%</td>
                      <td className="py-3 pr-4 font-mono">{(m.precision * 100).toFixed(2)}%</td>
                      <td className="py-3 pr-4 font-mono">{(m.recall * 100).toFixed(2)}%</td>
                      <td className="py-3 pr-4 font-mono font-bold text-blue-700">{(m.macro_f1 * 100).toFixed(2)}%</td>
                      <td className="py-3 pr-4 font-mono">{m.roc_auc ? m.roc_auc.toFixed(4) : 'N/A'}</td>
                      <td className="py-3 pr-4 font-mono font-bold text-emerald-700">{(m.critical_recall * 100).toFixed(2)}%</td>
                      <td className="py-3 font-mono text-rose-700">{(m.emergency_fnr * 100).toFixed(2)}%</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        ) : (
          <p className="text-xs text-slate-400">No evaluation report available.</p>
        )}
      </div>

      {/* Confusion Matrix */}
      {selectedCmModel?.confusion_matrix && (
        <div className="bg-white rounded-3xl p-6 border border-slate-200/80 shadow-xs space-y-3">
          <h3 className="text-base font-bold text-slate-900">
            Confusion Matrix — <span className="font-mono text-blue-700">{selectedCmModel.model_name}</span>
          </h3>
          <div className="overflow-x-auto">
            <table className="text-xs border-collapse">
              <thead>
                <tr>
                  <th className="p-2 border border-slate-200 bg-slate-50">True \ Pred</th>
                  {[1, 2, 3, 4, 5].map((c) => (
                    <th key={c} className="p-2 border border-slate-200 bg-slate-50 font-mono">Acuity {c}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {selectedCmModel.confusion_matrix.map((row, rIdx) => (
                  <tr key={rIdx}>
                    <td className="p-2 border border-slate-200 bg-slate-50 font-mono font-bold">Acuity {rIdx + 1}</td>
                    {row.map((val, cIdx) => (
                      <td
                        key={cIdx}
                        className={`p-2 border border-slate-200 text-center font-mono ${
                          rIdx === cIdx ? 'bg-blue-50 font-bold text-blue-800' : 'text-slate-600'
                        }`}
                      >
                        {val}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      <div className="p-4 rounded-2xl bg-amber-50 border border-amber-200 flex items-start gap-2.5 text-xs text-amber-900">
        <ShieldAlert className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
        <span>
          <strong>Clinical Notice:</strong> High validation accuracy does NOT constitute clinical validation. ML predictions are decision-support only and never override emergency screening rules or clinician judgment.
        </span>
      </div>
    </div>
  );
}
