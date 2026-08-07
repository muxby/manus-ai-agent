
import React, { useState, useMemo } from 'react';
import { motion, AnimatePresence, Reorder } from 'motion/react';
import {
  Folder, FolderOpen, Plus, X, ChevronRight, ChevronDown,
  MoreVertical, Edit3, Trash2, FolderInput
} from 'lucide-react';
import { useAgentStore, AgentSession } from '../../store/useAgentStore';

export interface SessionFolder {
  id: string;
  name: string;
  color: string;
  sessionIds: string[];
  isExpanded: boolean;
  createdAt: number;
}

const FOLDER_COLORS = [
  { name: 'Purple', value: '#7C3AED', bg: 'bg-purple-500/10', border: 'border-purple-500/30', text: 'text-purple-400' },
  { name: 'Blue', value: '#2563EB', bg: 'bg-blue-500/10', border: 'border-blue-500/30', text: 'text-blue-400' },
  { name: 'Green', value: '#059669', bg: 'bg-emerald-500/10', border: 'border-emerald-500/30', text: 'text-emerald-400' },
  { name: 'Amber', value: '#D97706', bg: 'bg-amber-500/10', border: 'border-amber-500/30', text: 'text-amber-400' },
  { name: 'Rose', value: '#E11D48', bg: 'bg-rose-500/10', border: 'border-rose-500/30', text: 'text-rose-400' },
  { name: 'Cyan', value: '#0891B2', bg: 'bg-cyan-500/10', border: 'border-cyan-500/30', text: 'text-cyan-400' },
];

interface SessionFoldersProps {
  folders: SessionFolder[];
  onFoldersChange: (folders: SessionFolder[]) => void;
  onMoveSession: (sessionId: string, folderId: string | null) => void;
  currentSessionId: string | null;
  onSelectSession: (id: string) => void;
}

export const SessionFolders: React.FC<SessionFoldersProps> = ({
  folders,
  onFoldersChange,
  onMoveSession,
  currentSessionId,
  onSelectSession,
}) => {
  const { sessions } = useAgentStore();
  const [showAddForm, setShowAddForm] = useState(false);
  const [newFolderName, setNewFolderName] = useState('');
  const [selectedColor, setSelectedColor] = useState(0);
  const [editingFolder, setEditingFolder] = useState<string | null>(null);
  const [contextMenu, setContextMenu] = useState<{ x: number; y: number; folderId: string } | null>(null);

  const toggleFolder = (folderId: string) => {
    onFoldersChange(folders.map(f =>
      f.id === folderId ? { ...f, isExpanded: !f.isExpanded } : f
    ));
  };

  const addFolder = () => {
    if (!newFolderName.trim()) return;
    const color = FOLDER_COLORS[selectedColor % FOLDER_COLORS.length];
    const newFolder: SessionFolder = {
      id: `folder_${Date.now()}`,
      name: newFolderName.trim(),
      color: color.value,
      sessionIds: [],
      isExpanded: true,
      createdAt: Date.now(),
    };
    onFoldersChange([...folders, newFolder]);
    setNewFolderName('');
    setShowAddForm(false);
  };

  const deleteFolder = (folderId: string) => {
    const folder = folders.find(f => f.id === folderId);
    if (folder) {
      // Move sessions out of folder before deleting
      folder.sessionIds.forEach(sid => onMoveSession(sid, null));
    }
    onFoldersChange(folders.filter(f => f.id !== folderId));
  };

  const renameFolder = (folderId: string, newName: string) => {
    if (!newName.trim()) return;
    onFoldersChange(folders.map(f =>
      f.id === folderId ? { ...f, name: newName.trim() } : f
    ));
    setEditingFolder(null);
  };

  // Sessions not in any folder
  const unorganizedSessions = useMemo(() => {
    const folderedIds = new Set(folders.flatMap(f => f.sessionIds));
    return sessions.filter(s => !folderedIds.has(s.id));
  }, [sessions, folders]);

  return (
    <div className="px-2 py-2">
      {/* Header */}
      <div className="flex items-center justify-between px-2 mb-2">
        <span className="text-[10px] font-bold uppercase tracking-widest text-text-tertiary">Folders</span>
        <button
          onClick={() => setShowAddForm(!showAddForm)}
          className="p-1 hover:bg-hover-overlay rounded transition-colors text-text-tertiary hover:text-text-secondary"
        >
          <Plus size={12} />
        </button>
      </div>

      {/* Add Folder Form */}
      <AnimatePresence>
        {showAddForm && (
          <motion.div
            initial={{ opacity: 0, height: 0 }}
            animate={{ opacity: 1, height: 'auto' }}
            exit={{ opacity: 0, height: 0 }}
            className="mb-2 bg-bg-tertiary border border-border-subtle rounded-lg p-2"
          >
            <input
              value={newFolderName}
              onChange={(e) => setNewFolderName(e.target.value)}
              placeholder="Folder name..."
              className="w-full bg-bg-secondary border border-border-subtle focus:border-accent-purple/40 outline-none rounded px-2 py-1.5 text-xs text-text-primary mb-2"
              onKeyDown={(e) => e.key === 'Enter' && addFolder()}
              autoFocus
            />
            <div className="flex items-center gap-1 mb-2">
              {FOLDER_COLORS.map((color, i) => (
                <button
                  key={color.value}
                  onClick={() => setSelectedColor(i)}
                  className={`w-5 h-5 rounded-full transition-all ${
                    selectedColor === i ? 'ring-2 ring-offset-1 ring-offset-bg-tertiary ring-white' : ''
                  }`}
                  style={{ backgroundColor: color.value }}
                />
              ))}
            </div>
            <div className="flex gap-2">
              <button
                onClick={addFolder}
                disabled={!newFolderName.trim()}
                className="flex-1 py-1.5 bg-accent-purple text-white rounded text-[10px] font-medium hover:bg-accent-purple/90 disabled:opacity-50 transition-all"
              >
                Create
              </button>
              <button
                onClick={() => setShowAddForm(false)}
                className="flex-1 py-1.5 bg-bg-secondary text-text-secondary rounded text-[10px] font-medium hover:bg-bg-primary transition-all"
              >
                Cancel
              </button>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Folders */}
      <div className="space-y-0.5">
        {folders.map((folder) => {
          const colorStyle = FOLDER_COLORS.find(c => c.value === folder.color) || FOLDER_COLORS[0];
          const folderSessions = sessions.filter(s => folder.sessionIds.includes(s.id));

          return (
            <div key={folder.id}>
              <div
                className={`group flex items-center gap-2 px-2 py-1.5 rounded-lg cursor-pointer transition-all hover:bg-hover-overlay ${colorStyle.bg}`}
                onClick={() => toggleFolder(folder.id)}
                onContextMenu={(e) => {
                  e.preventDefault();
                  setContextMenu({ x: e.clientX, y: e.clientY, folderId: folder.id });
                }}
              >
                <button className="text-text-tertiary">
                  {folder.isExpanded ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
                </button>
                <FolderOpen size={14} className={colorStyle.text} />

                {editingFolder === folder.id ? (
                  <input
                    defaultValue={folder.name}
                    onBlur={(e) => renameFolder(folder.id, e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') renameFolder(folder.id, e.currentTarget.value);
                      if (e.key === 'Escape') setEditingFolder(null);
                    }}
                    className="flex-1 bg-bg-secondary border border-accent-purple/40 outline-none rounded px-1.5 py-0.5 text-xs text-text-primary"
                    autoFocus
                    onClick={(e) => e.stopPropagation()}
                  />
                ) : (
                  <>
                    <span className="text-xs font-medium text-text-secondary flex-1 truncate">{folder.name}</span>
                    <span className="text-[10px] text-text-tertiary font-mono">{folderSessions.length}</span>
                  </>
                )}

                <button
                  onClick={(e) => { e.stopPropagation(); setContextMenu({ x: e.clientX, y: e.clientY, folderId: folder.id }); }}
                  className="opacity-0 group-hover:opacity-100 p-1 hover:bg-hover-overlay rounded transition-all"
                >
                  <MoreVertical size={10} className="text-text-tertiary" />
                </button>
              </div>

              {/* Folder Sessions */}
              <AnimatePresence>
                {folder.isExpanded && folderSessions.length > 0 && (
                  <motion.div
                    initial={{ height: 0, opacity: 0 }}
                    animate={{ height: 'auto', opacity: 1 }}
                    exit={{ height: 0, opacity: 0 }}
                    className="ml-4 overflow-hidden"
                  >
                    {folderSessions.map(session => (
                      <div
                        key={session.id}
                        onClick={() => onSelectSession(session.id)}
                        className={`flex items-center gap-2 px-2 py-1.5 rounded-lg cursor-pointer transition-all text-xs ${
                          currentSessionId === session.id
                            ? 'bg-accent-purple/10 text-accent-purple'
                            : 'text-text-tertiary hover:text-text-secondary hover:bg-hover-overlay'
                        }`}
                      >
                        <div className={`w-1.5 h-1.5 rounded-full ${
                          session.status === 'completed' ? 'bg-emerald-400' :
                          session.status === 'running' ? 'bg-amber-400' :
                          session.status === 'failed' ? 'bg-red-400' : 'bg-text-tertiary'
                        }`} />
                        <span className="truncate">{session.title}</span>
                      </div>
                    ))}
                  </motion.div>
                )}
              </AnimatePresence>
            </div>
          );
        })}

        {/* Unorganized Sessions */}
        {unorganizedSessions.length > 0 && (
          <div>
            <div className="flex items-center gap-2 px-2 py-1.5">
              <Folder size={14} className="text-text-tertiary" />
              <span className="text-[10px] font-medium uppercase tracking-wider text-text-tertiary">Other</span>
              <span className="text-[10px] text-text-tertiary font-mono">{unorganizedSessions.length}</span>
            </div>
            {unorganizedSessions.slice(0, 5).map(session => (
              <div
                key={session.id}
                onClick={() => onSelectSession(session.id)}
                className={`flex items-center gap-2 px-2 py-1 ml-4 rounded-lg cursor-pointer transition-all text-xs ${
                  currentSessionId === session.id
                    ? 'bg-accent-purple/10 text-accent-purple'
                    : 'text-text-tertiary hover:text-text-secondary hover:bg-hover-overlay'
                }`}
              >
                <div className={`w-1.5 h-1.5 rounded-full ${
                  session.status === 'completed' ? 'bg-emerald-400' :
                  session.status === 'running' ? 'bg-amber-400' :
                  session.status === 'failed' ? 'bg-red-400' : 'bg-text-tertiary'
                }`} />
                <span className="truncate">{session.title}</span>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Context Menu */}
      <AnimatePresence>
        {contextMenu && (
          <>
            <div className="fixed inset-0 z-40" onClick={() => setContextMenu(null)} />
            <motion.div
              initial={{ opacity: 0, scale: 0.95 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.95 }}
              style={{ left: contextMenu.x, top: contextMenu.y }}
              className="fixed z-50 bg-bg-secondary border border-border-subtle rounded-lg shadow-xl py-1 min-w-[160px]"
            >
              <button
                onClick={() => {
                  setEditingFolder(contextMenu.folderId);
                  setContextMenu(null);
                }}
                className="w-full flex items-center gap-2 px-3 py-2 text-xs text-text-secondary hover:bg-bg-tertiary transition-colors"
              >
                <Edit3 size={12} />
                Rename
              </button>
              <button
                onClick={() => {
                  deleteFolder(contextMenu.folderId);
                  setContextMenu(null);
                }}
                className="w-full flex items-center gap-2 px-3 py-2 text-xs text-red-400 hover:bg-red-400/10 transition-colors"
              >
                <Trash2 size={12} />
                Delete
              </button>
            </motion.div>
          </>
        )}
      </AnimatePresence>
    </div>
  );
};

export default SessionFolders;
