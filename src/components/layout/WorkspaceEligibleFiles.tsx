import { useState } from 'react';

// The caller supplies only the already-selected grant's relative path keys.
// This local filter never sees File objects, contents, absolute OS paths,
// tool contexts, recipients, or a task. Preserve the displayed strings exactly.
export function filterWorkspaceNames(paths: readonly string[], filter: string): string[] {
  const needle = filter.slice(0, 512).toLowerCase();
  return paths.filter(path => path.toLowerCase().includes(needle)).sort();
}

export function WorkspaceEligibleFiles({paths}:{paths:readonly string[]}) {
  const [open,setOpen]=useState(false);
  const [filter,setFilter]=useState('');
  const matches=open?filterWorkspaceNames(paths,filter):[];
  return (
    <div className={`flex min-w-0 flex-wrap items-center gap-2 ${open?'basis-full':''}`}>
      <button type="button" aria-expanded={open} className="rounded border border-border-subtle px-2 py-1 hover:text-text-primary"
        onClick={()=>{setOpen(!open);setFilter('');}}>
        {open?'Hide eligible files':'View eligible files'}
      </button>
      {open&&(
        <section aria-label="Eligible workspace file names" className="w-full min-w-0 space-y-2 rounded-lg border border-border-subtle bg-bg-primary/70 p-2">
          <p>Relative file names only. Contents are not read here. This panel grants no model access; normal Send and workspace permission rules still apply.</p>
          <label className="flex min-w-0 flex-wrap items-center gap-2">Filter relative paths
            <input type="search" maxLength={512} value={filter} onChange={event=>setFilter(event.currentTarget.value)}
              className="min-w-0 flex-1 rounded border border-border-subtle bg-bg-primary px-2 py-1 text-text-primary"/>
          </label>
          <p role="status">{matches.length} of {paths.length} eligible files</p>
          {matches.length===0?<p>No matching relative names.</p>:(
            <ul className="max-h-40 space-y-1 overflow-y-auto rounded border border-border-subtle p-2">
              {matches.map(path=><li key={path}><bdi className="select-text whitespace-pre-wrap break-all font-mono text-xs text-text-secondary">{path}</bdi></li>)}
            </ul>
          )}
        </section>
      )}
    </div>
  );
}
