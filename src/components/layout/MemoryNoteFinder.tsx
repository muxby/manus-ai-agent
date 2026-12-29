import {useCallback,useLayoutEffect,useRef,useState,type MouseEvent,type KeyboardEvent} from 'react';
import {composerDrafts,uniqueDraftOwner,type ComposerDraftScope} from '../../lib/composerDrafts';
import {findLocalMemoryNotes,MAX_MEMORY_FINDER_QUERY_UNITS,type LocalMemorySearch,type ReviewedMemoryNote} from '../../lib/localMemoryNoteFinder';
import {useAgentStore} from '../../store/useAgentStore';
import {useWorkspaceIndexStore,type WorkspaceIndexDocument} from '../../store/useWorkspaceIndexStore';
import {useSettingsStore} from '../../store/useSettingsStore';

// The liaison selects only the existing unsent composer note. It cannot
// stage a task grant, mutate note storage, send content or submit a task.
export type ReviewedMemoryPickerOffer=Readonly<{
  current:(note:WorkspaceIndexDocument)=>boolean;
  controlsCurrent:(note:WorkspaceIndexDocument)=>boolean;
  accept:(note:WorkspaceIndexDocument,stillCurrent:()=>boolean,presentationCurrent:()=>boolean)=>boolean;
}>;
export type MemoryFinderPickerLiaison=Readonly<{ready:boolean;revision:string;
  offer:(note:WorkspaceIndexDocument)=>ReviewedMemoryPickerOffer|undefined}>;

type FinderState=Readonly<{
  scope:ComposerDraftScope;
  query:string;
  receipt?:LocalMemorySearch;
  review?:ReviewedMemoryNote;
  reviewIndex?:number;
  reviewControl?:HTMLButtonElement;
  pickerOffer?:ReviewedMemoryPickerOffer;
  notice?:string;
}>;
const button='rounded border border-border-subtle px-2 py-1 hover:text-text-primary disabled:opacity-50';
const matchLabel={title:'Title matched',text:'Note text matched',both:'Title and note text matched'} as const;
const selectLabel='Select this reviewed note for next task';
type SelectionReceipt=Readonly<{expected:FinderState;button:HTMLButtonElement;host:HTMLElement;field:HTMLInputElement;
  preview:HTMLElement;title:HTMLHeadingElement;body:HTMLPreElement;row:HTMLButtonElement;note:WorkspaceIndexDocument}>;

// Full actual control exposure, not an assertion that every glyph of an
// internally scrollable note was read. No focus or scroll setter.
function exposedSelection(element:HTMLElement){
  try{
    const v=window.visualViewport,box=element.getBoundingClientRect();
    if(!element.isConnected||document.hidden||document.visibilityState!=='visible'||!document.hasFocus()||
      document.querySelector('[role="dialog"],[role="alertdialog"],dialog[open]')||
      (v&&(v.scale!==1||v.offsetLeft!==0||v.offsetTop!==0)))return false;
    let l=0,t=0,r=Math.min(innerWidth,v?.width??innerWidth),b=Math.min(innerHeight,v?.height??innerHeight);
    let measuredClipBelow=false;
    for(let node:HTMLElement|null=element,depth=0;node;node=node.parentElement){
      if(++depth>128||node.hidden||node.inert||node.getAttribute('aria-hidden')?.trim().toLowerCase()==='true')return false;
      const css=getComputedStyle(node),q=node.getBoundingClientRect(),x=q.left+node.clientLeft,y=q.top+node.clientTop;
      if(css.display==='none'||css.visibility!=='visible'||Number(css.opacity)!==1||
        [css.filter,css.clipPath,css.getPropertyValue('mask-image'),css.getPropertyValue('-webkit-mask-image')].some(value=>!!value&&value!=='none')||
        css.getPropertyValue('content-visibility')==='hidden')return false;
      const clip=css.getPropertyValue('clip');
      if(clip&&clip!=='auto')return false;
      if(node===element)continue;
      if(![x,y,node.clientWidth,node.clientHeight].every(Number.isFinite))return false;
      const paint=css.getPropertyValue('contain').split(/\s+/).some(value=>['paint','content','strict'].includes(value))||
        css.getPropertyValue('content-visibility')==='auto';
      const clipX=paint||/^(auto|scroll|overlay|hidden|clip)$/.test(css.overflowX);
      const clipY=paint||/^(auto|scroll|overlay|hidden|clip)$/.test(css.overflowY);
      // clientWidth/Height are in layout pixels, while the bounding rect is
      // rendered. A nonclipping ancestor can transform a lower clip too.
      measuredClipBelow ||= clipX||clipY;
      if(measuredClipBelow){
        const zoom=css.getPropertyValue('zoom');
        const unmapped=['transform','translate','rotate','scale','perspective','offset-path']
          .some(property=>{const value=css.getPropertyValue(property);return value!==''&&value!=='none';});
        if(unmapped||(zoom!==''&&zoom!=='1'&&zoom!=='normal'))return false;
      }
      if(clipX){l=Math.max(l,x);r=Math.min(r,x+node.clientWidth);}
      if(clipY){t=Math.max(t,y);b=Math.min(b,y+node.clientHeight);}
    }
    if(![l,t,r,b,box.left,box.top,box.right,box.bottom].every(Number.isFinite)||box.width<=0||box.height<=0||
      box.left<l||box.top<t||box.right>r||box.bottom>b)return false;
    const dx=Math.min(6,box.width/4),dy=Math.min(6,box.height/4);
    const hits=[[box.left+dx,box.top+dy],[box.right-dx,box.top+dy],[box.left+dx,box.bottom-dy],[box.right-dx,box.bottom-dy],
      [(box.left+box.right)/2,(box.top+box.bottom)/2]].every(([x,y])=>{const hit=document.elementFromPoint(x,y);return !!hit&&element.contains(hit);});
    const now=element.getBoundingClientRect();
    return hits&&element.isConnected&&window.visualViewport===v&&now.left===box.left&&now.top===box.top&&now.right===box.right&&now.bottom===box.bottom&&
      !document.hidden&&document.hasFocus();
  }catch{return false;}
}
function actualSessionRecord(state:ReturnType<typeof useAgentStore.getState>,scope:ComposerDraftScope):object|undefined{
  try{
    if(state.view!=='workspace'||typeof scope.owner!=='string'||uniqueDraftOwner(state.currentSessionId,state.sessions)!==scope.owner)return;
    const matches=state.sessions.filter(record=>record?.id===scope.owner);return matches.length===1?matches[0]:undefined;
  }catch{return;}
}

function liveWorkspaceScope(scope:ComposerDraftScope):boolean {
  try{
    const state=useAgentStore.getState();
    return !document.hidden&&state.view==='workspace'&&scope.owner===uniqueDraftOwner(state.currentSessionId,state.sessions)
      &&composerDrafts.isCurrent(scope)&&useAgentStore.getState()===state&&!document.hidden&&composerDrafts.isCurrent(scope);
  }catch{return false;}
}

/** Local lookup and optional explicit selection into the existing unsent
 * note picker. No draft, grant, provider, task or note-store mutation. */
export function MemoryNoteFinder({scope,picker}:{scope:ComposerDraftScope;picker?:MemoryFinderPickerLiaison}){
  const docs=useWorkspaceIndexStore(state=>state.documents);
  const [active,setActive]=useState<FinderState|null>(null),live=useRef<FinderState|null>(null);
  const mounted=useRef(false),trigger=useRef<HTMLButtonElement>(null),panel=useRef<HTMLElement>(null),input=useRef<HTMLInputElement>(null);
  const resultButtons=useRef(new Map<number,HTMLButtonElement>());
  const previewHost=useRef<HTMLElement>(null),previewTitle=useRef<HTMLHeadingElement>(null),previewBody=useRef<HTMLPreElement>(null),selectButton=useRef<HTMLButtonElement>(null);
  const activation=useRef<Readonly<{event:MouseEvent<HTMLButtonElement>['nativeEvent'];receipt:SelectionReceipt}>|null>(null);
  const retire=useCallback(()=>{
    live.current=null;activation.current=null;resultButtons.current.clear();
    if(mounted.current)setActive(null);
  },[]);
  useLayoutEffect(()=>{
    mounted.current=true;
    const offAgent=useAgentStore.subscribe((next,previous)=>{
      if(live.current&&(next.view!==previous.view||next.currentSessionId!==previous.currentSessionId
        ||uniqueDraftOwner(next.currentSessionId,next.sessions)!==uniqueDraftOwner(previous.currentSessionId,previous.sessions)
        ||(live.current.pickerOffer&&actualSessionRecord(next,live.current.scope)!==actualSessionRecord(previous,live.current.scope))))retire();
    });
    const offModel=useSettingsStore.subscribe((next,previous)=>{
      if(live.current?.pickerOffer&&(next.modelConfig!==previous.modelConfig||next.providerAccessPoints!==previous.providerAccessPoints))retire();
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
      mounted.current=false;live.current=null;activation.current=null;resultButtons.current.clear();offAgent();offModel();offDraft();offNotes();
      document.removeEventListener('visibilitychange',hidden);
      window.removeEventListener('pagehide',retire);
    };
  },[retire]);
  // Selection conflicts/chooser changes retire a pending selection, without
  // disturbing the ordinary read-only finder when no offer is open.
  useLayoutEffect(()=>{if(live.current?.pickerOffer)retire();},[picker?.revision,picker?.ready,retire]);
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
    const note=expected.receipt.selection(result,documents);
    const offered=note&&picker?.ready?picker.offer(note):undefined;
    if(!current(expected)||!actualQuery(expected)||!exactResult(control,expected,index)||
      useWorkspaceIndexStore.getState().documents!==documents||!expected.receipt.current(documents)||!current(expected)){
      abandon(expected);return;
    }
    replace(expected,{...expected,review:result,reviewIndex:index,reviewControl:control,pickerOffer:offered});
  };
  const rawSelection=(r:SelectionReceipt)=>{
    const expected=r.expected,preview=expected.review,index=expected.reviewIndex;
    const identity=()=>mounted.current&&live.current===expected&&expected.scope===scope&&panel.current===r.host&&
      input.current===r.field&&previewHost.current===r.preview&&previewTitle.current===r.title&&previewBody.current===r.body&&
      selectButton.current===r.button&&expected.reviewControl===r.row&&index!==undefined&&resultButtons.current.get(index)===r.row;
    try{
      if(!preview||index===undefined||!identity()||!r.host.isConnected||!r.field.isConnected||
        !r.preview.isConnected||!r.title.isConnected||!r.body.isConnected||!r.button.isConnected||!r.host.contains(r.preview)||
        !r.preview.contains(r.title)||!r.preview.contains(r.body)||!r.preview.contains(r.button)||r.button.type!=='button'||
        r.button.disabled||r.button.textContent!==selectLabel||r.preview.getAttribute('aria-label')!=='Reviewed local memory note'||
        r.title.textContent!==preview.title||r.body.textContent!==preview.text||!actualQuery(expected)||!exactResult(r.row,expected,index))return false;
      return [r.title,r.body,r.button].every(exposedSelection)&&identity()&&actualQuery(expected)&&exactResult(r.row,expected,index)&&
        r.title.textContent===preview.title&&r.body.textContent===preview.text&&r.button.textContent===selectLabel&&!r.button.disabled&&identity();
    }catch{return false;}
  };
  const validSelection=(r:SelectionReceipt)=>{
    const expected=r.expected,offer=expected.pickerOffer;
    try{
      if(!offer||!expected.receipt||!expected.review||!rawSelection(r)||!current(expected))return false;
      const documents=useWorkspaceIndexStore.getState().documents;
      if(expected.receipt.selection(expected.review,documents)!==r.note||!offer.current(r.note)||!current(expected)||
        useWorkspaceIndexStore.getState().documents!==documents||expected.receipt.selection(expected.review,documents)!==r.note)return false;
      // Finish on raw presentation and the parent's current unsent controls,
      // never another store accessor after the last exact DOM observation.
      return offer.controlsCurrent(r.note)&&rawSelection(r)&&offer.controlsCurrent(r.note)&&rawSelection(r);
    }catch{return false;}
  };
  const captureSelection=(event:MouseEvent<HTMLButtonElement>,expected:FinderState)=>{
    activation.current=null;
    if(!trusted(event)||event.currentTarget!==selectButton.current||!(event.target instanceof Node)||!event.currentTarget.contains(event.target)||
      !expected.pickerOffer||!expected.receipt||!expected.review||!expected.reviewControl||!current(expected))return;
    const host=panel.current,field=input.current,preview=previewHost.current,title=previewTitle.current,body=previewBody.current;
    if(!host||!field||!preview||!title||!body)return;
    const note=expected.receipt.selection(expected.review,useWorkspaceIndexStore.getState().documents);
    if(!note){abandon(expected);return;}
    const receipt=Object.freeze({expected,button:event.currentTarget,host,field,preview,title,body,row:expected.reviewControl,note});
    if(validSelection(receipt))activation.current=Object.freeze({event:event.nativeEvent,receipt});
    else if(!expected.pickerOffer.current(note)||!current(expected))abandon(expected);
  };
  const chooseSelection=(event:MouseEvent<HTMLButtonElement>,expected:FinderState)=>{
    const accepted=activation.current;activation.current=null;
    if(!accepted||accepted.event!==event.nativeEvent||accepted.receipt.expected!==expected||accepted.receipt.button!==event.currentTarget||
      !trusted(event)||!(event.target instanceof Node)||!event.currentTarget.contains(event.target))return;
    const r=accepted.receipt;
    if(!validSelection(r)||!expected.pickerOffer?.accept(r.note,()=>validSelection(r),()=>rawSelection(r))){abandon(expected);return;}
    // Only the existing controlled unsent note selection changed. Everything
    // about normal Send, per-task staging and read approval stays separate.
    abandon(expected);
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
      {preview&&<section ref={previewHost} aria-label="Reviewed local memory note" className="space-y-2 rounded border border-border-subtle p-2">
        <h4 ref={previewTitle} className="break-words font-semibold text-text-secondary">{preview.title}</h4>
        <pre ref={previewBody} className="max-h-40 overflow-y-auto overscroll-contain whitespace-pre-wrap break-words text-xs text-text-primary">{preview.text}</pre>
        <p>This is a local preview only. A selection is not read permission. Rename duplicate titles in Memory & Storage before selecting.</p>
        {visible.pickerOffer&&picker?.ready?<>
          <p>Keep this exact preview and Select control fully in view. This only selects the note in the existing composer picker; Send and one-time model access approval are separate.</p>
          <button ref={selectButton} type="button" className={button} onClickCapture={event=>captureSelection(event,visible)}
            onClick={event=>chooseSelection(event,visible)}>{selectLabel}</button>
        </>:<p>To select directly from a fresh review, use an existing conversation with Ollama and no selected note or attachment. Otherwise use the existing picker separately.</p>}
        <button type="button" className={button} onClick={event=>{
          if(localAction(event,visible)&&actualQuery(visible))replace(visible,{...visible,review:undefined,reviewIndex:undefined,reviewControl:undefined,pickerOffer:undefined});
        }}>Close note preview</button>
      </section>}
    </section>}
  </div>;
}
