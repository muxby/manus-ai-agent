import {useLayoutEffect,useRef,useState,type MouseEvent} from 'react';
import {loadPresetInventory,WORKFLOW_PRESETS_KEY,type PresetInventory} from '../workflows/workflowPresets';
import {WorkflowSchedulePanel} from '../workflows/WorkflowSchedulePanel';
import {composerDrafts,type ComposerDraftScope} from '../../lib/composerDrafts';
import {useAgentStore} from '../../store/useAgentStore';
import {parseAgentWorkflowRequest,presetTaskObjective,prepareAgentPreset,workflowPresetInvalid,type PreparedAgentPreset} from '../../agent-core/agentWorkflowPreset';

export function AgentWorkflowPresetTask({scope,ready,onPrepared}:{scope:ComposerDraftScope;ready:boolean;onPrepared:(selection:PreparedAgentPreset,command:string)=>void}){
  const [inventory,setInventory]=useState<PresetInventory>();
  const [opened,setOpened]=useState(false),[name,setName]=useState(''),[text,setText]=useState(''),[notice,setNotice]=useState('');
  const host=useRef<HTMLDivElement>(null),picker=useRef<HTMLSelectElement>(null),input=useRef<HTMLTextAreaElement>(null),apply=useRef<HTMLButtonElement>(null);
  const ownerCurrent=()=>composerDrafts.isCurrent(scope)&&scope.owner===useAgentStore.getState().currentSessionId&&
    useAgentStore.getState().view==='workspace'&&!document.hidden&&document.visibilityState==='visible';
  const current=()=>ready&&ownerCurrent()&&composerDrafts.snapshot(scope).text==='';
  useLayoutEffect(()=>{setOpened(false);setInventory(undefined);setName('');setText('');setNotice('');},[scope]);
  const open=(event:MouseEvent<HTMLButtonElement>)=>{
    if(!event.nativeEvent.isTrusted||!current())return;
    try{setInventory(loadPresetInventory(localStorage));setOpened(true);setName('');setText('');setNotice('');}
    catch{setNotice('Saved presets could not be read. Review them in Workflows.');}
  };
  const submit=(event:MouseEvent<HTMLButtonElement>)=>{
    const button=event.currentTarget,group=host.current,selected=picker.current,field=input.current;
    if(!event.nativeEvent.isTrusted||button!==apply.current||!group?.isConnected||!group.contains(button)||
      !selected?.isConnected||!field?.isConnected||!group.contains(selected)||!group.contains(field)||
      !current()||!inventory||selected.value!==name||field.value!==text||button.disabled)return;
    try{
      const command=presetTaskObjective(name,text),request=parseAgentWorkflowRequest(command)!;
      const exact=prepareAgentPreset(request);
      if(exact.raw!==inventory.raw)throw Error('Saved presets changed. Close this form and choose again.');
      const expected=composerDrafts.snapshot(scope);
      const live=()=>current()&&apply.current===button&&host.current===group&&picker.current===selected&&input.current===field&&
        selected.value===name&&field.value===text&&localStorage.getItem(WORKFLOW_PRESETS_KEY)===inventory.raw&&current();
      const outcome=composerDrafts.appendReviewed(scope,expected,command,new AbortController().signal,live);
      if(outcome!=='applied'){setNotice('The current draft changed. Nothing was submitted.');return;}
      setOpened(false);setInventory(undefined);setName('');setText('');setNotice('Prepared only. Review the composer and Send the task to request approvals.');onPrepared(exact,command);
    }catch(error){setNotice(error instanceof Error?error.message:workflowPresetInvalid);}
  };
  return <div ref={host} className="flex flex-wrap items-center gap-2 text-xs text-text-tertiary">
    {!opened?<button type="button" disabled={!ready} onClick={open}
      className="rounded border border-border-subtle px-2 py-1 hover:text-text-primary disabled:opacity-40">Use saved text workflow</button>:
      <div role="group" aria-label="Prepare a saved text workflow task" className="w-full space-y-2 rounded-lg border border-border-subtle p-2">
        <p>Choose a saved bounded text preset. The normal task asks the configured local model to propose only its name, then shows the exact plan and each local step for approval. No workflow input is sent to the model. No task or approval is started here.</p>
        <select ref={picker} aria-label="Saved text workflow preset" className="w-full rounded border border-border-subtle bg-bg-primary px-2 py-1"
          value={name} onChange={event=>{setName(event.currentTarget.value);setNotice('');}}>
          <option value="">Choose a preset</option>{inventory?.entries.map(entry=><option key={entry.name} value={entry.name}>{entry.name}</option>)}
        </select>
        {!inventory?.entries.length&&<p>Save a supported bounded text preset in Workflows first.</p>}
        <textarea ref={input} aria-label="Exact workflow task input" rows={3} maxLength={2048} value={text}
          onChange={event=>setText(event.currentTarget.value)} className="w-full rounded border border-border-subtle bg-bg-primary p-2"/>
        <div className="flex gap-2">
          <button ref={apply} type="button" disabled={!ready||!name||!text.trim()} onClick={submit}
            className="rounded border border-border-subtle px-2 py-1 disabled:opacity-40">Prepare workflow task</button>
          <button type="button" onClick={()=>{setOpened(false);setInventory(undefined);setName('');setText('');setNotice('');}}>Close workflow task form</button>
        </div>
      </div>}
    {!opened&&<WorkflowSchedulePanel ready={ready} current={ownerCurrent} canPrepare={current} onChoose={(library,preset)=>{
      setInventory(library);setName(preset);setText('');setOpened(true);setNotice('Enter the exact input, then prepare and send if you choose. No workflow has started.');
    }}/>}
    {notice&&<p role="status">{notice}</p>}
  </div>;
}
