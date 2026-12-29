import {useCallback,useLayoutEffect,useRef,useState,useSyncExternalStore,type MouseEvent} from 'react';
import {composerDrafts,EMPTY_COMPOSER_DRAFT,uniqueDraftOwner,type ComposerDraftScope,type ComposerDraftSnapshot} from '../../lib/composerDrafts';
import {getWorkspace,subscribeWorkspace} from '../../tools/workspace';
import {useAgentStore} from '../../store/useAgentStore';
import {useSettingsStore} from '../../store/useSettingsStore';
import {MAX_WORKSPACE_COUNT_LITERAL_UNITS,workspaceCountDraftObjective,workspaceCountDraftProblem,workspaceCountDraftNeedsEmpty,
  workspaceCountPreference,sameWorkspaceCountPreference,type WorkspaceCountPreference} from '../../lib/workspaceCountDraft';

// The list and filter use only eligible relative path keys. The separate
// draft action checks a current grant's identity and key membership, never
// obtains a File object, reads bytes or invokes a workspace tool.
export function filterWorkspaceNames(paths: readonly string[], filter: string): string[] {
  const needle = filter.slice(0, 512).toLowerCase();
  return paths.filter(path => path.toLowerCase().includes(needle)).sort();
}
export type WorkspaceCountDraftLiaison=Readonly<{scope:ComposerDraftScope;grantId:string;revision:string;ready:boolean;
  current:()=>boolean;controlsCurrent:()=>boolean}>;
type Grant=NonNullable<ReturnType<typeof getWorkspace>>;
type Binding=Readonly<{path:string;scope:ComposerDraftScope;grant:Grant;files:Grant['files'];grantId:string;owner:object;
  revision:string;epoch:number;parentCurrent:()=>boolean;parentControlsCurrent:()=>boolean;filter:string;
  workspace:Element;host:HTMLElement;row:HTMLButtonElement;expected:ComposerDraftSnapshot;
  preference:WorkspaceCountPreference;controller:AbortController}>;
type Stage=Readonly<{binding:Binding;literal:string;review?:Readonly<{text:string}>}>;
type Capture=Readonly<{event:MouseEvent<HTMLButtonElement>['nativeEvent'];kind:'choose';binding:Binding}>
  |Readonly<{event:MouseEvent<HTMLButtonElement>['nativeEvent'];kind:'review'|'fill';stage:Stage;button:HTMLButtonElement}>;
const action='rounded border border-border-subtle px-2 py-1 hover:text-text-primary disabled:opacity-50';
const reviewLabel='Review exact count draft',fillLabel='Fill reviewed count draft';
const stale='The workspace count selection or draft changed. Choose the file again. Nothing was added.';
const rowLabel=(path:string)=>'Prepare matching-line count for '+path;
type AgentState=ReturnType<typeof useAgentStore.getState>;
type SettingsState=ReturnType<typeof useSettingsStore.getState>;
const preferenceFor=(state:SettingsState)=>workspaceCountPreference(state.modelConfig?.provider,state.modelConfig?.model,
  state.providerAccessPoints?.ollama,state.modelConfig?.baseUrl);
function ownerAt(state:AgentState,scope:ComposerDraftScope):object|undefined{
  try{
    if(state.view!=='workspace'||typeof scope.owner!=='string'||
      uniqueDraftOwner(state.currentSessionId,state.sessions)!==scope.owner)return;
    const matches=state.sessions.filter(record=>record?.id===scope.owner);
    return matches.length===1?matches[0]:undefined;
  }catch{return;}
}

function drawn(host:HTMLElement,element:HTMLElement|null):boolean{
  try{
    if(!element?.isConnected||!host.isConnected||!host.contains(element))return false;
    for(let el:HTMLElement|null=element,depth=0;el;el=el.parentElement){
      if(++depth>128||el.hidden||el.inert||el.getAttribute('aria-hidden')==='true')return false;
      const css=getComputedStyle(el),mask=css.getPropertyValue('mask-image'),webkitMask=css.getPropertyValue('-webkit-mask-image');
      if(css.display==='none'||css.visibility!=='visible'||Number(css.opacity)!==1||
        [css.filter,css.clipPath,mask,webkitMask].some(value=>!!value&&value!=='none'))return false;
    }
    const rect=element.getBoundingClientRect();
    return rect.width>0&&rect.height>0&&[rect.left,rect.top,rect.right,rect.bottom].every(Number.isFinite);
  }catch{return false;}
}
function exposed(host:HTMLElement,element:HTMLElement|null):boolean{
  try{
    if(!element||!drawn(host,element)||document.hidden||document.visibilityState!=='visible'||!document.hasFocus()||
      document.querySelector('[role="dialog"],[role="alertdialog"],dialog[open]'))return false;
    const viewport=window.visualViewport,box=element.getBoundingClientRect();
    if(viewport&&(viewport.scale!==1||viewport.offsetLeft!==0||viewport.offsetTop!==0))return false;
    const width=Math.min(innerWidth,viewport?.width??innerWidth),height=Math.min(innerHeight,viewport?.height??innerHeight);
    let l=0,t=0,r=width,b=height;
    for(let el=element.parentElement,depth=0;el;el=el.parentElement){
      if(++depth>128)return false;
      const css=getComputedStyle(el),rect=el.getBoundingClientRect(),x=rect.left+el.clientLeft,y=rect.top+el.clientTop;
      if(/^(auto|scroll|overlay|hidden|clip)$/.test(css.overflowX)){l=Math.max(l,x);r=Math.min(r,x+el.clientWidth);}
      if(/^(auto|scroll|overlay|hidden|clip)$/.test(css.overflowY)){t=Math.max(t,y);b=Math.min(b,y+el.clientHeight);}
    }
    if(box.left<l||box.top<t||box.right>r||box.bottom>b)return false;
    l=Math.max(l,box.left);t=Math.max(t,box.top);r=Math.min(r,box.right);b=Math.min(b,box.bottom);
    if(![l,t,r,b].every(Number.isFinite)||r<=l||b<=t)return false;
    const cx=(l+r)/2,cy=(t+b)/2,dx=Math.min(6,(r-l)/4),dy=Math.min(6,(b-t)/4);
    const points=[[cx,cy],[l+dx,t+dy],[r-dx,t+dy],[l+dx,b-dy],[r-dx,b-dy]];
    const hit=points.every(([x,y])=>{const node=document.elementFromPoint(x,y);return !!node&&element.contains(node);});
    const after=element.getBoundingClientRect();
    return hit&&drawn(host,element)&&window.visualViewport===viewport&&after.left===box.left&&after.top===box.top&&
      after.right===box.right&&after.bottom===box.bottom&&!document.hidden&&document.hasFocus();
  }catch{return false;}
}

export function WorkspaceEligibleFiles({paths,draft}:{paths:readonly string[];draft:WorkspaceCountDraftLiaison}){
  const [open,setOpen]=useState(false),openRef=useRef(false);
  const [filter,setFilter]=useState(''),filterRef=useRef('');
  const [stage,setStage]=useState<Stage|null>(null),live=useRef<Stage|null>(null);
  const [notice,setNotice]=useState('');
  const capture=useRef<Capture|null>(null),committing=useRef<Binding|null>(null),mounted=useRef(false),lifecycle=useRef(0);
  const panel=useRef<HTMLElement>(null),query=useRef<HTMLInputElement>(null),literal=useRef<HTMLInputElement>(null);
  const stagePanel=useRef<HTMLElement>(null),selectedPath=useRef<HTMLElement>(null);
  const rows=useRef(new Map<string,HTMLButtonElement>());
  const reviewButton=useRef<HTMLButtonElement>(null),fillButton=useRef<HTMLButtonElement>(null),preview=useRef<HTMLTextAreaElement>(null);
  const snapshot=useSyncExternalStore(composerDrafts.subscribe,()=>composerDrafts.snapshot(draft.scope),()=>EMPTY_COMPOSER_DRAFT);
  const modelConfig=useSettingsStore(state=>state.modelConfig),accessPoint=useSettingsStore(state=>state.providerAccessPoints?.ollama);
  const preference=workspaceCountPreference(modelConfig?.provider,modelConfig?.model,accessPoint,modelConfig?.baseUrl);
  const canDraft=draft.ready&&typeof draft.scope.owner==='string'&&!snapshot.text&&!snapshot.issue&&!!preference;
  const clearCapture=useCallback(()=>{
    const pending=capture.current;capture.current=null;
    if(pending?.kind==='choose')pending.binding.controller.abort();
  },[]);
  const retire=useCallback((message='',paint=true)=>{
    const previous=live.current;live.current=null;clearCapture();
    previous?.binding.controller.abort();
    if(paint&&mounted.current){setStage(null);setNotice(message);}
  },[clearCapture]);
  const closePanel=useCallback(()=>{
    ++lifecycle.current;openRef.current=false;filterRef.current='';retire();
    if(mounted.current){setOpen(false);setFilter('');}
  },[retire]);
  function activeBinding(){const pending=capture.current;return live.current?.binding??(pending?.kind==='choose'?pending.binding:pending?.stage.binding);}
  useLayoutEffect(()=>{
    mounted.current=true;openRef.current=false;filterRef.current='';setOpen(false);setFilter('');
    const offAgent=useAgentStore.subscribe((next,previous)=>{
      const binding=activeBinding();
      if(next.view!==previous.view||next.currentSessionId!==previous.currentSessionId){closePanel();return;}
      if(ownerAt(next,draft.scope)!==ownerAt(previous,draft.scope)||
        (binding&&(ownerAt(next,binding.scope)!==binding.owner||ownerAt(previous,binding.scope)!==binding.owner))){
        ++lifecycle.current;
        if(binding)retire(stale);else clearCapture();
      }
    });
    const offGrant=subscribeWorkspace(closePanel);
    const offSettings=useSettingsStore.subscribe((next,previous)=>{
      const binding=activeBinding();
      if(!sameWorkspaceCountPreference(preferenceFor(next),preferenceFor(previous))){
        ++lifecycle.current;
        if(binding)retire(stale);else clearCapture();
      }
    });
    const offDraft=composerDrafts.subscribe(()=>{
      const binding=activeBinding();
      if(!committing.current){++lifecycle.current;if(binding)retire(stale);}
      else if(binding&&!composerDrafts.isCurrent(binding.scope))retire(stale);
    });
    const hide=()=>closePanel();
    document.addEventListener('visibilitychange',hide);window.addEventListener('pagehide',hide);window.addEventListener('pageshow',hide);
    return ()=>{
      mounted.current=false;offAgent();offGrant();offSettings();offDraft();
      document.removeEventListener('visibilitychange',hide);window.removeEventListener('pagehide',hide);window.removeEventListener('pageshow',hide);
      ++lifecycle.current;openRef.current=false;filterRef.current='';retire('',false);
    };
  },[closePanel,retire,clearCapture,draft.scope]);
  useLayoutEffect(()=>{++lifecycle.current;retire();},[draft.scope,draft.grantId,draft.revision,draft.ready,retire]);

  const bindingCurrent=(binding:Binding)=>{
    try{
      const exact=()=>mounted.current&&openRef.current&&!binding.controller.signal.aborted&&typeof binding.scope.owner==='string'&&
        binding.scope===draft.scope&&binding.epoch===lifecycle.current&&binding.revision===draft.revision&&binding.grantId===draft.grantId&&
        binding.parentCurrent()===true&&draft.current()===true&&binding.parentControlsCurrent()===true&&draft.controlsCurrent()===true&&
        composerDrafts.isCurrent(binding.scope)&&filterRef.current===binding.filter&&
        panel.current===binding.host&&binding.host.isConnected&&binding.workspace.isConnected&&
        document.querySelectorAll('.workspace-stage').length===1&&document.querySelector('.workspace-stage')===binding.workspace&&
        binding.workspace.contains(binding.host)&&binding.host.getAttribute('aria-label')==='Eligible workspace file names'&&
        rows.current.get(binding.path)===binding.row&&binding.row.type==='button'&&!binding.row.disabled&&drawn(binding.host,binding.row)&&
        binding.host.contains(binding.row)&&binding.row.children.length===1&&binding.row.firstElementChild?.tagName==='BDI'&&
        binding.row.textContent===binding.path&&binding.row.getAttribute('aria-label')===rowLabel(binding.path)&&
        !!query.current?.isConnected&&binding.host.contains(query.current)&&query.current.type==='search'&&query.current.value===binding.filter&&
        !document.hidden&&document.visibilityState==='visible'&&binding.epoch===lifecycle.current;
      if(!exact()||ownerAt(useAgentStore.getState(),binding.scope)!==binding.owner||
        getWorkspace(binding.scope.owner as string)!==binding.grant||binding.grant.id!==binding.grantId||binding.grant.files!==binding.files||
        !Map.prototype.has.call(binding.files,binding.path)||!paths.includes(binding.path)||
        composerDrafts.snapshot(binding.scope)!==binding.expected||binding.expected.text!==''||binding.expected.issue||
        !sameWorkspaceCountPreference(preferenceFor(useSettingsStore.getState()),binding.preference))return false;
      return exact()&&getWorkspace(binding.scope.owner as string)===binding.grant&&binding.grant.files===binding.files&&
        Map.prototype.has.call(binding.files,binding.path)&&ownerAt(useAgentStore.getState(),binding.scope)===binding.owner&&
        composerDrafts.snapshot(binding.scope)===binding.expected&&
        sameWorkspaceCountPreference(preferenceFor(useSettingsStore.getState()),binding.preference)&&binding.epoch===lifecycle.current;
    }catch{return false;}
  };
  const stageCurrent=(expected:Stage)=>live.current===expected&&bindingCurrent(expected.binding)&&live.current===expected;
  const exactLiteral=(expected:Stage)=>{
    const field=literal.current,host=expected.binding.host,presentation=stagePanel.current,label=selectedPath.current;
    return !!presentation?.isConnected&&host.contains(presentation)&&
      presentation.getAttribute('aria-label')==='Prepare exact matching-line count draft'&&
      host.querySelectorAll('[aria-label="Prepare exact matching-line count draft"]').length===1&&
      !!label?.isConnected&&presentation.contains(label)&&label.textContent===expected.binding.path&&drawn(host,label)&&
      !!field?.isConnected&&presentation.contains(field)&&field.type==='text'&&field.maxLength===MAX_WORKSPACE_COUNT_LITERAL_UNITS&&
      field.value===expected.literal&&literal.current===field&&stagePanel.current===presentation&&selectedPath.current===label;
  };
  const trusted=(event:MouseEvent<HTMLButtonElement>)=>event.nativeEvent.isTrusted&&event.currentTarget.isConnected&&
    event.target instanceof Node&&event.currentTarget.contains(event.target);
  const prepareChoice=(event:MouseEvent<HTMLButtonElement>,path:string)=>{
    clearCapture();
    const row=event.currentTarget,host=panel.current,scope=draft.scope,epoch=lifecycle.current,workspace=host?.closest('.workspace-stage');
    if(!trusted(event)||typeof scope.owner!=='string'||!draft.ready||draft.current()!==true||!host||!workspace||!openRef.current||
      rows.current.get(path)!==row||row.disabled||!exposed(host,row)||!workspaceCountDraftObjective(path,'x'))return;
    const grant=getWorkspace(scope.owner),owner=ownerAt(useAgentStore.getState(),scope),expected=composerDrafts.snapshot(scope);
    const preference=preferenceFor(useSettingsStore.getState());
    if(!grant||grant.id!==draft.grantId||!owner||expected.text!==''||expected.issue||!preference)return;
    const binding=Object.freeze({path,scope,grant,files:grant.files,grantId:grant.id,owner,revision:draft.revision,
      epoch,parentCurrent:draft.current,parentControlsCurrent:draft.controlsCurrent,filter:filterRef.current,
      workspace,host,row,expected,preference,controller:new AbortController()});
    if(bindingCurrent(binding)&&exposed(host,row)&&bindingCurrent(binding))capture.current={kind:'choose',event:event.nativeEvent,binding};
    else binding.controller.abort();
  };
  const choose=(event:MouseEvent<HTMLButtonElement>,path:string)=>{
    const accepted=capture.current;capture.current=null;
    if(accepted?.kind!=='choose')return;
    const binding=accepted.binding;
    if(!trusted(event)||accepted.event!==event.nativeEvent||binding.row!==event.currentTarget||binding.path!==path||
      !bindingCurrent(binding)||!exposed(binding.host,binding.row)||!bindingCurrent(binding)){binding.controller.abort();return;}
    retire();
    if(!bindingCurrent(binding)){binding.controller.abort();return;}
    const next=Object.freeze({binding,literal:''});live.current=next;setStage(next);
  };
  const replaceLiteral=(expected:Stage,value:string)=>{
    if(!stageCurrent(expected)||value.length>MAX_WORKSPACE_COUNT_LITERAL_UNITS){retire(stale);return;}
    clearCapture();
    const next=Object.freeze({binding:expected.binding,literal:value});live.current=next;setStage(next);setNotice('');
  };
  const actionCurrent=(expected:Stage,kind:'review'|'fill',button:HTMLButtonElement)=>{
    const binding=expected.binding,host=binding.host,field=preview.current,text=expected.review?.text,presentation=stagePanel.current;
    const literalField=literal.current,queryField=query.current,label=selectedPath.current;
    // These raw controls are checked again AFTER the last owner/grant/model
    // reads, not merely before a potentially reentrant current-state check.
    const leaseTail=()=>mounted.current&&openRef.current&&live.current===expected&&binding.epoch===lifecycle.current&&
      !binding.controller.signal.aborted&&binding.scope===draft.scope&&binding.revision===draft.revision&&panel.current===host;
    const rawFields=()=>leaseTail()&&!!presentation?.isConnected&&stagePanel.current===presentation&&host.contains(presentation)&&
      presentation.contains(button)&&button.isConnected&&button.type==='button'&&!button.disabled&&
      button===(kind==='review'?reviewButton.current:fillButton.current)&&button.textContent===(kind==='review'?reviewLabel:fillLabel)&&
      !!queryField?.isConnected&&query.current===queryField&&host.contains(queryField)&&queryField.type==='search'&&queryField.value===binding.filter&&
      rows.current.get(binding.path)===binding.row&&binding.row.isConnected&&host.contains(binding.row)&&
      binding.row.textContent===binding.path&&binding.row.getAttribute('aria-label')===rowLabel(binding.path)&&
      !!label?.isConnected&&selectedPath.current===label&&presentation.contains(label)&&label.textContent===binding.path&&
      !!literalField?.isConnected&&literal.current===literalField&&presentation.contains(literalField)&&
      literalField.type==='text'&&!literalField.disabled&&!literalField.readOnly&&literalField.maxLength===MAX_WORKSPACE_COUNT_LITERAL_UNITS&&
      literalField.value===expected.literal&&
      (kind==='review'?(!expected.review&&!!workspaceCountDraftObjective(binding.path,expected.literal)):
        (!!text&&text===workspaceCountDraftObjective(binding.path,expected.literal)&&!!field?.isConnected&&field.readOnly&&!field.disabled&&
          presentation.contains(field)&&field.getAttribute('aria-label')==='Exact matching-line count objective'&&
          preview.current===field&&field.value===text))&&literal.current===literalField&&literalField.value===expected.literal&&leaseTail();
    const fields=()=>rawFields()&&exactLiteral(expected)&&
      (kind==='review'||exposed(host,field))&&exposed(host,button)&&rawFields();
    // The preview control itself must be fully exposed, not just a clipped
    // sliver. It may scroll internally to read the complete exact text.
    // Parent controlsCurrent is a ref/selection check only, with no store
    // or grant lookup. Leave the final raw field checks and lease last.
    return fields()&&stageCurrent(expected)&&fields()&&stageCurrent(expected)&&
      binding.parentControlsCurrent()===true&&draft.controlsCurrent()===true&&fields()&&rawFields()&&leaseTail();
  };
  const captureAction=(event:MouseEvent<HTMLButtonElement>,expected:Stage,kind:'review'|'fill')=>{
    clearCapture();
    if(!trusted(event)||live.current!==expected||event.currentTarget!==(kind==='review'?reviewButton.current:fillButton.current))return;
    if(!stageCurrent(expected)||!exactLiteral(expected)||(kind==='fill'&&preview.current?.value!==expected.review?.text)){
      retire(stale);return;
    }
    if(actionCurrent(expected,kind,event.currentTarget))
      capture.current={event:event.nativeEvent,kind,stage:expected,button:event.currentTarget};
  };
  const useAction=(event:MouseEvent<HTMLButtonElement>,expected:Stage,kind:'review'|'fill')=>{
    const accepted=capture.current;capture.current=null;
    if(!accepted||accepted.kind==='choose'||accepted.kind!==kind||accepted.event!==event.nativeEvent||accepted.stage!==expected||
      accepted.button!==event.currentTarget||!trusted(event))return;
    if(!actionCurrent(expected,kind,event.currentTarget)){if(live.current===expected)retire(stale);return;}
    if(kind==='review'){
      const text=workspaceCountDraftObjective(expected.binding.path,expected.literal);
      if(!text||!stageCurrent(expected))return;
      const next=Object.freeze({...expected,review:Object.freeze({text})});
      live.current=next;setStage(next);setNotice('');return;
    }
    if(!expected.review||committing.current)return;
    const binding=expected.binding,button=event.currentTarget;
    committing.current=binding;
    try{
      const outcome=composerDrafts.appendReviewed(binding.scope,binding.expected,expected.review.text,binding.controller.signal,
        ()=>actionCurrent(expected,'fill',button));
      if(live.current===expected)retire(outcome==='applied'?'Exact count objective filled in this local editable draft. Nothing was submitted.':stale);
    }finally{if(committing.current===binding)committing.current=null;}
  };
  const matches=open?filterWorkspaceNames(paths,filter):[];
  const displayed=stage&&live.current===stage&&!stage.binding.controller.signal.aborted?stage:null;
  return <div className={`flex min-w-0 flex-wrap items-center gap-2 ${open?'basis-full':''}`}>
    <button type="button" aria-expanded={open} className={action}
      onClick={()=>{if(openRef.current){closePanel();return;}openRef.current=true;filterRef.current='';setFilter('');setOpen(true);}}>
      {open?'Hide eligible files':'View eligible files'}
    </button>
    {open&&<section ref={panel} aria-label="Eligible workspace file names" className="w-full min-w-0 space-y-2 rounded-lg border border-border-subtle bg-bg-primary/70 p-2">
      <p>Relative file names only. Contents are not read here. This panel grants no model access; normal Send and workspace permission rules still apply.</p>
      <label className="flex min-w-0 flex-wrap items-center gap-2">Filter relative paths
        <input ref={query} type="search" maxLength={512} value={filter} onChange={event=>{
          if(event.currentTarget!==query.current||!openRef.current||!panel.current?.contains(event.currentTarget))return;
          ++lifecycle.current;retire();const value=event.currentTarget.value.slice(0,512);filterRef.current=value;setFilter(value);
        }} className="min-w-0 flex-1 rounded border border-border-subtle bg-bg-primary px-2 py-1 text-text-primary"/>
      </label>
      <p role="status">{matches.length} of {paths.length} eligible files</p>
      {canDraft?<p>Choose a relative name to prepare an exact matching-line count objective. The actual search and model result still require a later Send and one-time approval.</p>:
        <p>{workspaceCountDraftNeedsEmpty}</p>}
      {matches.length===0?<p>No matching relative names.</p>:(
        <ul className="max-h-40 space-y-1 overflow-y-auto overscroll-contain rounded border border-border-subtle p-2">
          {matches.map(path=><li key={path}>{canDraft&&workspaceCountDraftObjective(path,'x')?
            <button type="button" ref={button=>{if(button)rows.current.set(path,button);else rows.current.delete(path);}}
              aria-label={rowLabel(path)} onClickCapture={event=>prepareChoice(event,path)} onClick={event=>choose(event,path)}
              className="w-full min-w-0 rounded px-1 py-1 text-left hover:bg-hover-overlay focus-visible:outline-2 focus-visible:outline-accent-purple">
              <bdi className="select-text whitespace-pre-wrap break-all font-mono text-xs text-text-secondary">{path}</bdi>
            </button>:<bdi className="select-text whitespace-pre-wrap break-all font-mono text-xs text-text-secondary">{path}</bdi>}</li>)}
        </ul>
      )}
      {displayed&&<section ref={stagePanel} aria-label="Prepare exact matching-line count draft" className="space-y-2 rounded border border-border-subtle p-2">
        <p className="break-all">Selected relative file: <bdi ref={selectedPath}>{displayed.binding.path}</bdi></p>
        <label className="block space-y-1">Case-sensitive literal to count
          <input ref={literal} type="text" maxLength={MAX_WORKSPACE_COUNT_LITERAL_UNITS} value={displayed.literal}
            onChange={event=>{if(event.currentTarget===literal.current)replaceLiteral(displayed,event.currentTarget.value);}}
            className="w-full min-w-0 rounded border border-border-subtle bg-bg-primary px-2 py-1 text-text-primary"/>
        </label>
        <p>Count matching lines, not occurrences. {workspaceCountDraftProblem}</p>
        {!displayed.review?<button ref={reviewButton} type="button" className={action}
          disabled={!workspaceCountDraftObjective(displayed.binding.path,displayed.literal)}
          onClickCapture={event=>captureAction(event,displayed,'review')} onClick={event=>useAction(event,displayed,'review')}>{reviewLabel}</button>:
          <section className="space-y-2">
            <label className="block space-y-1">Exact matching-line count objective
              <textarea ref={preview} rows={3} readOnly dir="ltr" spellCheck={false} aria-label="Exact matching-line count objective"
                value={displayed.review.text} className="w-full rounded border border-border-subtle bg-bg-tertiary p-2 font-mono text-text-primary"/>
            </label>
            <p>This fills only your empty, locally saved editable draft. It does not read a file, approve or submit a task, or contact a model. Check the literal and filename before sending; the configured loopback service may forward requests.</p>
            <button ref={fillButton} type="button" className={action} onClickCapture={event=>captureAction(event,displayed,'fill')}
              onClick={event=>useAction(event,displayed,'fill')}>{fillLabel}</button>
          </section>}
        <button type="button" className={action} onClick={()=>{++lifecycle.current;retire('Count draft review discarded. Nothing was added.');}}>Discard count draft review</button>
      </section>}
      {notice&&<p role="status">{notice}</p>}
    </section>}
  </div>;
}
