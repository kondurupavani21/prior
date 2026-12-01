import React from 'react';
import { Link } from 'react-router-dom';
import { useApp } from '../context/AppContext';
import StatCard from '../components/common/StatCard';
import {
  Users,
  Clock,
  ShieldAlert,
  CheckCircle2,
  UserPlus,
  ArrowRight,
  Calendar,
  Stethoscope,
} from 'lucide-react';

export default function Dashboard() {
  const { dailyStats } = useApp();

  return (
    <div className="space-y-6">
      {/* Hero Banner: Blue-to-Purple Gradient */}
      <div className="bg-linear-to-r from-blue-700 via-blue-600 to-indigo-700 rounded-3xl p-6 sm:p-8 text-white shadow-xl shadow-blue-600/15 relative overflow-hidden">
        {/* Subtle decorative medical watermark */}
        <div className="absolute right-4 -bottom-10 opacity-10 pointer-events-none">
          <Stethoscope className="w-64 h-64 text-white" />
        </div>

        <div className="relative z-10 flex flex-col md:flex-row md:items-center justify-between gap-6">
          <div className="space-y-2.5 max-w-xl">
            <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-white/15 backdrop-blur-md text-xs font-semibold text-blue-100 border border-white/20">
              <Calendar className="w-3.5 h-3.5 text-blue-200" />
              <span>Today&apos;s Live Triage • {dailyStats.displayDate}</span>
            </div>
            <h2 className="text-2xl sm:text-3xl font-extrabold tracking-tight text-white font-sans">
              Smart Patient Prioritization
            </h2>
            <p className="text-blue-100/90 text-sm leading-relaxed">
              Outpatient triage powered by real-time clinical vital scoring and dynamic queue management connected to MongoDB.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <Link
              to="/patients/register"
              className="inline-flex items-center gap-2 px-5 py-3 rounded-xl bg-white text-blue-700 font-bold text-sm shadow-md hover:bg-blue-50 transition active:scale-95 cursor-pointer"
            >
              <UserPlus className="w-4 h-4" />
              <span>Register Patient</span>
            </Link>
            <Link
              to="/priority-queue"
              className="inline-flex items-center gap-2 px-4 py-3 rounded-xl bg-blue-800/60 hover:bg-blue-800 text-white font-semibold text-sm border border-white/20 backdrop-blur-sm transition active:scale-95 cursor-pointer"
            >
              <span>View Live Queue</span>
              <ArrowRight className="w-4 h-4" />
            </Link>
          </div>
        </div>
      </div>

      {/* 4 Real-Time Statistics Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 sm:gap-5">
        <StatCard
          title="Total Patients"
          value={dailyStats.total}
          subtitle={`Registered today (${dailyStats.displayDate})`}
          icon={Users}
          variant="blue"
          badgeText="Today"
        />
        <StatCard
          title="Waiting Patients"
          value={dailyStats.waiting}
          subtitle="Currently active in triage queue"
          icon={Clock}
          variant="amber"
          badgeText="In Queue"
        />
        <StatCard
          title="Emergency Patients"
          value={dailyStats.emergency}
          subtitle="High severity / Critical priority"
          icon={ShieldAlert}
          variant="rose"
          badgeText="Urgent"
        />
        <StatCard
          title="Consulted Patients"
          value={dailyStats.consulted}
          subtitle="Consultations completed today"
          icon={CheckCircle2}
          variant="emerald"
          badgeText="Completed"
        />
      </div>
    </div>
  );
}
