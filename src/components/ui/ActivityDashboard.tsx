
import React from 'react';
import { motion } from 'motion/react';
import {
  Activity, TrendingUp, Clock, Zap, CheckCircle, Terminal,
  BarChart3, Calendar, X
} from 'lucide-react';
import { localWeek, recordedTools, taskDurations, formatElapsed } from '../../lib/recordedActivity';
import { useTaskQueueStore } from '../../store/useTaskQueueStore';
import { useTranscriptStore } from '../../store/useTranscriptStore';
import { useAgentStore } from '../../store/useAgentStore';

interface ActivityDashboardProps {
  onClose?: () => void;
}

interface StatCardProps {
  title: string;
  value: string;
  icon: React.ElementType;
  color: string;
}

const StatCard: React.FC<StatCardProps> = ({ title, value, icon: Icon, color }) => (
  <motion.div
    initial={{ opacity: 0, y: 20 }}
    animate={{ opacity: 1, y: 0 }}
    className="bg-bg-tertiary/50 border border-border-subtle rounded-xl p-4 hover:border-accent-purple/20 transition-all"
  >
    <div className="flex items-start justify-between mb-3">
      <div className={`w-9 h-9 rounded-lg ${color} flex items-center justify-center`}>
        <Icon size={16} />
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
        transition={{ duration: 0.5, ease: "easeOut" }}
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

  const events = useTranscriptStore(s => s.eventsBySession);
  const tasks = useTaskQueueStore(s => s.tasks);
  const totalSessions = sessions.length;
  const completedSessions = sessions.filter(s => s.status === 'completed').length;
  const activeSessions = sessions.filter(s => s.status === 'running').length;
  const weekData = localWeek(sessions);
  const maxValue = Math.max(...weekData.map(d => d.sessions), 1);
  const toolStats = recordedTools(sessions, events);
  const durations = taskDurations(tasks, sessions);
  const average = durations.length ? formatElapsed(durations.reduce((a,b) => a+b,0) / durations.length) : 'Not recorded';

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
            Saved activity
          </div>
          <button onClick={onClose} type="button" aria-label="Close activity dashboard" className="p-2 rounded-lg text-text-tertiary hover:text-text-primary"><X size={16}/></button>
        </div>
      </div>

      {/* Content */}
      <div className="flex-1 overflow-y-auto p-6">
        <div className="max-w-4xl mx-auto space-y-8">
          {/* Stats Grid */}
          <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
            <StatCard title="Total Sessions" value={totalSessions.toString()} icon={Activity} color="text-accent-purple bg-accent-purple/10" />
            <StatCard title="Completed" value={completedSessions.toString()} icon={CheckCircle} color="text-emerald-400 bg-emerald-400/10" />
            <StatCard title="Active" value={activeSessions.toString()} icon={Zap} color="text-amber-400 bg-amber-400/10" />
            <StatCard title="Avg. completed task duration" value={average} icon={Clock} color="text-cyan-400 bg-cyan-400/10" />
          </div>

          {/* Weekly Activity */}
          <motion.div
            initial={{ opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ delay: 0.1 }}
            className="bg-bg-tertiary/30 border border-border-subtle rounded-xl p-5"
          >
            <div className="flex items-center justify-between mb-6">
              <h3 className="text-sm font-semibold text-text-primary">Saved session timestamps · last 7 days</h3>
              <TrendingUp size={14} className="text-accent-teal" />
            </div>
            <div className="flex gap-2">
              {weekData.map(({ name: day, sessions: value }) => (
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
              <h3 className="text-sm font-semibold text-text-primary mb-4">Recorded tool calls</h3>
              <div className="space-y-3">
                {!toolStats.length && <p className="text-xs text-text-tertiary">No tool calls recorded.</p>}
                {toolStats.map(({ name, value: count }) => (
                  <div key={name} className="flex items-center gap-3">
                    <div className="w-8 h-8 rounded-lg text-accent-teal bg-accent-teal/10 flex items-center justify-center">
                      <Terminal size={14} />
                    </div>
                    <div className="flex-1">
                      <div className="flex justify-between items-center mb-1">
                        <span className="text-xs text-text-secondary">{name}</span>
                        <span className="text-[10px] text-text-tertiary font-mono">{count}</span>
                      </div>
                      <div className="h-1.5 bg-bg-secondary rounded-full overflow-hidden">
                        <motion.div
                          initial={{ width: 0 }}
                          animate={{ width: `${(count / Math.max(...toolStats.map(t => t.value), 1)) * 100}%` }}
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
                {[...sessions].sort((a,b) => b.timestamp - a.timestamp).slice(0, 8).map((session, i) => (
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
