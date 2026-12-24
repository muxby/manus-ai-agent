


import React, { useMemo, useState } from 'react';
import { useAgentStore } from '../../store/useAgentStore';
import { localWeek, recordedModels, recordedTools } from '../../lib/recordedActivity';
import { useCostStore } from '../../store/useCostStore';
import { useTranscriptStore } from '../../store/useTranscriptStore';
import { LineChart, Line, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer, PieChart, Pie, Cell } from 'recharts';
import { Clock, Activity, Settings, Zap, ArrowLeft, Star, PlayCircle, FileText } from 'lucide-react';
import { TranscriptArchiveDialog } from '../Export/TranscriptArchiveDialog';

// Generates activity grid for the last 52 weeks
const ActivityGrid = ({ sessions }: { sessions: any[] }) => {
  const days = 365;
  const today = new Date();
  today.setHours(0, 0, 0, 0);

  const map = new Map<number, number>();
  sessions.forEach(s => {
    const t = new Date(s.timestamp);
    t.setHours(0, 0, 0, 0);
    map.set(t.getTime(), (map.get(t.getTime()) || 0) + 1);
  });

  const cells = [];
  for (let i = days - 1; i >= 0; i--) {
     const d = new Date(today); d.setDate(d.getDate() - i);
     const count = map.get(d.getTime()) || 0;
     let color = 'bg-[#1F2937] border-[#374151]';
     if (count > 0 && count <= 3) color = 'bg-[#A855F740] border-[#A855F750]';
     else if (count >= 4 && count <= 10) color = 'bg-[#A855F780] border-[#A855F790]';
     else if (count > 10) color = 'bg-[#A855F7] border-[#A855F7]';

     cells.push(
        <div
          key={i}
          className={`w-3 h-3 rounded-sm border ${color}`}
          title={`${count} sessions on ${d.toLocaleDateString()}`}
        />
     );
  }

  return (
    <div className="flex gap-1 overflow-x-auto pb-4 custom-scrollbar">
       <div className="flex flex-col flex-wrap h-[100px] gap-1 content-start">
          {cells}
       </div>
    </div>
  );
};

export const HistoryView: React.FC = () => {
  const { sessions, setView, setCurrentSession, toggleSessionFavorite } = useAgentStore();
  const [archiveOpen,setArchiveOpen]=useState(false);
  const { eventsBySession, summariesBySession } = useTranscriptStore();

  const records = useCostStore(s => s.records);
  const stats = useMemo(() => {
    const sortedSessions = [...sessions].sort((a, b) => b.timestamp - a.timestamp);
    const favoriteCount = sessions.filter(session => session.favorite).length;
    const completedCount = sessions.filter(session => session.status === 'completed').length;
    const activeCount = sessions.filter(session => session.status === 'running').length;

    const sessionData = localWeek(sessions);
    const toolData = recordedTools(sessions, eventsBySession);
    const modelData = recordedModels(sessions, records);

    return { toolData, sessionData, modelData, sortedSessions, favoriteCount, completedCount, activeCount };
  }, [eventsBySession, sessions, records]);

  const COLORS = ['#A855F7', '#2DD4BF', '#F59E0B', '#F43F5E'];

  return (
    <div className="flex-1 h-full bg-bg-primary overflow-y-auto p-8 relative">
      <div className="max-w-6xl mx-auto space-y-12">
        <div className="flex flex-wrap items-start gap-4">
          <button
            onClick={() => setView('workspace')}
            className="mt-0.5 p-2 hover:bg-bg-tertiary rounded-lg transition-colors text-text-tertiary hover:text-text-primary"
            title="Back to workspace"
          >
            <ArrowLeft size={18} />
          </button>
          <div>
            <h1 className="text-2xl font-bold text-text-primary mb-2">Session History</h1>
            <p className="text-text-tertiary">Review past sessions, activity timeline, and agent usage statistics.</p>
          </div>
          <button type="button" onClick={()=>setArchiveOpen(true)}
            className="ml-auto flex shrink-0 items-center gap-2 rounded-lg border border-border-subtle px-3 py-2 text-xs font-semibold text-text-secondary hover:bg-hover-overlay">
            <FileText size={14}/>Open exported transcript
          </button>
        </div>
        {archiveOpen&&<TranscriptArchiveDialog onClose={()=>setArchiveOpen(false)}/>}

        <section className="grid gap-4 md:grid-cols-4">
          {[
            { label: 'Total Sessions', value: sessions.length, icon: Clock, color: 'text-accent-purple' },
            { label: 'Favorites', value: stats.favoriteCount, icon: Star, color: 'text-amber-300' },
            { label: 'Completed', value: stats.completedCount, icon: Activity, color: 'text-accent-teal' },
            { label: 'Active', value: stats.activeCount, icon: Zap, color: 'text-amber-400' },
          ].map(metric => (
            <div key={metric.label} className="rounded-2xl border border-border-subtle bg-bg-secondary p-5">
              <div className="flex items-center justify-between">
                <metric.icon size={18} className={metric.color} />
                <span className="font-mono text-2xl font-semibold text-text-primary">{metric.value}</span>
              </div>
              <div className="mt-3 text-[11px] font-bold uppercase tracking-wider text-text-tertiary">
                {metric.label}
              </div>
            </div>
          ))}
        </section>

        {/* Activity Calendar */}
        <section>
           <h2 className="text-sm font-bold text-text-secondary uppercase tracking-wider mb-4 flex items-center gap-2">
              <Activity size={16} /> Saved Session Timeline
           </h2>
           <div className="bg-bg-secondary border border-border-subtle p-6 rounded-2xl">
              <ActivityGrid sessions={sessions} />
           </div>
        </section>

        {/* Charts Grid */}
        <section className="grid grid-cols-2 gap-6">
           <div className="bg-bg-secondary border border-border-subtle p-6 rounded-2xl flex flex-col h-80">
              <h2 className="text-sm font-bold text-text-secondary uppercase tracking-wider mb-6 flex items-center gap-2">
                 <Zap size={16} /> Completed Sessions by Saved Timestamp
              </h2>
              <div className="flex-1">
                 <ResponsiveContainer width="100%" height="100%">
                    <LineChart data={stats.sessionData}>
                       <CartesianGrid strokeDasharray="3 3" stroke="#374151" vertical={false} />
                       <XAxis dataKey="name" stroke="#9CA3AF" fontSize={11} tickLine={false} axisLine={false} />
                       <YAxis stroke="#9CA3AF" fontSize={11} tickLine={false} axisLine={false} allowDecimals={false} />
                       <Tooltip
                         contentStyle={{ backgroundColor: '#111827', borderColor: '#374151', borderRadius: '8px', fontSize: '12px' }}
                         itemStyle={{ color: '#A855F7' }}
                       />
                       <Line type="monotone" dataKey="completed" stroke="#A855F7" strokeWidth={3} dot={{ r: 4, fill: '#A855F7', strokeWidth: 2, stroke: '#111827' }} activeDot={{ r: 6 }} />
                    </LineChart>
                 </ResponsiveContainer>
              </div>
           </div>

           <div className="bg-bg-secondary border border-border-subtle p-6 rounded-2xl flex flex-col h-80">
              <h2 className="text-sm font-bold text-text-secondary uppercase tracking-wider mb-6 flex items-center gap-2">
                 <Activity size={16} /> Saved Session Timestamps (7 Days)
              </h2>
              <div className="flex-1">
                 <ResponsiveContainer width="100%" height="100%">
                    <LineChart data={stats.sessionData}>
                       <CartesianGrid strokeDasharray="3 3" stroke="#374151" vertical={false} />
                       <XAxis dataKey="name" stroke="#9CA3AF" fontSize={11} tickLine={false} axisLine={false} />
                       <YAxis stroke="#9CA3AF" fontSize={11} tickLine={false} axisLine={false} />
                       <Tooltip
                         contentStyle={{ backgroundColor: '#111827', borderColor: '#374151', borderRadius: '8px', fontSize: '12px' }}
                         itemStyle={{ color: '#2DD4BF' }}
                       />
                       <Line type="monotone" dataKey="sessions" stroke="#2DD4BF" strokeWidth={3} dot={{ r: 4, fill: '#2DD4BF', strokeWidth: 2, stroke: '#111827' }} activeDot={{ r: 6 }} />
                    </LineChart>
                 </ResponsiveContainer>
              </div>
           </div>

           <div className="bg-bg-secondary border border-border-subtle p-6 rounded-2xl flex flex-col h-80">
              <h2 className="text-sm font-bold text-text-secondary uppercase tracking-wider mb-6 flex items-center gap-2">
                 <Settings size={16} /> Recorded Tool Calls
              </h2>
              {stats.toolData.length === 0 ? <p className="text-sm text-text-tertiary">No tool calls recorded.</p> :
              <div className="flex-1 flex justify-center items-center">
                 <ResponsiveContainer width="100%" height="100%">
                    <PieChart>
                       <Pie
                         data={stats.toolData}
                         cx="50%"
                         cy="50%"
                         innerRadius={60}
                         outerRadius={90}
                         paddingAngle={5}
                         dataKey="value"
                       >
                         {stats.toolData.map((entry, index) => (
                           <Cell key={`cell-${index}`} fill={COLORS[index % COLORS.length]} stroke="rgba(0,0,0,0.5)" />
                         ))}
                       </Pie>
                       <Tooltip
                         contentStyle={{ backgroundColor: '#111827', borderColor: '#374151', borderRadius: '8px', fontSize: '12px' }}
                         itemStyle={{ color: '#fff' }}
                       />
                    </PieChart>
                 </ResponsiveContainer>

                 <div className="flex flex-col gap-2 ml-4">
                    {stats.toolData.map((d, i) => (
                       <div key={d.name} className="flex items-center gap-2 text-xs text-text-secondary">
                          <div className="w-3 h-3 rounded-full" style={{ backgroundColor: COLORS[i % COLORS.length] }} />
                          {d.name} · {d.value}
                       </div>
                    ))}
                 </div>
              </div>}
           </div>

           <div className="bg-bg-secondary border border-border-subtle p-6 rounded-2xl flex flex-col h-80">
              <h2 className="text-sm font-bold text-text-secondary uppercase tracking-wider mb-6 flex items-center gap-2">
                 <Settings size={16} /> Saved Model Records
              </h2>
              <p className="mb-2 text-xs text-text-tertiary">Counts saved usage records, not requests or tokens. Older records may name the configured model rather than the serving model.</p>
              {stats.modelData.length === 0 ? <p className="text-sm text-text-tertiary">No model usage recorded.</p> :
              <div className="flex-1 flex justify-center items-center">
                 <ResponsiveContainer width="100%" height="100%">
                    <PieChart>
                       <Pie
                         data={stats.modelData}
                         cx="50%"
                         cy="50%"
                         innerRadius={60}
                         outerRadius={90}
                         paddingAngle={5}
                         dataKey="value"
                       >
                         {stats.modelData.map((entry, index) => (
                           <Cell key={`mcell-${index}`} fill={COLORS[index % COLORS.length]} stroke="rgba(0,0,0,0.5)" />
                         ))}
                       </Pie>
                       <Tooltip
                         contentStyle={{ backgroundColor: '#111827', borderColor: '#374151', borderRadius: '8px', fontSize: '12px' }}
                         itemStyle={{ color: '#fff' }}
                       />
                    </PieChart>
                 </ResponsiveContainer>

                 <div className="flex flex-col gap-2 ml-4">
                    {stats.modelData.map((d, i) => (
                       <div key={d.name} className="flex items-center gap-2 text-xs text-text-secondary">
                          <div className="w-3 h-3 rounded-full" style={{ backgroundColor: COLORS[i % COLORS.length] }} />
                          {d.name} · {d.value}
                       </div>
                    ))}
                 </div>
              </div>}
           </div>
        </section>

        {/* Detail List */}
        <section>
           <h2 className="text-sm font-bold text-text-secondary uppercase tracking-wider mb-4 flex items-center gap-2">
              <Clock size={16} /> Recent Sessions
           </h2>
           <div className="bg-bg-secondary border border-border-subtle rounded-2xl overflow-hidden">
              <table className="w-full text-left text-sm whitespace-nowrap">
                 <thead className="bg-bg-tertiary text-text-tertiary">
                   <tr>
                       <th className="px-4 py-3 font-medium border-b border-border-subtle w-12">Fav</th>
                       <th className="px-4 py-3 font-medium border-b border-border-subtle">Session Title</th>
                        <th className="px-4 py-3 font-medium border-b border-border-subtle">Date</th>
                        <th className="px-4 py-3 font-medium border-b border-border-subtle">Summary</th>
                        <th className="px-4 py-3 font-medium border-b border-border-subtle">Status</th>
                       <th className="px-4 py-3 font-medium border-b border-border-subtle">Tags</th>
                       <th className="px-4 py-3 font-medium border-b border-border-subtle text-right">Actions</th>
                    </tr>
                 </thead>
                 <tbody className="divide-y divide-border-subtle">
                    {stats.sortedSessions.map(s => (
                       <tr key={s.id} className="hover:bg-bg-tertiary/50 transition-colors">
                          <td className="px-4 py-4">
                             <button
                               onClick={() => toggleSessionFavorite(s.id)}
                               className={`rounded-lg p-1.5 transition-colors ${s.favorite ? 'text-amber-300 hover:bg-amber-300/10' : 'text-text-tertiary hover:bg-bg-primary hover:text-amber-300'}`}
                               title={s.favorite ? 'Remove from favorites' : 'Add to favorites'}
                               type="button"
                             >
                               <Star size={15} className={s.favorite ? 'fill-current' : undefined} />
                             </button>
                          </td>
                          <td className="px-4 py-4 text-text-primary font-medium">{s.title}</td>
                           <td className="px-4 py-4 text-text-tertiary">{new Date(s.timestamp).toLocaleString()}</td>
                           <td className="max-w-sm whitespace-normal px-4 py-4 text-xs leading-5 text-text-tertiary">
                              {summariesBySession[s.id] || 'No transcript summary yet.'}
                           </td>
                           <td className="px-4 py-4">
                             <span className={`inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-bold uppercase ${
                                s.status === 'completed' ? 'bg-accent-teal/20 text-accent-teal' :
                                s.status === 'running' ? 'bg-amber-400/20 text-amber-400' :
                                s.status === 'failed' ? 'bg-red-500/20 text-red-500' : 'bg-text-tertiary/20 text-text-secondary'
                             }`}>
                                {s.status}
                             </span>
                          </td>
                          <td className="px-4 py-4">
                             <div className="flex gap-1">
                                {s.tags?.map(t => (
                                   <span key={t} className="px-2 py-0.5 bg-bg-primary border border-border-subtle text-text-secondary rounded-full text-xs">
                                      {t}
                                   </span>
                                ))}
                             </div>
                          </td>
                          <td className="px-4 py-4 text-right">
                             <button
                               onClick={() => {
                                 setCurrentSession(s.id);
                                 setView('workspace');
                               }}
                               className="inline-flex items-center gap-1.5 rounded-lg border border-border-subtle px-3 py-1.5 text-xs font-medium text-text-secondary transition-colors hover:border-accent-purple/40 hover:text-text-primary"
                               type="button"
                             >
                               <PlayCircle size={14} />
                               Open
                             </button>
                          </td>
                       </tr>
                    ))}
                    {stats.sortedSessions.length === 0 && (
                       <tr>
                           <td colSpan={7} className="px-4 py-10 text-center text-sm text-text-tertiary">
                             No sessions yet. Start a task from the workspace to populate history.
                          </td>
                       </tr>
                    )}
                 </tbody>
              </table>
           </div>
        </section>
      </div>
    </div>
  );
};
