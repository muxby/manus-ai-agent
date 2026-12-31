


import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { permissionManager, PermissionRequest, PermissionResponse, PermissionScope } from '../../agent-core/security/permissions';
import { ShieldAlert } from 'lucide-react';
import { nextPermissionFocus } from './permissionFocus';
import { filePermissionPreview } from './filePermissionPreview';
import { WorkflowReviewTextPreview } from './WorkflowReviewTextPreview';
import { WorkflowSplitTextPreview } from './WorkflowSplitTextPreview';
import { outputSessionOwner, useAgentStore } from '../../store/useAgentStore';
import { useSettingsStore } from '../../store/useSettingsStore';
import { captureOutputReviewOwner,outputReviewOwnerCurrent,type OutputReviewOwner } from '../../lib/workspaceOutputApproval';
import { composerDrafts, uniqueDraftOwner, type ComposerDraftScope } from '../../lib/composerDrafts';

type FileOwnerReceipt=OutputReviewOwner;
interface PendingRequest {
   id: string;
   req: PermissionRequest;
   callback: (res: PermissionResponse) => void;
   literalOwner?: ComposerDraftScope;
   fileOwner?:FileOwnerReceipt;
}

type FileAllowReceipt=Readonly<{request:PendingRequest;event:React.MouseEvent<HTMLButtonElement>['nativeEvent'];
  modal:HTMLDialogElement;button:HTMLButtonElement;field:HTMLTextAreaElement;target:HTMLParagraphElement;followup:HTMLParagraphElement;
  action:HTMLElement;tool:HTMLSpanElement;title:HTMLSpanElement}>;
type PresetAllowReceipt=Readonly<{request:PendingRequest;event:MouseEvent;modal:HTMLDialogElement;button:HTMLButtonElement;
  field:HTMLTextAreaElement;action:HTMLElement;tool:HTMLSpanElement;title:HTMLSpanElement}>;
interface PermissionPromptOverlayProps {
  canStopTask: (signal?: AbortSignal) => boolean;
  onStopTask: (signal?: AbortSignal) => void;
  stopLabel?: (signal?: AbortSignal) => string;
}

function ParallelTextPreview({content,phase,requestId}:{content:string;phase:'first'|'second'|'join';requestId:string}) {
  const join=phase==='join';
  return <div className="mb-5 min-w-0 rounded-lg border border-border-subtle bg-bg-primary p-3">
    <p className="text-xs text-text-tertiary">{join?'Exact First and Second local results':'Exact local input for the '+(phase==='first'?'First':'Second')+' branch'}</p>
    <p id="permission-parallel-format" className="mt-1 text-xs text-text-tertiary">
      {join?'Read-only JSON object shows the two exact strings in order, including escaped invisible characters.':'Read-only JSON string notation preserves exact line breaks, whitespace and escaped invisible characters.'}
    </p>
    <textarea key={requestId} aria-label={join?'Exact parallel join inputs':'Exact parallel branch input'} aria-describedby="permission-parallel-format"
      readOnly tabIndex={0} rows={5} value={content} spellCheck={false} autoComplete="off" dir="ltr"
      className="my-2 block w-full max-h-40 resize-none overflow-auto whitespace-pre-wrap break-all rounded border border-border-subtle bg-transparent p-1 font-mono text-left text-xs text-text-primary focus-visible:outline focus-visible:outline-1 focus-visible:outline-accent-purple" />
    <p className="text-xs text-text-tertiary">{join?'Allow once joins First, one LF, then Second. Deny or Stop returns no final text.':'Allow once approves this branch only. Neither local worker starts until both branch approvals are given.'} No text is sent to a model.</p>
  </div>;
}

function LineIterationPreview({content,phase,requestId,field}:{content:string;phase:'line'|'join';requestId:string;field:React.RefObject<HTMLTextAreaElement|null>}){
  const join=phase==='join';
  return <div className="mb-5 min-w-0 rounded-lg border border-border-subtle bg-bg-primary p-3">
    <p className="text-xs text-text-tertiary">{join?'Exact ordered normalized lines':'Exact nonblank line before Normalize whitespace'}</p>
    <p id="permission-iteration-format" className="mt-1 text-xs text-text-tertiary">{join?'Read-only JSON array shows every line in original nonblank line order.':'Read-only JSON string preserves exact whitespace and escaped invisibles.'}</p>
    <textarea ref={field} key={requestId} aria-label={join?'Exact line iteration join inputs':'Exact line iteration input'} aria-describedby="permission-iteration-format"
      readOnly tabIndex={0} rows={5} value={content} spellCheck={false} autoComplete="off" dir="ltr"
      className="my-2 block w-full max-h-40 resize-none overflow-auto whitespace-pre-wrap break-all rounded border border-border-subtle bg-transparent p-1 font-mono text-left text-xs text-text-primary focus-visible:outline focus-visible:outline-1 focus-visible:outline-accent-purple" />
    <p className="text-xs text-text-tertiary">{join?'Allow once joins the exact normalized lines with one LF between lines. Deny or Stop returns no final result.':'Allow once approves this exact line only. Each later line and the ordered join need fresh approval.'} No text is sent to a model.</p>
  </div>;
}

function FileTextPreview({content,requestId,field}:{content:string;requestId:string;field:React.RefObject<HTMLTextAreaElement|null>}) {
  const preview=filePermissionPreview(content);
  return <>
    <p className="text-xs text-text-tertiary">Full text preview</p>
    <p id="permission-file-preview-format" className="mt-1 text-xs text-text-tertiary">
      {preview.format==='empty'?'Empty text file (0 bytes).':preview.format==='json-string'
        ?'Read-only JSON string notation preserves the exact carriage return and line feed positions. The file contents are unchanged.'
        :'Read-only exact text. Scroll to review the entire value.'}
    </p>
    <textarea ref={field} key={requestId} aria-label="Exact file text preview" aria-describedby="permission-file-preview-format"
      readOnly tabIndex={0} rows={preview.rows} value={preview.value} spellCheck={false} autoComplete="off"
      className="my-2 block w-full max-h-40 resize-none overflow-auto whitespace-pre-wrap break-all rounded border border-border-subtle bg-transparent p-1 font-mono text-left text-xs text-text-primary focus-visible:outline focus-visible:outline-1 focus-visible:outline-accent-purple" />
  </>;
}

function exactAgentReview(kind:string|undefined){return kind==='agent-workflow'||kind==='agent-mcp'||kind==='agent-document'||kind==='agent-plugin';}
function visibleLiteralOwner(request:PermissionRequest,scope:ComposerDraftScope|undefined):boolean {
  try {
    const preview=request.preview,state=useAgentStore.getState();
    return !!preview&&(preview.kind==='workspace-literal-search'&&request.toolName==='Workspace.findLiteralLines'&&request.category==='workspace:find-literal-lines'||
      preview.kind==='agent-workflow'&&(request.category==='agent-workflow:plan'||request.category==='agent-workflow:step')||
      preview.kind==='agent-plugin'&&request.toolName==='Plugin.runSelectedRecipe'&&request.category==='agent-plugin:run'||
      preview.kind==='agent-document'&&request.toolName==='Browser.readSelectedDocument'&&(request.category==='agent-document:read'||request.category==='agent-document:transfer')||
      preview.kind==='agent-mcp'&&request.toolName==='MCP.callSelectedLocal'&&(request.category==='agent-mcp:call'||request.category==='agent-mcp:transfer'))&&
      Object.isFrozen(request)&&Object.isFrozen(preview)&&request.onceOnly===true&&
      !!request.signal&&!request.signal.aborted&&!!scope&&scope.owner===preview.owner&&composerDrafts.isCurrent(scope)&&
      state.view==='workspace'&&state.currentSessionId===preview.owner&&uniqueDraftOwner(state.currentSessionId,state.sessions)===preview.owner&&
      !document.hidden&&document.visibilityState==='visible'&&state===useAgentStore.getState()&&composerDrafts.getScope()===scope;
  }catch{return false;}
}
function fileOwnerCurrent(request:PermissionRequest,owner:FileOwnerReceipt|undefined):boolean{
  try{
    const preview=request.preview;
    return !!owner&&!!preview&&'target' in preview&&preview.owner===owner.sessionId&&Object.isFrozen(request)&&Object.isFrozen(preview)&&
      request.toolName==='Workspace.createText'&&request.category==='workspace:new-text'&&request.onceOnly===true&&
      request.signal instanceof AbortSignal&&!request.signal.aborted&&outputReviewOwnerCurrent(owner);
  }catch{return false;}
}
function captureFileOwner(request:PermissionRequest):FileOwnerReceipt|undefined{
  const preview=request.preview;
  if(!preview||!('target' in preview)||typeof preview.owner!=='string')return;
  const owner=captureOutputReviewOwner(preview.owner);
  return fileOwnerCurrent(request,owner)?owner:undefined;
}
// File-only top-layer proof. Each actual inline fragment has its own
// viewport/clip/occlusion check; a union rectangle could include unrelated
// wrapped text. The textarea may scroll internally. A pointerless painted
// sibling is still a potential cover, even if elementFromPoint ignores it.
function fileControlExposed(control:HTMLElement,root:HTMLDialogElement):boolean{
  const geometry=(element:Element)=>{
    const list=element.getClientRects();
    if(list.length>32)return;
    const rects=Array.from(list,rect=>({left:rect.left,top:rect.top,right:rect.right,bottom:rect.bottom,width:rect.width,height:rect.height}));
    return rects.every(rect=>Object.values(rect).every(Number.isFinite))?rects:undefined;
  };
  const sameRects=(a:ReturnType<typeof geometry>,b:ReturnType<typeof geometry>)=>
    !!a&&!!b&&a.length===b.length&&a.every((rect,index)=>{
      const next=b[index];return rect.left===next.left&&rect.top===next.top&&rect.right===next.right&&rect.bottom===next.bottom&&
        rect.width===next.width&&rect.height===next.height;
    });
  const exactModal=()=>{
    const dialogs=document.querySelectorAll('dialog[open],[role="dialog"][aria-modal="true"],[role="alertdialog"][aria-modal="true"]');
    return root.open&&root.matches(':modal')&&root.isConnected&&root.contains(control)&&dialogs.length===1&&dialogs[0]===root&&
      !Array.from(document.querySelectorAll('[popover]')).some(element=>element.matches(':popover-open'));
  };
  const visible=()=>!document.hidden&&document.visibilityState==='visible'&&document.hasFocus();
  try{
    if(!control.isConnected||control.ownerDocument!==document||!visible()||!exactModal())return false;
    const vv=window.visualViewport,w=window.innerWidth,h=window.innerHeight;
    if(![w,h].every(Number.isFinite)||w<=0||h<=0||vv&&(vv.scale!==1||vv.offsetLeft!==0||vv.offsetTop!==0||
      ![vv.width,vv.height].every(Number.isFinite)||vv.width<=0||vv.height<=0))return false;
    let left=0,top=0,right=Math.min(w,vv?.width??w),bottom=Math.min(h,vv?.height??h);
    const bounds=geometry(control);
    if(!bounds?.length||bounds.some(box=>box.width<=0||box.height<=0))return false;
    let reachedRoot=false,depth=0;
    for(let node:HTMLElement|null=control;node;node=node.parentElement){
      if(++depth>128||node.hidden||node.inert||node.hasAttribute('inert')||node.getAttribute('aria-hidden')?.trim().toLowerCase()==='true')return false;
      const css=getComputedStyle(node),scale=css.getPropertyValue('scale').trim(),rotate=css.getPropertyValue('rotate').trim(),
        zoom=css.getPropertyValue('zoom').trim(),perspective=css.getPropertyValue('perspective').trim(),path=css.getPropertyValue('offset-path').trim(),
        translate=css.getPropertyValue('translate').trim(),contentVisibility=css.getPropertyValue('content-visibility').trim();
      if(css.display==='none'||css.visibility!=='visible'||Number(css.opacity)!==1||css.pointerEvents==='none'||
        [css.filter,css.clipPath,css.getPropertyValue('mask-image'),css.getPropertyValue('-webkit-mask-image'),css.getPropertyValue('mask-border-source'),
          css.getPropertyValue('backdrop-filter'),css.getPropertyValue('-webkit-backdrop-filter')].some(value=>!!value&&value!=='none')||
        css.clip&&css.clip!=='auto'||contentVisibility&&contentVisibility!=='visible'||/(?:^|\s)(?:paint|strict|content)(?:\s|$)/.test(css.contain)||
        scale&&scale!=='none'&&!/^1(?: 1(?: 1)?)?$/.test(scale)||rotate&&rotate!=='none'&&rotate!=='0deg'||
        zoom&&zoom!=='normal'&&zoom!=='1'||perspective&&perspective!=='none'||path&&path!=='none'||
        translate&&translate!=='none'&&!/^0px(?: 0px(?: 0px)?)?$/.test(translate))return false;
      if(css.transform!=='none'){
        if(typeof DOMMatrixReadOnly!=='function')return false;
        const matrix=new DOMMatrixReadOnly(css.transform);
        if(!matrix.is2D||matrix.a!==1||matrix.b!==0||matrix.c!==0||matrix.d!==1)return false;
      }
      // Do not clip a scrollable textarea by its own content box. The
      // painted top-layer modal is the last actual ancestor clip.
      if(node!==control){
        const box=node.getBoundingClientRect(),x=box.left+node.clientLeft,y=box.top+node.clientTop;
        if(![x,y,node.clientWidth,node.clientHeight].every(Number.isFinite))return false;
        if(css.overflowX!=='visible'){left=Math.max(left,x);right=Math.min(right,x+node.clientWidth);}
        if(css.overflowY!=='visible'){top=Math.max(top,y);bottom=Math.min(bottom,y+node.clientHeight);}
      }
      if(node===root){reachedRoot=true;break;}
    }
    if(!reachedRoot||bounds.some(box=>box.left<left||box.top<top||box.right>right||box.bottom>bottom))return false;
    const unrelated=root.querySelectorAll('*');if(unrelated.length>128)return false;
    for(const other of unrelated){
      if(other===control||other.contains(control)||control.contains(other))continue;
      const boxes=geometry(other);if(!boxes)return false;
      if(boxes.some(box=>box.width>0&&box.height>0&&bounds.some(bound=>box.left<bound.right&&box.right>bound.left&&
        box.top<bound.bottom&&box.bottom>bound.top)))return false;
    }
    if(!bounds.every(box=>{
      const dx=Math.min(6,box.width/4),dy=Math.min(6,box.height/4);
      return [[box.left+dx,box.top+dy],[box.right-dx,box.top+dy],[box.left+dx,box.bottom-dy],[box.right-dx,box.bottom-dy],
        [(box.left+box.right)/2,(box.top+box.bottom)/2]].every(([x,y])=>{
        const hit=document.elementFromPoint(x,y);return !!hit&&control.contains(hit);
      });
    }))return false;
    const after=window.visualViewport;
    return exactModal()&&visible()&&control.isConnected&&sameRects(bounds,geometry(control))&&after===vv&&window.innerWidth===w&&window.innerHeight===h&&
      (!after||after.scale===1&&after.offsetLeft===0&&after.offsetTop===0&&bounds.every(box=>box.right<=Math.min(w,after.width)&&box.bottom<=Math.min(h,after.height)));
  }catch{return false;}
}
function mountedLiteralControl(control:HTMLElement|null,modal:HTMLDialogElement):boolean {
  if(!control||!control.isConnected||!modal.contains(control)||control.closest('[hidden],[inert],[aria-hidden="true"]')||
    !control.getClientRects().length)return false;
  for(let node:HTMLElement|null=control;node;node=node.parentElement){
    const style=getComputedStyle(node),opacity=Number(style.opacity);
    if(style.visibility!=='visible'||style.display==='none'||!Number.isFinite(opacity)||opacity<=0)return false;
  }
  return true;
}

export const PermissionPromptOverlay: React.FC<PermissionPromptOverlayProps> = ({ canStopTask, onStopTask, stopLabel }) => {
  const [requests, setRequests] = useState<PendingRequest[]>([]);

  const dialog = useRef<HTMLDialogElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const lineIterationField=useRef<HTMLTextAreaElement>(null);
  const literalPreview = useRef<HTMLTextAreaElement>(null);
  const filePreview=useRef<HTMLTextAreaElement>(null);
  const fileTarget=useRef<HTMLParagraphElement>(null);
  const fileFollowup=useRef<HTMLParagraphElement>(null);
  const actionText = useRef<HTMLElement>(null);
  const toolText = useRef<HTMLSpanElement>(null);
  const allowOnce = useRef<HTMLButtonElement>(null);
  const allowOnceTitle = useRef<HTMLSpanElement>(null);
  const mountedRequest = useRef<PendingRequest|undefined>(undefined);
  const pendingLiteral = useRef(new Map<string,PendingRequest>());
  const pendingFiles=useRef(new Map<string,PendingRequest>());
  const fileActivation=useRef<FileAllowReceipt|null>(null);
  const presetActivation=useRef<PresetAllowReceipt|null>(null);
  const literalPageHidden = useRef(false);
  const currentRequest = requests[0];
  const showing = currentRequest !== undefined;
  const requestId = currentRequest?.id;
  const pending = useRef(new Map<string, (response: PermissionResponse) => void>());

  useEffect(() => {
    const handleRequest = (req: PermissionRequest, callback: (response: PermissionResponse) => void) => {
      if (req.signal?.aborted) {
        callback({ granted: false, scope: 'once' });
        return;
      }
      const literal = req.preview?.kind==='workspace-literal-search'||exactAgentReview(req.preview?.kind);
      const literalOwner=literal?composerDrafts.getScope():undefined;
      const file=req.toolName==='Workspace.createText'&&req.category==='workspace:new-text';
      const fileOwner=file?captureFileOwner(req):undefined;
      if(literal&&(literalPageHidden.current||!visibleLiteralOwner(req,literalOwner))||
        file&&(literalPageHidden.current||document.hidden||document.visibilityState!=='visible'||!fileOwner)){
        callback({granted:false,scope:'once'});return;
      }
      const id = crypto.randomUUID();
      const settle = (response: PermissionResponse) => {
        if (!pending.current.delete(id)) return;
        pendingLiteral.current.delete(id);pendingFiles.current.delete(id);
        if(fileActivation.current?.request.id===id)fileActivation.current=null;
        if(presetActivation.current?.request.id===id)presetActivation.current=null;
        req.signal?.removeEventListener('abort', abort);
        callback(response);
        setRequests(prev => prev.filter(request => request.id !== id));
      };
      const abort = () => settle({ granted: false, scope: 'once' });
      const request:PendingRequest={id,req,callback:settle,...(literalOwner?{literalOwner}:{}),...(fileOwner?{fileOwner}:{})};
      pending.current.set(id, settle);
      if(literal)pendingLiteral.current.set(id,request);
      if(file)pendingFiles.current.set(id,request);
      req.signal?.addEventListener('abort', abort, { once: true });
      if(literal&&(literalPageHidden.current||!visibleLiteralOwner(req,literalOwner))||
        file&&(literalPageHidden.current||document.hidden||document.visibilityState!=='visible'||!fileOwnerCurrent(req,fileOwner))){
        settle({granted:false,scope:'once'});return;
      }
      setRequests(prev => [...prev, request]);
    };

    const retireLiteral=(all=false)=>{
      for(const request of [...pendingLiteral.current.values()])
        if(all||literalPageHidden.current||!visibleLiteralOwner(request.req,request.literalOwner))request.callback({granted:false,scope:'once'});
    };
    const retireFiles=(all=false)=>{
      for(const request of [...pendingFiles.current.values()])
        if(all||literalPageHidden.current||document.hidden||document.visibilityState!=='visible'||!fileOwnerCurrent(request.req,request.fileOwner))
          request.callback({granted:false,scope:'once'});
    };
    const offOwner=useAgentStore.subscribe((next,previous)=>{
      if(pendingLiteral.current.size){
        try{
          if(next.currentSessionId!==previous.currentSessionId||next.view!==previous.view||
            uniqueDraftOwner(next.currentSessionId,next.sessions)!==uniqueDraftOwner(previous.currentSessionId,previous.sessions))retireLiteral(true);
          else retireLiteral();
        }catch{retireLiteral(true);}
      }
      for(const request of [...pendingFiles.current.values()]){
        try{
          const owner=request.fileOwner;
          if(!owner||next.view!=='workspace'||previous.view!=='workspace'||next.currentSessionId!==owner.sessionId||
            previous.currentSessionId!==owner.sessionId||outputSessionOwner(next.sessions,owner.sessionId)!==owner.epoch||
            outputSessionOwner(previous.sessions,owner.sessionId)!==owner.epoch||!fileOwnerCurrent(request.req,owner))
            request.callback({granted:false,scope:'once'});
        }catch{request.callback({granted:false,scope:'once'});}
      }
    });
    const offDraft=composerDrafts.subscribe(()=>{retireLiteral();retireFiles();});
    const offSettings=useSettingsStore.subscribe((next,previous)=>retireFiles(next.modelConfig!==previous.modelConfig||
      next.providerAccessPoints!==previous.providerAccessPoints));
    const visibility=()=>{
      if(pendingLiteral.current.size)retireLiteral(document.hidden||document.visibilityState!=='visible');
      if(pendingFiles.current.size)retireFiles(document.hidden||document.visibilityState!=='visible');
    };
    const pageHide=()=>{literalPageHidden.current=true;retireLiteral(true);retireFiles(true);};
    const pageShow=()=>{literalPageHidden.current=false;};
    document.addEventListener('visibilitychange',visibility);window.addEventListener('pagehide',pageHide);window.addEventListener('pageshow',pageShow);
    permissionManager.on('request', handleRequest);
    return () => {
      permissionManager.off('request', handleRequest);offOwner();offDraft();offSettings();
      document.removeEventListener('visibilitychange',visibility);window.removeEventListener('pagehide',pageHide);window.removeEventListener('pageshow',pageShow);
      for (const settle of pending.current.values()) settle({ granted: false, scope: 'once' });
    };
  }, []);

  // One top-layer modal covers the entire pending queue. Save/restore focus
  // only at its lifetime boundaries, never between two successive approvals.
  useLayoutEffect(() => {
    if (!showing) return;
    const node = dialog.current;
    const previous = document.activeElement;
    return () => {
      if (node?.open) node.close();
      if (previous instanceof HTMLElement && previous.isConnected &&
          !previous.matches(':disabled') && !previous.closest('[inert]')) {
        previous.focus({preventScroll:true});
      }
    };
  }, [showing]);

  useLayoutEffect(() => {
    if (!currentRequest) return;
    const node = dialog.current;
    try {
      if (!node) throw Error('Dialog unavailable.');
      if (!node.open) node.showModal();
      if (!node.matches(':modal')) throw Error('Modal unavailable.');
      node.scrollTop = 0;
      // Never focus an Allow button automatically. Enter on this heading
      // does not grant permission; the user must select an actual control.
      const neutral=heading.current;
      if (!neutral) throw Error('Neutral focus unavailable.');
      neutral.focus({preventScroll:true});
      if (document.activeElement!==neutral) throw Error('Neutral focus unavailable.');
    } catch {
      // A failed host dialog cannot leave an invisible pending approval or
      // silently downgrade to a non-modal permission prompt.
      currentRequest.callback({granted:false,scope:'once'});
    }
  }, [requestId]);

  useLayoutEffect(()=>{
    mountedRequest.current=currentRequest;
    return()=>{if(mountedRequest.current===currentRequest)mountedRequest.current=undefined;};
  },[currentRequest]);

  if (!currentRequest) return null;

  const handleRespond = (granted: boolean, scope: PermissionScope) => {
    currentRequest.callback({ granted, scope });
  };
  const handleAllowOnce=(event:React.MouseEvent<HTMLButtonElement>)=>{
    const request=currentRequest,preview=request.req.preview;
    if(preview?.kind!=='workspace-literal-search'){handleRespond(true,'once');return;}
    let approved=false;
    try{
      const modal=dialog.current,button=allowOnce.current,exact=literalPreview.current;
      const current=()=>!literalPageHidden.current&&mountedRequest.current===request&&pending.current.get(request.id)===request.callback&&
        pendingLiteral.current.get(request.id)===request&&visibleLiteralOwner(request.req,request.literalOwner);
      const displayed=()=>!!modal&&dialog.current===modal&&modal.isConnected&&modal.open&&modal.matches(':modal')&&
        !!button&&allowOnce.current===button&&button===event.currentTarget&&!button.disabled&&
        !!exact&&literalPreview.current===exact&&exact.readOnly&&!exact.disabled&&
        mountedLiteralControl(button,modal)&&mountedLiteralControl(exact,modal)&&mountedLiteralControl(actionText.current,modal)&&
        mountedLiteralControl(toolText.current,modal)&&mountedLiteralControl(allowOnceTitle.current,modal)&&
        exact.value===preview.content&&actionText.current?.textContent===request.req.actionDescription&&
        toolText.current?.textContent===request.req.toolName&&allowOnceTitle.current?.textContent==='Allow once';
      approved=event.nativeEvent.isTrusted===true&&current()&&displayed()&&current()&&displayed()&&current();
    }catch{/* Unexpected DOM/owner changes are not permission. */}
    request.callback({granted:approved,scope:'once'});
  };

  const presetIdentity=(receipt:PresetAllowReceipt)=>{
    const {request,modal,button,field,action,tool,title}=receipt;
    const refs=()=>!literalPageHidden.current&&mountedRequest.current===request&&pending.current.get(request.id)===request.callback&&
      pendingLiteral.current.get(request.id)===request&&dialog.current===modal&&allowOnce.current===button&&literalPreview.current===field&&
      actionText.current===action&&toolText.current===tool&&allowOnceTitle.current===title;
    return refs()&&exactAgentReview(request.req.preview?.kind)&&visibleLiteralOwner(request.req,request.literalOwner)&&refs();
  };
  const presetDisplayed=(receipt:PresetAllowReceipt)=>{
    const {request,modal,button,field,action,tool,title}=receipt,preview=request.req.preview;
    return !!preview&&('content' in preview)&&exactAgentReview(preview.kind)&&modal.isConnected&&modal.open&&modal.matches(':modal')&&button.type==='button'&&!button.disabled&&
      field.readOnly&&!field.disabled&&[field,action,tool,title].every(control=>control.childElementCount===0)&&
      button.children.length===2&&button.children[0]===title&&button.children[1].tagName==='SPAN'&&button.children[1].childElementCount===0&&
      button.children[1].textContent==='Ask again next time'&&[field,action,tool,title,button].every(control=>fileControlExposed(control,modal))&&
      field.value===preview.content&&action.textContent===request.req.actionDescription&&tool.textContent===request.req.toolName&&title.textContent==='Allow once';
  };
  const capturePresetAllowOnce=(event:React.MouseEvent<HTMLButtonElement>)=>{
    presetActivation.current=null;
    const request=currentRequest,modal=dialog.current,button=allowOnce.current,field=literalPreview.current,
      action=actionText.current,tool=toolText.current,title=allowOnceTitle.current;
    if(!exactAgentReview(request.req.preview?.kind)||!event.nativeEvent.isTrusted||!modal||!button||!field||!action||!tool||!title||
      button!==event.currentTarget||!(event.target instanceof Node)||!button.contains(event.target))return;
    const receipt=Object.freeze({request,event:event.nativeEvent,modal,button,field,action,tool,title});
    try{if(presetIdentity(receipt)&&presetDisplayed(receipt)&&presetIdentity(receipt))presetActivation.current=receipt;}catch{/* Refuse. */}
  };
  const handlePresetAllowOnce=(event:React.MouseEvent<HTMLButtonElement>)=>{
    const receipt=presetActivation.current; presetActivation.current=null;
    let approved=false;
    try{approved=!!receipt&&receipt.request===currentRequest&&receipt.event===event.nativeEvent&&event.nativeEvent.isTrusted&&
      receipt.button===event.currentTarget&&presetIdentity(receipt)&&presetDisplayed(receipt)&&presetIdentity(receipt)&&
      presetDisplayed(receipt)&&presetIdentity(receipt);}catch{/* Refuse. */}
    currentRequest.callback({granted:approved,scope:'once'});
  };

  const fileIdentity=(receipt:FileAllowReceipt)=>{
    const {request,modal,button,field,target,followup,action,tool,title}=receipt;
    const refs=()=>!literalPageHidden.current&&mountedRequest.current===request&&pending.current.get(request.id)===request.callback&&
      pendingFiles.current.get(request.id)===request&&dialog.current===modal&&allowOnce.current===button&&filePreview.current===field&&
      fileTarget.current===target&&fileFollowup.current===followup&&actionText.current===action&&toolText.current===tool&&allowOnceTitle.current===title;
    return refs()&&fileOwnerCurrent(request.req,request.fileOwner)&&refs();
  };
  const fileDisplayed=(receipt:FileAllowReceipt)=>{
    const {request,modal,button,field,target,followup,action,tool,title}=receipt,req=request.req,preview=req.preview;
    if(!preview||!('target' in preview)||!modal.isConnected||!modal.open||!modal.matches(':modal')||
      button.disabled||!field.readOnly||field.disabled||[field,target,followup,action,tool,title].some(control=>control.childElementCount!==0)||
      button.children.length!==2||button.children[0]!==title||button.children[1].tagName!=='SPAN'||
      button.children[1].childElementCount!==0||button.children[1].textContent!=='Ask again next time')return false;
    return fileControlExposed(target,modal)&&fileControlExposed(field,modal)&&fileControlExposed(button,modal)&&
      fileControlExposed(followup,modal)&&fileControlExposed(action,modal)&&fileControlExposed(tool,modal)&&fileControlExposed(title,modal)&&
      title.textContent==='Allow once'&&field.value===filePermissionPreview(preview.content).value&&target.textContent===preview.target&&
      followup.textContent===preview.followup&&action.textContent===req.actionDescription&&tool.textContent===req.toolName&&
      field.isConnected&&target.isConnected&&followup.isConnected&&button.isConnected&&modal.open;
  };
  const captureFileAllowOnce=(event:React.MouseEvent<HTMLButtonElement>)=>{
    fileActivation.current=null;
    const request=currentRequest,modal=dialog.current,button=allowOnce.current,field=filePreview.current,target=fileTarget.current,
      followup=fileFollowup.current,action=actionText.current,tool=toolText.current,title=allowOnceTitle.current;
    if(request.req.toolName!=='Workspace.createText'||request.req.category!=='workspace:new-text'||
      event.nativeEvent.isTrusted!==true||!modal||!button||!field||!target||!followup||!action||!tool||!title||
      button!==event.currentTarget||!(event.target instanceof Node)||!button.contains(event.target))return;
    const receipt=Object.freeze({request,event:event.nativeEvent,modal,button,field,target,followup,action,tool,title});
    try{if(fileIdentity(receipt)&&fileDisplayed(receipt)&&fileIdentity(receipt))fileActivation.current=receipt;}
    catch{/* No trusted capture receipt for an unverifiable presentation. */}
  };
  const handleFileAllowOnce=(event:React.MouseEvent<HTMLButtonElement>)=>{
    const receipt=fileActivation.current;fileActivation.current=null;
    const request=currentRequest;
    let approved=false;
    try{
      // Each click (including keyboard activation) must match its trusted
      // capture, current top-layer modal and raw presented controls. The
      // textarea itself may scroll; no claim that every glyph was read.
      approved=!!receipt&&receipt.request===request&&receipt.event===event.nativeEvent&&event.nativeEvent.isTrusted===true&&
        receipt.button===event.currentTarget&&fileIdentity(receipt)&&fileDisplayed(receipt)&&fileIdentity(receipt)&&
        fileDisplayed(receipt)&&fileIdentity(receipt);
    }catch{/* A changed or unreadable review is not consent. */}
    request.callback({granted:approved,scope:'once'});
  };

  return (
    <dialog
      ref={dialog}
      role="dialog" aria-modal="true" aria-labelledby="permission-required-title" aria-describedby="permission-required-description"
      onCancel={event=>{event.preventDefault();handleRespond(false,'once');}}
      onClose={()=>{if (!dialog.current?.open) handleRespond(false,'once');}}
      onKeyDown={event=>{
        if (event.key==='Escape') {
          event.preventDefault();event.stopPropagation();
          if (!event.repeat && !event.nativeEvent.isComposing) handleRespond(false,'once');
          return;
        }
        if (event.key!=='Tab' || event.ctrlKey || event.altKey || event.metaKey) return;
        // Native showModal makes the rest of the app inert. Explicit cycling
        // also keeps keyboard focus inside at the first/last control, including
        // the scrollable read-only preview.
        event.preventDefault();event.stopPropagation();
        const controls=Array.from(event.currentTarget.querySelectorAll<HTMLElement>('button:not([disabled]), [tabindex="0"]'))
          .filter(node=>node.tabIndex>=0 && !node.closest('[hidden],[inert]') && node.getClientRects().length>0);
        const next=nextPermissionFocus(controls.findIndex(node=>node===document.activeElement),controls.length,event.shiftKey);
        if (next>=0) controls[next].focus(); else heading.current?.focus({preventScroll:true});
      }}
      className="fixed inset-0 m-auto bg-bg-secondary text-text-primary border border-border-subtle w-[calc(100vw_-_2rem)] max-w-md max-h-[calc(100dvh-2rem)] rounded-2xl overflow-y-auto shadow-2xl p-6 open:flex open:flex-col [&:not([open])]:hidden animate-in slide-in-from-bottom-4 backdrop:bg-black/60 backdrop:backdrop-blur-sm"
    >
        <div className="flex items-center gap-3 text-amber-500 mb-4">
           <ShieldAlert size={28} />
           <h2 ref={heading} id="permission-required-title" tabIndex={-1} className="text-xl font-bold focus:outline-none">Permission Required</h2>
        </div>

        <p id="permission-required-description" className="text-text-secondary text-sm mb-6">
           Manus wants to <strong ref={actionText} className="text-text-primary">{currentRequest.req.actionDescription}</strong> using the <span ref={toolText} className="font-mono text-accent-purple">{currentRequest.req.toolName}</span> tool.
        </p>

        {currentRequest.req.preview?.kind === 'workspace-literal-search' && <div className="mb-5 min-w-0 rounded-lg border border-border-subtle bg-bg-primary p-3">
           <p className="text-xs text-text-tertiary">Exact selected file, literal and recipient</p>
           <p id="literal-search-preview-format" className="mt-1 text-xs text-text-tertiary">Read-only JSON preserves the exact path and literal, including whitespace and punctuation. Only matching line numbers and their count are sent.</p>
           <textarea key={currentRequest.id} ref={literalPreview} aria-label="Exact workspace literal search" aria-describedby="literal-search-preview-format"
             readOnly tabIndex={0} rows={6} value={currentRequest.req.preview.content} spellCheck={false} autoComplete="off" dir="ltr"
             className="my-2 block w-full max-h-40 resize-none overflow-auto whitespace-pre-wrap break-all rounded border border-border-subtle bg-transparent p-1 font-mono text-left text-xs text-text-primary focus-visible:outline focus-visible:outline-1 focus-visible:outline-accent-purple" />
        </div>}
        {currentRequest.req.preview?.kind === 'agent-workflow' && <div className="mb-5 min-w-0 rounded-lg border border-border-subtle bg-bg-primary p-3">
           <p className="text-xs text-text-tertiary">Exact selected local preset {currentRequest.req.category==='agent-workflow:plan'?'plan and input':'step input'}</p>
           <textarea key={currentRequest.id} ref={literalPreview} aria-label="Exact local preset review" readOnly tabIndex={0} rows={4}
             value={currentRequest.req.preview.content} spellCheck={false} autoComplete="off" dir="ltr"
             className="my-2 block w-full max-h-32 resize-none overflow-auto whitespace-pre-wrap break-all rounded border border-border-subtle bg-transparent p-1 font-mono text-left text-xs text-text-primary"/>
           <p className="text-xs text-text-tertiary">Review exact JSON. Each step needs its own approval; no input or result is sent to the model.</p>
        </div>}
        {(currentRequest.req.preview?.kind === 'agent-mcp'||currentRequest.req.preview?.kind==='agent-document'||currentRequest.req.preview?.kind==='agent-plugin') && <div className="mb-5 min-w-0 rounded-lg border border-border-subtle bg-bg-primary p-3">
           <p className="text-xs text-text-tertiary">{currentRequest.req.category==='agent-plugin:run'?'Exact selected local recipe run':currentRequest.req.category==='agent-document:read'?'Exact selected document read':currentRequest.req.category==='agent-document:transfer'?'Exact document excerpt transfer':currentRequest.req.category==='agent-mcp:call'?'Exact selected local MCP call':'Exact selected local MCP model transfer'}</p>
           <textarea key={currentRequest.id} ref={literalPreview} aria-label={currentRequest.req.preview.kind==='agent-plugin'?'Exact selected recipe review':currentRequest.req.preview.kind==='agent-document'?'Exact selected document review':'Exact selected MCP review'} readOnly tabIndex={0} rows={4}
             value={currentRequest.req.preview.content} spellCheck={false} autoComplete="off" dir="ltr"
             className="my-2 block w-full max-h-32 resize-none overflow-auto whitespace-pre-wrap break-all rounded border border-border-subtle bg-transparent p-1 font-mono text-left text-xs text-text-primary"/>
           <p className="text-xs text-text-tertiary">Review the whole exact JSON before allowing once.</p>
        </div>}
        {currentRequest.req.preview?.kind === 'utility' && <div className="mb-5 min-w-0 rounded-lg border border-border-subtle bg-bg-primary p-3">
           <p className="text-xs text-text-tertiary">Exact input for this local tool</p>
           <pre tabIndex={0} aria-label="Exact utility input" dir="ltr" className="my-2 max-h-40 overflow-auto whitespace-pre-wrap break-all text-left text-xs text-text-primary">{currentRequest.req.preview.content}</pre>
           <p className="text-xs text-text-tertiary">If approved, the result is returned to the current task.</p>
        </div>}
        {currentRequest.req.preview?.kind === 'note' && <div className="mb-5 min-w-0 rounded-lg border border-border-subtle bg-bg-primary p-3">
           <p className="text-xs text-text-tertiary">Exact selected note text</p>
           <pre tabIndex={0} aria-label="Exact memory note text" className="my-2 max-h-40 overflow-auto whitespace-pre-wrap break-all text-xs text-text-primary">{currentRequest.req.preview.content}</pre>
           <p className="text-xs text-text-tertiary">The read is scoped to this task. Review the action above to see whether text will be sent to the local model. Text already shared cannot be recalled.</p>
        </div>}
        {currentRequest.req.preview?.kind === 'attachment' && <div className="mb-5 min-w-0 rounded-lg border border-border-subtle bg-bg-primary p-3">
           <p className="text-xs text-text-tertiary">Exact extracted attachment text</p>
           <pre tabIndex={0} aria-label="Exact extracted attachment text" dir="ltr" className="my-2 max-h-40 overflow-auto whitespace-pre-wrap break-all text-left text-xs text-text-primary">{currentRequest.req.preview.content}</pre>
           <p className="text-xs text-text-tertiary">Review the entire extracted value. Only this text, not the original markup, is sent if you allow it.</p>
        </div>}
        {currentRequest.req.preview?.kind === 'workflow-review' && <WorkflowReviewTextPreview content={currentRequest.req.preview.content} requestId={currentRequest.id} />}
        {currentRequest.req.preview?.kind === 'workflow-split' && <WorkflowSplitTextPreview content={currentRequest.req.preview.content} requestId={currentRequest.id} />}
        {currentRequest.req.preview?.kind === 'workflow-parallel' && <ParallelTextPreview content={currentRequest.req.preview.content} phase={currentRequest.req.preview.phase} requestId={currentRequest.id} />}
        {currentRequest.req.preview?.kind === 'workflow-line-iteration' && <LineIterationPreview content={currentRequest.req.preview.content} phase={currentRequest.req.preview.phase} requestId={currentRequest.id} field={lineIterationField} />}
        {currentRequest.req.preview && currentRequest.req.preview.kind !== 'utility' && currentRequest.req.preview.kind !== 'note' && currentRequest.req.preview.kind !== 'attachment' && currentRequest.req.preview.kind !== 'workflow-review' && currentRequest.req.preview.kind !== 'workflow-split' && currentRequest.req.preview.kind !== 'workflow-parallel' && currentRequest.req.preview.kind !== 'workflow-line-iteration' && currentRequest.req.preview.kind !== 'workspace-literal-search' && currentRequest.req.preview.kind !== 'agent-workflow' && currentRequest.req.preview.kind !== 'agent-mcp' && currentRequest.req.preview.kind !== 'agent-document' && currentRequest.req.preview.kind !== 'agent-plugin' && <div className="mb-5 rounded-lg border border-border-subtle bg-bg-primary p-3">
           <p className="text-xs text-text-tertiary">Exact destination</p>
           <p ref={fileTarget} className="mb-2 break-all font-mono text-sm text-text-primary">{currentRequest.req.preview.target}</p>
           <FileTextPreview content={currentRequest.req.preview.content} requestId={currentRequest.id} field={filePreview} />
           <p ref={fileFollowup} className="text-xs text-text-tertiary">{currentRequest.req.preview.followup}</p>
        </div>}
        <div className="grid grid-cols-1 gap-3">
           {!currentRequest.req.onceOnly && currentRequest.req.preview?.kind!=='workflow-line-iteration' && <>
           <button
             type="button"
             onClick={() => handleRespond(true, 'always')}
             className="w-full text-left p-3 rounded-lg border border-border-subtle bg-bg-primary hover:border-accent-purple hover:bg-accent-purple/10 flex flex-col transition-colors"
           >
              <span className="font-bold text-sm">Allow always</span>
              <span className="text-xs text-text-tertiary">Remember until this app run ends or you revoke it</span>
           </button>
           <button
             type="button"
             onClick={() => handleRespond(true, 'session')}
             className="w-full text-left p-3 rounded-lg border border-border-subtle bg-bg-primary hover:border-accent-purple hover:bg-accent-purple/10 flex flex-col transition-colors"
           >
              <span className="font-bold text-sm">Allow this session</span>
              <span className="text-xs text-text-tertiary">Grant until you close the app</span>
           </button>
           </>}
           <button
             type="button"
             ref={allowOnce}
             onClickCapture={event=>{captureFileAllowOnce(event);capturePresetAllowOnce(event);}}
             onClick={event => {
               const preview=currentRequest.req.preview;
               if(exactAgentReview(preview?.kind)){handlePresetAllowOnce(event);return;}
               if(preview?.kind==='workspace-literal-search'){handleAllowOnce(event);return;}
               if(currentRequest.req.toolName==='Workspace.createText'&&currentRequest.req.category==='workspace:new-text'){handleFileAllowOnce(event);return;}
               if(preview?.kind==='workflow-line-iteration'){
                 if(!event.nativeEvent.isTrusted)return;
                 const node=dialog.current,field=lineIterationField.current,button=event.currentTarget;
                 let exact=false;
                 try{exact=!!node?.open&&node.matches(':modal')&&button.isConnected&&node.contains(button)&&!!field?.isConnected&&node.contains(field)&&field.readOnly&&field.value===preview.content;}catch{/* Refuse an unreadable preview. */}
                 // A reentrant abort or replaced prompt cannot grant the old operation.
                 if(!exact||currentRequest.req.signal?.aborted||!pending.current.has(currentRequest.id)||node!==dialog.current||field!==lineIterationField.current){
                   handleRespond(false,'once');return;
                 }
               }
               handleRespond(true,'once');
             }}
             className="w-full text-left p-3 rounded-lg border border-border-subtle bg-bg-primary hover:border-accent-purple hover:bg-accent-purple/10 flex flex-col transition-colors"
           >
              <span ref={allowOnceTitle} className="font-bold text-sm">Allow once</span>
              <span className="text-xs text-text-tertiary">Ask again next time</span>
           </button>
           <button
             type="button"
             onClick={() => handleRespond(false, 'once')}
             className="w-full text-left p-3 rounded-lg border border-red-500/50 bg-red-500/10 hover:border-red-500 hover:bg-red-500/20 flex flex-col transition-colors mt-2"
           >
              <span className="font-bold text-red-500 text-sm">Deny</span>
              <span className="text-xs text-red-500/70">Block this action</span>
           </button>
           {canStopTask(currentRequest.req.signal) && (
             <button
               type="button"
               onClick={() => onStopTask(currentRequest.req.signal)}
               className="w-full text-left p-3 rounded-lg border border-border-subtle bg-bg-primary hover:bg-bg-tertiary transition-colors flex flex-col"
             >
               <span className="font-bold text-sm">{stopLabel?.(currentRequest.req.signal) ?? 'Stop task'}</span>
               <span className="text-xs text-text-tertiary">Cancel the run without granting access</span>
             </button>
           )}
        </div>
        <p className="mt-4 text-xs text-text-tertiary">Esc denies this request. Select an action to continue.</p>
    </dialog>
  );
};

