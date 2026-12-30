import React, { useState } from 'react';
import { SessionDigestSettings } from './SessionDigestSettings';
import { SettingsSection, SettingRow, useSettingsFilter } from './SharedUI';
import { MAX_MEMORY_NOTES, MAX_MEMORY_NOTE_BYTES, MAX_MEMORY_TITLE_BYTES, memoryTextBytes, useWorkspaceIndexStore } from '../../store/useWorkspaceIndexStore';
import { eligibleMemoryNote } from '../../tools/memoryNotes';

const field = 'w-full min-w-0 rounded-lg border border-border-subtle bg-bg-secondary px-3 py-2 text-sm text-text-primary outline-none focus:border-accent-purple/40';
const button = 'rounded-lg border border-border-subtle bg-bg-tertiary px-3 py-2 text-sm text-text-secondary hover:border-accent-purple/30 disabled:opacity-40';

export const MemoryStorageSettings: React.FC<{ searchQuery: string }> = ({ searchQuery }) => {
  const matches = useSettingsFilter([
    {id:'storage', text:'Local memory storage notes bytes profile search index disk usage database vector'},
    {id:'recall', text:'Session recall local digest older chat retention delete latent semantic memory'},
    {id:'notes', text:'Manual memory notes add edit delete remove saved local text'}
  ], searchQuery);
  const {documents,saveMemoryNote,removeMemoryNote} = useWorkspaceIndexStore();
  const notes = documents.filter(document => document.source === 'memory');
  const bytes = notes.reduce((total, note) => total + memoryTextBytes(note.title) + memoryTextBytes(note.content), 0);
  const indexedCount = documents.length - notes.length;
  const [editing, setEditing] = useState<string>();
  const [title,setTitle] = useState('');
  const [content,setContent] = useState('');
  const [deleting,setDeleting] = useState<string>();
  const [status,setStatus] = useState('');
  const reset = () => {setEditing(undefined);setTitle('');setContent('');};
  const save = () => {
    try {
      saveMemoryNote(title,content,editing);
      reset();setStatus(editing ? 'Memory note updated.' : 'Memory note added.');
    } catch (error) {setStatus(error instanceof Error ? error.message : 'Could not save the memory note.');}
  };
  return (
    <SettingsSection title="Memory & Storage" isVisible={matches.size>0}>
      <SettingRow title="Saved memory notes" description="Actual count and UTF-8 size of titles and note text in this app profile; not disk space or database size."
        isMatch={matches.has('storage')} searchQuery={searchQuery}>
        <div className="text-right text-sm text-text-secondary">
          <div>{notes.length} {notes.length===1?'note':'notes'} · {bytes.toLocaleString('en-US')} bytes</div>
          <div className="text-xs text-text-tertiary">{indexedCount} other saved search {indexedCount===1?'record':'records'}</div>
        </div>
      </SettingRow>
      {matches.has('storage') && <p className="rounded-lg border border-border-subtle p-3 text-xs text-text-tertiary">
        Physical disk, vector databases, model caches and artifacts are not measured or managed here.
        Manual memory notes remain separate from session recall.
      </p>}
      {matches.has('recall') && <SessionDigestSettings />}
      {matches.has('notes') && <div role="group" aria-label="Manage manual memory notes" className="space-y-3 rounded-lg border border-border-subtle p-4">
        <h3 className="font-semibold text-sm text-text-primary">Manual memory notes</h3>
        <p className="text-xs text-text-tertiary leading-relaxed">
          Notes are stored in this local app or browser profile, shared across its sessions, and searchable in Operations Center.
          They are not encrypted here or included in saved chat exports unless you share their text in a task.
          Attach an eligible note explicitly from the composer to make it available to a selected local Ollama model after one-time approval. Session recall never automatically reads these manual notes.
          A locally saved note may not meet attachment rules: the title and text must be nonempty, within the byte limits below, and free of disallowed control or formatting characters and invalid Unicode.
          Do not put passwords or other secrets here. Removing a note is not secure erasure.
        </p>
        <label className="block space-y-1 text-xs text-text-secondary">Memory title
          <input className={field} value={title} onChange={event=>setTitle(event.target.value)} />
        </label>
        <label className="block space-y-1 text-xs text-text-secondary">Memory text
          <textarea className={field} value={content} rows={4} onChange={event=>setContent(event.target.value)} />
        </label>
        <p className="text-xs text-text-tertiary">{memoryTextBytes(title)} / {MAX_MEMORY_TITLE_BYTES} title bytes · {memoryTextBytes(content)} / {MAX_MEMORY_NOTE_BYTES} note bytes · Note limit: {MAX_MEMORY_NOTES}.</p>
        <div className="flex flex-wrap gap-2">
          <button type="button" className={button} disabled={!content.trim()} onClick={save}>{editing?'Save changes':'Add memory note'}</button>
          {editing && <button type="button" className={button} onClick={()=>{reset();setStatus('Edit cancelled.');}}>Cancel edit</button>}
        </div>
        {status && <p role="status" className="text-xs text-text-secondary">{status}</p>}
        {notes.length===0 && <p className="text-sm text-text-tertiary">No manual memory notes saved.</p>}
        <div className="space-y-3">
          {notes.map(note=><article key={note.id} aria-label={note.title} className="space-y-2 rounded-lg border border-border-subtle bg-bg-secondary/50 p-3">
            <h4 className="break-words text-sm font-semibold text-text-primary">{note.title}</h4>
            <p className="whitespace-pre-wrap break-words text-xs text-text-secondary">{note.content}</p>
            <p className="text-xs text-text-tertiary">
              {eligibleMemoryNote(note) ? 'Eligible for task attachment (selection and approval still required).'
                : 'Saved locally · not eligible for task attachment. Edit the title or text to meet attachment requirements.'}
            </p>
            <div className="flex flex-wrap gap-2">
              <button type="button" className={button} onClick={()=>{setDeleting(undefined);setEditing(note.id);setTitle(note.title);setContent(note.content);setStatus('Editing selected memory note.');}}>Edit</button>
              <button type="button" className={button} onClick={()=>setDeleting(note.id)}>Remove</button>
            </div>
            {deleting===note.id && <div className="space-y-2 rounded-lg border border-red-500/30 p-2">
              <p className="text-xs text-text-secondary">Remove this note from the local profile?</p>
              <div className="flex gap-2">
                <button type="button" className={button} onClick={()=>{
                  try {removeMemoryNote(note.id);if(editing===note.id)reset();setDeleting(undefined);setStatus('Memory note removed.');}
                  catch {setStatus('Could not remove the memory note.');}
                }}>Confirm removal</button>
                <button type="button" className={button} onClick={()=>setDeleting(undefined)}>Keep note</button>
              </div>
            </div>}
          </article>)}
        </div>
      </div>}
    </SettingsSection>
  );
};
