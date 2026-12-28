import {useCallback,useLayoutEffect,useRef,useState,type MouseEvent,type KeyboardEvent} from 'react';
import {composerDrafts,uniqueDraftOwner,type ComposerDraftScope} from '../../lib/composerDrafts';
import {findLocalMemoryNotes,MAX_MEMORY_FINDER_QUERY_UNITS,type LocalMemorySearch,type ReviewedMemoryNote} from '../../lib/localMemoryNoteFinder';
import {useAgentStore} from '../../store/useAgentStore';
import {useWorkspaceIndexStore} from '../../store/useWorkspaceIndexStore';

type FinderState=Readonly<{
  scope:ComposerDraftScope;
  query:string;
  receipt?:LocalMemorySearch;
  review?:ReviewedMemoryNote;
  notice?:string;
}>;
const button='rounded border border-border-subtle px-2 py-1 hover:text-text-primary disabled:opacity-50';
const matchLabel={title:'Title matched',text:'Note text matched',both:'Title and note text matched'} as const;

function liveWorkspaceScope(scope:ComposerDraftScope):boolean {
  try{
    const state=useAgentStore.getState();
    return !document.hidden&&state.view==='workspace'&&scope.owner===uniqueDraftOwner(state.currentSessionId,state.sessions)
      &&composerDrafts.isCurrent(scope)&&useAgentStore.getState()===state&&!document.hidden&&composerDrafts.isCurrent(scope);
  }catch{return false;}
}

/** A local chooser aid only. Deliberately no attachment, draft, provider,
 * clipboard, task, permission or note-store mutation callback. */
export function MemoryNoteFinder({scope}:{scope:ComposerDraftScope}){
  const docs=useWorkspaceIndexStore(state=>state.documents);
  const [active,setActive]=useState<FinderState|null>(null),live=useRef<FinderState|null>(null);
  const mounted=useRef(false),trigger=useRef<HTMLButtonElement>(null),panel=useRef<HTMLElement>(null),input=useRef<HTMLInputElement>(null);
  const resultButtons=useRef(new Map<number,HTMLButtonElement>());
  const retire=useCallback(()=>{
    live.current=null;resultButtons.current.clear();
    if(mounted.current)setActive(null);
  },[]);
  useLayoutEffect(()=>{
    mounted.current=true;
    const offAgent=useAgentStore.subscribe((next,previous)=>{
      if(live.current&&(next.view!==previous.view||next.currentSessionId!==previous.currentSessionId
        ||uniqueDraftOwner(next.currentSessionId,next.sessions)!==uniqueDraftOwner(previous.currentSessionId,previous.sessions)))retire();
    });
    const offDraft=composerDrafts.subscribe(()=>{
      if(live.current&&!composerDrafts.isCurrent(live.current.scope))retire();
    });
    const offNotes=useWorkspaceIndexStore.subscribe((next,previous)=>{
      const active=live.current;
      if(!active)return;
      // The ordinary store replaces its collection. Even a notification
      // carrying the same array must retire a changed exact receipt.
      if((next.documents!==previous.documents||(active.receipt&&!active.receipt.current(next.documents)))
        &&live.current===active)retire();
    });
    const hidden=()=>{if(document.hidden)retire();};
    document.addEventListener('visibilitychange',hidden);
    window.addEventListener('pagehide',retire);
    return ()=>{
      mounted.current=false;live.current=null;resultButtons.current.clear();offAgent();offDraft();offNotes();
      document.removeEventListener('visibilitychange',hidden);
      window.removeEventListener('pagehide',retire);
    };
  },[retire]);
  const current=(expected:FinderState)=>mounted.current&&live.current===expected
    &&expected.scope===scope&&liveWorkspaceScope(expected.scope)&&live.current===expected;
  const replace=(expected:FinderState,next:FinderState)=>{
    if(!current(expected))return false;
    const frozen=Object.freeze(next);live.current=frozen;setActive(frozen);return true;
  };
  const trusted=(event:MouseEvent<HTMLButtonElement>)=>event.nativeEvent.isTrusted&&event.currentTarget.isConnected;
  const localAction=(event:MouseEvent<HTMLButtonElement>,expected:FinderState)=>{
    const host=panel.current;
    return trusted(event)&&current(expected)&&!!host?.isConnected&&host.contains(event.currentTarget)&&panel.current===host;
  };
  const abandon=(expected:FinderState)=>{if(live.current===expected)retire();};
  const actualQuery=(expected:FinderState)=>{
    const field=input.current,host=panel.current;
    return !!field?.isConnected&&!!host?.isConnected&&host.contains(field)&&field.type==='search'
      &&field.value===expected.query&&input.current===field&&panel.current===host;
  };
  const rowLabel=(index:number,title:string)=>'Review memory result '+(index+1)+': '+title;
  const exactResult=(control:HTMLButtonElement,expected:FinderState,index:number)=>{
    const row=expected.receipt?.rows[index],host=panel.current;
    if(!row||!host?.isConnected||!control.isConnected||!host.contains(control)
      ||resultButtons.current.get(index)!==control||control.getAttribute('aria-label')!==rowLabel(index,row.title)
      ||control.children.length!==2||control.textContent!==row.title+matchLabel[row.match])return false;
    const [title,location]=Array.from(control.children);
    return title.tagName==='SPAN'&&location.tagName==='SPAN'&&title.textContent===row.title
      &&location.textContent===matchLabel[row.match]&&resultButtons.current.get(index)===control&&panel.current===host;
  };
  const toggle=(event:MouseEvent<HTMLButtonElement>)=>{
    if(!trusted(event)||event.currentTarget!==trigger.current||!mounted.current||!liveWorkspaceScope(scope))return;
    if(live.current){retire();return;}
    const next=Object.freeze({scope,query:''});
    live.current=next;setActive(next);
  };
  const search=(event:MouseEvent<HTMLButtonElement>,expected:FinderState)=>{
    if(!localAction(event,expected))return;
    if(!actualQuery(expected)){abandon(expected);return;}
    const documents=useWorkspaceIndexStore.getState().documents;
    const result=findLocalMemoryNotes(documents,expected.query);
    if(!current(expected)||!actualQuery(expected)||useWorkspaceIndexStore.getState().documents!==documents){abandon(expected);return;}
    if(result.kind==='ok'){
      if(!result.receipt.current(documents)||!current(expected)||!actualQuery(expected)){abandon(expected);return;}
      replace(expected,{scope,query:expected.query,receipt:result.receipt});
    }else{
      replace(expected,{scope,query:expected.query,notice:result.kind==='invalid-query'
        ?'Enter a nonempty plain literal phrase within the search limit.'
        :'The saved note collection is too large, malformed or ambiguous for this local search.'});
    }
  };
  const review=(event:MouseEvent<HTMLButtonElement>,expected:FinderState,index:number)=>{
    if(!localAction(event,expected)||!expected.receipt)return;
    const control=event.currentTarget;
    if(!actualQuery(expected)||!exactResult(control,expected,index)||!current(expected)){abandon(expected);return;}
    const documents=useWorkspaceIndexStore.getState().documents;
    const result=expected.receipt.review(index,documents);
    if(!result||!current(expected)||!actualQuery(expected)||!exactResult(control,expected,index)
      ||!current(expected)||useWorkspaceIndexStore.getState().documents!==documents){abandon(expected);return;}
    replace(expected,{...expected,review:result});
  };
  const visible=active&&current(active)?active:null;
  const receipt=visible?.receipt&&visible.receipt.current(docs)&&current(visible)?visible.receipt:undefined;
  const preview=receipt&&visible?.review;
  const escape=(event:KeyboardEvent<HTMLElement>,expected:FinderState)=>{
    if(event.key!=='Escape'||!event.nativeEvent.isTrusted||!current(expected))return;
    event.preventDefault();event.stopPropagation();retire();
    if(liveWorkspaceScope(expected.scope))trigger.current?.focus({preventScroll:true});
  };
  return <div className={visible?'basis-full min-w-0 space-y-2':'min-w-0'}>
    <button ref={trigger} type="button" className={button} aria-expanded={!!visible}
      disabled={!composerDrafts.isCurrent(scope)} onClick={toggle}>
      {visible?'Close memory note finder':'Find saved memory notes'}
    </button>
    {visible&&<section ref={panel} aria-label="Local memory note finder" onKeyDown={event=>escape(event,visible)}
      className="w-full min-w-0 space-y-2 rounded-lg border border-border-subtle bg-bg-primary/70 p-2">
      <p>Find an eligible manual note by its literal phrase, ignoring case and outer whitespace. Local profile only. No AI, automatic selection or task access.</p>
      <label className="flex min-w-0 flex-wrap items-center gap-2">Literal phrase
        <input ref={input} type="search" maxLength={MAX_MEMORY_FINDER_QUERY_UNITS} value={visible.query}
          className="min-w-0 flex-1 rounded border border-border-subtle bg-bg-primary px-2 py-1 text-text-primary"
          onChange={event=>{
            if(event.currentTarget!==input.current||!current(visible))return;
            if(event.currentTarget.value.length>MAX_MEMORY_FINDER_QUERY_UNITS){retire();return;}
            replace(visible,{scope,query:event.currentTarget.value});
          }}/>
      </label>
      <button type="button" className={button} disabled={!visible.query.trim()} onClick={event=>search(event,visible)}>Search local notes</button>
      {visible.notice&&<p role="status">{visible.notice}</p>}
      {visible.receipt&&!receipt&&<p role="status">Saved notes changed. Search again to review them.</p>}
      {receipt&&<>
        <p role="status">{receipt.rows.length} of {receipt.eligibleCount} eligible notes matched.{receipt.excludedCount>0?' Some saved notes are not eligible; edit them in Memory & Storage.':''}</p>
        {receipt.rows.length===0?<p>No literal matches.</p>:<ul className="max-h-40 space-y-1 overflow-y-auto overscroll-contain rounded border border-border-subtle p-1">
          {receipt.rows.map((row,index)=><li key={index}>
            <button type="button" aria-label={rowLabel(index,row.title)}
              ref={control=>{if(control)resultButtons.current.set(index,control);else resultButtons.current.delete(index);}}
              className="w-full min-w-0 rounded px-2 py-1 text-left hover:bg-hover-overlay"
              onClick={event=>review(event,visible,index)}>
              <span className="block break-words font-medium text-text-secondary">{row.title}</span><span>{matchLabel[row.match]}</span>
            </button>
          </li>)}
        </ul>}
      </>}
      {preview&&<section aria-label="Reviewed local memory note" className="space-y-2 rounded border border-border-subtle p-2">
        <h4 className="break-words font-semibold text-text-secondary">{preview.title}</h4>
        <pre className="max-h-40 overflow-y-auto overscroll-contain whitespace-pre-wrap break-words text-xs text-text-primary">{preview.text}</pre>
        <p>This is a local preview only. Select the intended note in the existing picker separately; model access still requires approval. Rename duplicate titles in Memory & Storage before selecting.</p>
        <button type="button" className={button} onClick={event=>{
          if(localAction(event,visible)&&actualQuery(visible))replace(visible,{...visible,review:undefined});
        }}>Close note preview</button>
      </section>}
    </section>}
  </div>;
}
