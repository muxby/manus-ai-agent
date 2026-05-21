


import React, { useMemo } from 'react';
import { useAgentStore } from '../../store/useAgentStore';
import { LineChart, Line, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer, PieChart, Pie, Cell } from 'recharts';
import { Clock, Activity, Settings, Zap, ArrowLeft } from 'lucide-react';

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
  for (let i = days; i >= 0; i--) {
     const d = new Date(today.getTime() - i * 24 * 60 * 60 * 1000);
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
  const { sessions, setView } = useAgentStore();

  const stats = useMemo(() => {
    const tokenData = Array.from({ length: 7 }).map((_, i) => {
       const d = new Date();
       d.setDate(d.getDate() - (6 - i));
       return { name: d.toLocaleDateString(undefined, { weekday: 'short' }), tokens: Math.floor(Math.random() * 50000) };
    });

    const toolData = [
       { name: 'Browser', value: 45 },
       { name: 'Code Run', value: 30 },
       { name: 'File Edit', value: 15 },
       { name: 'Semantic Search', value: 10 },
    ];

    const sessionData = Array.from({ length: 7 }).map((_, i) => {
       const d = new Date();
       d.setDate(d.getDate() - (6 - i));
       return { name: d.toLocaleDateString(undefined, { weekday: 'short' }), sessions: Math.floor(Math.random() * 10) };
    });

    const modelData = [
       { name: 'Claude 3.5 Sonnet', value: 60 },
       { name: 'GPT-4o', value: 25 },
       { name: 'Gemini 1.5 Pro', value: 10 },
       { name: 'Ollama Llama3', value: 5 },
    ];

    return { tokenData, toolData, sessionData, modelData };
  }, []);

  const COLORS = ['#A855F7', '#2DD4BF', '#F59E0B', '#F43F5E'];

  return (
    <div className="flex-1 h-full bg-bg-primary overflow-y-auto p-8 relative">
      <div className="max-w-6xl mx-auto space-y-12">
        <div className="flex items-start gap-4">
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
        </div>

        {/* Activity Calendar */}
        <section>
           <h2 className="text-sm font-bold text-text-secondary uppercase tracking-wider mb-4 flex items-center gap-2">
              <Activity size={16} /> Activity Timeline
           </h2>
           <div className="bg-bg-secondary border border-border-subtle p-6 rounded-2xl">
              <ActivityGrid sessions={sessions} />
           </div>
        </section>

        {/* Charts Grid */}
        <section className="grid grid-cols-2 gap-6">
           <div className="bg-bg-secondary border border-border-subtle p-6 rounded-2xl flex flex-col h-80">
              <h2 className="text-sm font-bold text-text-secondary uppercase tracking-wider mb-6 flex items-center gap-2">
                 <Zap size={16} /> Token Usage (7 Days)
              </h2>
              <div className="flex-1">
                 <ResponsiveContainer width="100%" height="100%">
                    <LineChart data={stats.tokenData}>
                       <CartesianGrid strokeDasharray="3 3" stroke="#374151" vertical={false} />
                       <XAxis dataKey="name" stroke="#9CA3AF" fontSize={11} tickLine={false} axisLine={false} />
                       <YAxis stroke="#9CA3AF" fontSize={11} tickLine={false} axisLine={false} tickFormatter={(val) => `${val / 1000}k`} />
                       <Tooltip
                         contentStyle={{ backgroundColor: '#111827', borderColor: '#374151', borderRadius: '8px', fontSize: '12px' }}
                         itemStyle={{ color: '#A855F7' }}
                       />
                       <Line type="monotone" dataKey="tokens" stroke="#A855F7" strokeWidth={3} dot={{ r: 4, fill: '#A855F7', strokeWidth: 2, stroke: '#111827' }} activeDot={{ r: 6 }} />
                    </LineChart>
                 </ResponsiveContainer>
              </div>
           </div>

           <div className="bg-bg-secondary border border-border-subtle p-6 rounded-2xl flex flex-col h-80">
              <h2 className="text-sm font-bold text-text-secondary uppercase tracking-wider mb-6 flex items-center gap-2">
                 <Activity size={16} /> Sessions Per Day (7 Days)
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
                 <Settings size={16} /> Tool Execution Distribution
              </h2>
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
                          {d.name}
                       </div>
                    ))}
                 </div>
              </div>
           </div>

           <div className="bg-bg-secondary border border-border-subtle p-6 rounded-2xl flex flex-col h-80">
              <h2 className="text-sm font-bold text-text-secondary uppercase tracking-wider mb-6 flex items-center gap-2">
                 <Settings size={16} /> Model Usage Distribution
              </h2>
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
                          {d.name}
                       </div>
                    ))}
                 </div>
              </div>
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
                       <th className="px-4 py-3 font-medium border-b border-border-subtle">Session Title</th>
                       <th className="px-4 py-3 font-medium border-b border-border-subtle">Date</th>
                       <th className="px-4 py-3 font-medium border-b border-border-subtle">Status</th>
                       <th className="px-4 py-3 font-medium border-b border-border-subtle">Tags</th>
                    </tr>
                 </thead>
                 <tbody className="divide-y divide-border-subtle">
                    {sessions.map(s => (
                       <tr key={s.id} className="hover:bg-bg-tertiary/50 transition-colors">
                          <td className="px-4 py-4 text-text-primary font-medium">{s.title}</td>
                          <td className="px-4 py-4 text-text-tertiary">{new Date(s.timestamp).toLocaleString()}</td>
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
                       </tr>
                    ))}
                 </tbody>
              </table>
           </div>
        </section>
      </div>
    </div>
  );
};
