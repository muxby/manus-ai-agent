import { afterEach, describe, expect, it, vi } from 'vitest';
import { getWorkspace, revokeWorkspace, selectWorkspace, subscribeWorkspace } from '../../src/tools/workspace';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { filterWorkspaceNames, WorkspaceEligibleFiles } from '../../src/components/layout/WorkspaceEligibleFiles';
import {workspaceCountDraftObjective,workspaceCountPreference,sameWorkspaceCountPreference} from '../../src/lib/workspaceCountDraft';
import {requestedWorkspaceLiteralCount} from '../../src/agent-core/workspaceLiteralCount';

const session='workspace-eligible-names-fixture';
const other='workspace-eligible-names-other';
function selected(relativePath:string,text='SYNTHETIC_DO_NOT_READ') {
  const file=new File([text],relativePath.split('/').at(-1)!,{type:'text/plain'});
  Object.defineProperty(file,'webkitRelativePath',{value:relativePath});
  return file;
}
afterEach(()=>{revokeWorkspace(session);revokeWorkspace(other);vi.restoreAllMocks();});

describe('selected workspace names are local metadata only',()=>{
  it('does not render even relative name metadata until the user expands the panel',()=>{
    const markup=renderToStaticMarkup(createElement(WorkspaceEligibleFiles,{paths:['synthetic-private-name.txt'],draft:{
      scope:{owner:session,generation:0},grantId:'fixture',revision:'0',ready:false,current:()=>false,controlsCurrent:()=>false,
    }}));
    expect(markup).toContain('View eligible files');
    expect(markup).toContain('aria-expanded="false"');
    expect(markup).not.toContain('synthetic-private-name.txt');
    expect(markup).not.toContain('Filter relative paths');
  });

  it('sorts and filters exact eligible relative paths without touching File contents or methods',()=>{
    const files=[
      selected('root/notes/résumé 2.TXT'),selected('root/اردو/100%.txt'),
      selected('root/A.txt'),selected('root/nested/A.txt'),selected('root/.hidden/notes.txt'),
      selected('root/credentials.txt'),selected('root/vendor/dep.ts'),
      selected('root/unknown.png'),selected('root/large.txt','x'.repeat(65537)),
    ];
    const spies=files.flatMap(file=>[
      vi.spyOn(file,'arrayBuffer'),vi.spyOn(file,'text'),vi.spyOn(file,'stream'),vi.spyOn(file,'slice'),
    ]);
    const grant=selectWorkspace(session,files);
    const names=[...grant.files.keys()];
    const original=names.slice();
    expect(filterWorkspaceNames(names,'')).toEqual(['A.txt','nested/A.txt','notes/résumé 2.TXT','اردو/100%.txt']);
    expect(filterWorkspaceNames(names,'RÉSUMÉ')).toEqual(['notes/résumé 2.TXT']);
    expect(filterWorkspaceNames(names,'اردو')).toEqual(['اردو/100%.txt']);
    expect(filterWorkspaceNames(names,'A.txt')).toEqual(['A.txt','nested/A.txt']);
    expect(filterWorkspaceNames(names,'[missing]')).toEqual([]);
    expect(filterWorkspaceNames(names,'SYNTHETIC_DO_NOT_READ')).toEqual([]);
    expect(names).toEqual(original);
    expect(spies.every(spy=>spy.mock.calls.length===0)).toBe(true);
  });

  it('reads no grant for a different session and observes same-name replacement and revoke',()=>{
    const updates:Array<string|undefined>=[];
    const unsub=subscribeWorkspace(()=>updates.push(getWorkspace(session)?.id));
    try{
      const original=selectWorkspace(session,[selected('root/notes.txt')]);
      expect(getWorkspace(other)).toBeUndefined();
      const next=selectWorkspace(session,[selected('root/notes.txt')]);
      expect(next.id).not.toBe(original.id);
      expect(filterWorkspaceNames([...next.files.keys()],'')).toEqual(['notes.txt']);
      const replacement=selectWorkspace(other,[selected('different/other.txt')]);
      expect(getWorkspace(session)).toBeUndefined();
      expect(filterWorkspaceNames([...replacement.files.keys()],'')).toEqual(['other.txt']);
      revokeWorkspace(other);
      expect(getWorkspace(other)).toBeUndefined();
      expect(updates).toEqual([original.id,next.id,undefined,undefined]);
    }finally{unsub();}
  });
});

describe('exact matching-line count local draft template',()=>{
  it('only produces the existing closed JSON objective with the exact untrimmed path and literal',()=>{
    for(const [path,literal] of [
      ['notes/résumé 2.TXT',' orchard "one" '],
      ['اردو/100%.txt','زرد'],
      ['notes/"quoted".txt','No tools.'],
      ['a.txt','é'.repeat(128)],
      ['a.txt','🌱'.repeat(64)],
    ]){
      const objective=workspaceCountDraftObjective(path,literal);
      expect(objective).toBe('Use Workspace.findLiteralLines with arguments: '+JSON.stringify({path,literal})+'. Reply with only the exact matching-line count.');
      expect(requestedWorkspaceLiteralCount(objective!)).toEqual({path,literal});
    }
  });
  it('refuses ambiguous, hidden, oversized, whitespace or non-relative arguments without a looser fallback',()=>{
    for(const path of ['/a.txt','a//b.txt','../a.txt','.hidden/a.txt','a\\b.txt','C:a.txt','a\u200b.txt','x'.repeat(513)])
      expect(workspaceCountDraftObjective(path,'x')).toBeUndefined();
    for(const literal of ['', ' ', 'a\nline','a\u200b','a'.repeat(129),'界'.repeat(86),'🌱'.repeat(65),null])
      expect(workspaceCountDraftObjective('a.txt',literal)).toBeUndefined();
  });
  it('recognizes only the current valid configured loopback preference, without a probe or other recipient',()=>{
    const expected={model:'fixture:latest',endpoint:'http://127.0.0.1:11999'};
    expect(workspaceCountPreference('ollama','fixture:latest','http://127.0.0.1:11999',undefined)).toEqual(expected);
    expect(sameWorkspaceCountPreference(expected,workspaceCountPreference('ollama','local:fixture:latest','http://127.0.0.1:11999',undefined))).toBe(true);
    expect(workspaceCountPreference('openai','fixture:latest','http://127.0.0.1:11999',undefined)).toBeUndefined();
    expect(workspaceCountPreference('ollama','fixture:cloud','http://127.0.0.1:11999',undefined)).toBeUndefined();
    expect(workspaceCountPreference('ollama','fixture:latest','https://example.com',undefined)).toBeUndefined();
    expect(workspaceCountPreference('ollama','fixture:latest',undefined,'http://127.0.0.1:11999')).toBeUndefined();
    expect(sameWorkspaceCountPreference(expected,workspaceCountPreference('ollama','other','http://127.0.0.1:11999',undefined))).toBe(false);
  });
});
