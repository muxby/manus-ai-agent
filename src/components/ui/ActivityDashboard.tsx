
import React from 'react';
import { motion } from 'motion/react';
import {
  Activity, TrendingUp, Clock, Zap, CheckCircle, Terminal, FileCode, Search, Globe,
  BarChart3, Calendar, ArrowUpRight, ArrowDownRight
} from 'lucide-react';
import { useAgentStore } from '../../store/useAgentStore';

interface ActivityDashboardProps {
  onClose?: () => void;
}

interface StatCardProps {
  title: string;
  value: string;
  change: number;
  icon: React.ElementType;
  color: string;
}

const StatCard: React.FC<StatCardProps> = ({ title, value, change, icon: Icon, color }) => (
  <motion.div
    initial={{ opacity: 0, y: 20 }}
    animate={{ opacity: 1, y: 0 }}
    className="bg-bg-tertiary/50 border border-border-subtle rounded-xl p-4 hover:border-accent-purple/20 transition-all"
  >
    <div className="flex items-start justify-between mb-3">
      <div className={`w-9 h-9 rounded-lg ${color} flex items-center justify-center`}>
        <Icon size={16} />
      </div>
      <div className={`flex items-center gap-0.5 text-xs font-medium ${change >= 0 ? 'text-emerald-400' : 'text-red-400'}`}>
        {change >= 0 ? <ArrowUpRight size={12} /> : <ArrowDownRight size={12} />}
        {Math.abs(change)}%
      </div>
    </div>
    <div className="text-2xl font-bold text-text-primary mb-0.5">{value}</div>
    <div className="text-[10px] text-text-tertiary uppercase tracking-wider font-medium">{title}</div>
  </motion.div>
);

const ActivityBar: React.FC<{ day: string; value: number; max: number }> = ({ day, value, max }) => (
  <div className="flex flex-col items-center gap-1.5 flex-1">
    <div className="w-full flex items-end justify-center h-20">
      <motion.div
        initial={{ height: 0 }}
        animate={{ height: `${(value / max) * 100}%` }}
        transition={{ duration: 0.5, delay: Math.random() * 0.3 }}
        className="w-full max-w-[24px] bg-accent-purple/40 hover:bg-accent-purple/60 rounded-t-md transition-colors relative group"
      >
        <div className="absolute -top-6 left-1/2 -translate-x-1/2 bg-bg-secondary border border-border-subtle text-[10px] px-1.5 py-0.5 rounded opacity-0 group-hover:opacity-100 transition-opacity whitespace-nowrap z-10">
          {value} sessions
        </div>
      </motion.div>
    </div>
    <span className="text-[10px] text-text-tertiary font-medium">{day}</span>
  </div>
);

export const ActivityDashboard: React.FC<ActivityDashboardProps> = ({ onClose }) => {
  const { sessions } = useAgentStore();

  // Calculate mock stats based on actual sessions
  const totalSessions = sessions.length;
  const completedSessions = sessions.filter(s => s.status === 'completed').length;
  const failedSessions = sessions.filter(s => s.status === 'failed').length;
  const activeSessions = sessions.filter(s => s.status === 'running').length;

  // Weekly activity data (mock based on sessions)
  const weekData = [
    { day: 'Mon', value: Math.max(1, Math.floor(totalSessions * 0.15)) },
    { day: 'Tue', value: Math.max(1, Math.floor(totalSessions * 0.2)) },
    { day: 'Wed', value: Math.max(1, Math.floor(totalSessions * 0.25)) },
    { day: 'Thu', value: Math.max(1, Math.floor(totalSessions * 0.18)) },
    { day: 'Fri', value: Math.max(1, Math.floor(totalSessions * 0.22)) },
    { day: 'Sat', value: Math.max(0, Math.floor(totalSessions * 0.1)) },
    { day: 'Sun', value: Math.max(0, Math.floor(totalSessions * 0.08)) },
  ];
  const maxValue = Math.max(...weekData.map(d => d.value), 1);

  // Tool usage stats (mock)
  const toolStats = [
    { name: 'Code Execution', icon: Terminal, count: Math.floor(totalSessions * 0.4), color: 'text-blue-400 bg-blue-400/10' },
    { name: 'File System', icon: FileCode, count: Math.floor(totalSessions * 0.3), color: 'text-emerald-400 bg-emerald-400/10' },
    { name: 'Web Search', icon: Search, count: Math.floor(totalSessions * 0.2), color: 'text-accent-purple bg-accent-purple/10' },
    { name: 'Browser', icon: Globe, count: Math.floor(totalSessions * 0.1), color: 'text-cyan-400 bg-cyan-400/10' },
  ];

  return (
    <div className="h-full flex flex-col bg-bg-primary text-text-primary overflow-hidden">
      {/* Header */}
      <div className="h-14 border-b border-border-subtle flex items-center justify-between px-6 bg-bg-secondary/50 shrink-0">
        <div className="flex items-center gap-3">
          <BarChart3 size={18} className="text-accent-purple" />
          <h2 className="text-sm font-bold">Activity Dashboard</h2>
        </div>
        <div className="flex items-center gap-2">
          <div className="flex items-center gap-1.5 text-[10px] text-text-tertiary bg-bg-tertiary px-2 py-1 rounded-lg">
            <Calendar size={10} />
            Last 7 days
          </div>
        </div>
      </div>

      {/* Content */}
      <div className="flex-1 overflow-y-auto p-6">
        <div className="max-w-4xl mx-auto space-y-8">
          {/* Stats Grid */}
          <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
            <StatCard title="Total Sessions" value={totalSessions.toString()} change={12} icon={Activity} color="text-accent-purple bg-accent-purple/10" />
            <StatCard title="Completed" value={completedSessions.toString()} change={8} icon={CheckCircle} color="text-emerald-400 bg-emerald-400/10" />
            <StatCard title="Active" value={activeSessions.toString()} change={-2} icon={Zap} color="text-amber-400 bg-amber-400/10" />
            <StatCard title="Avg. Duration" value="4m 32s" change={15} icon={Clock} color="text-cyan-400 bg-cyan-400/10" />
          </div>

          {/* Weekly Activity */}
          <motion.div
            initial={{ opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ delay: 0.1 }}
            className="bg-bg-tertiary/30 border border-border-subtle rounded-xl p-5"
          >
            <div className="flex items-center justify-between mb-6">
              <h3 className="text-sm font-semibold text-text-primary">Weekly Activity</h3>
              <TrendingUp size={14} className="text-accent-teal" />
            </div>
            <div className="flex gap-2">
              {weekData.map(({ day, value }) => (
                <ActivityBar key={day} day={day} value={value} max={maxValue} />
              ))}
            </div>
          </motion.div>

          {/* Tool Usage & Top Sessions */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {/* Tool Usage */}
            <motion.div
              initial={{ opacity: 0, y: 20 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ delay: 0.2 }}
              className="bg-bg-tertiary/30 border border-border-subtle rounded-xl p-5"
            >
              <h3 className="text-sm font-semibold text-text-primary mb-4">Tool Usage</h3>
              <div className="space-y-3">
                {toolStats.map(({ name, icon: Icon, count, color }) => (
                  <div key={name} className="flex items-center gap-3">
                    <div className={`w-8 h-8 rounded-lg ${color} flex items-center justify-center`}>
                      <Icon size={14} />
                    </div>
                    <div className="flex-1">
                      <div className="flex justify-between items-center mb-1">
                        <span className="text-xs text-text-secondary">{name}</span>
                        <span className="text-[10px] text-text-tertiary font-mono">{count}</span>
                      </div>
                      <div className="h-1.5 bg-bg-secondary rounded-full overflow-hidden">
                        <motion.div
                          initial={{ width: 0 }}
                          animate={{ width: `${(count / Math.max(...toolStats.map(t => t.count), 1)) * 100}%` }}
                          transition={{ duration: 0.8, ease: "easeOut" }}
                          className="h-full bg-accent-purple rounded-full"
                        />
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            </motion.div>

            {/* Recent Sessions */}
            <motion.div
              initial={{ opacity: 0, y: 20 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ delay: 0.3 }}
              className="bg-bg-tertiary/30 border border-border-subtle rounded-xl p-5"
            >
              <h3 className="text-sm font-semibold text-text-primary mb-4">Recent Sessions</h3>
              <div className="space-y-2">
                {sessions.slice(0, 8).map((session, i) => (
                  <motion.div
                    key={session.id}
                    initial={{ opacity: 0, x: -10 }}
                    animate={{ opacity: 1, x: 0 }}
                    transition={{ delay: 0.1 * i }}
                    className="flex items-center gap-3 p-2 rounded-lg hover:bg-bg-tertiary transition-colors group"
                  >
                    <div className={`w-2 h-2 rounded-full ${
                      session.status === 'completed' ? 'bg-emerald-400' :
                      session.status === 'running' ? 'bg-amber-400' :
                      session.status === 'failed' ? 'bg-red-400' : 'bg-text-tertiary'
                    }`} />
                    <span className="text-xs text-text-secondary truncate flex-1 group-hover:text-text-primary transition-colors">
                      {session.title}
                    </span>
                    <span className="text-[10px] text-text-tertiary font-mono">
                      {new Date(session.timestamp).toLocaleDateString([], { month: 'short', day: 'numeric' })}
                    </span>
                  </motion.div>
                ))}

                {sessions.length === 0 && (
                  <div className="text-center py-8 text-text-tertiary text-xs">
                    No sessions yet
                  </div>
                )}
              </div>
            </motion.div>
          </div>
        </div>
      </div>
    </div>
  );
};

export default ActivityDashboard;
