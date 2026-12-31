import {useLayoutEffect,useRef,useState,type MouseEvent} from 'react';
import {handoffSelectedMcp,selectedMcpPrimary,selectedMcpQuestion,selectedMcpUnavailable} from '../../agent-core/agentSelectedMcp';
import type {ManualProposal} from '../../agent-core/mcp/ManualToolContract';
import {hasSelectedLocalMcpManifest} from '../../agent-core/mcp/MCPClient';
export function AgentMcpDraftHandoff({proposal,signal,current}:{proposal:ManualProposal;signal:AbortSignal;current:()=>boolean}){
  const [question,setQuestion]=useState(''),[notice,setNotice]=useState(''),[opened,setOpened]=useState(false);
  const input=useRef<HTMLTextAreaElement>(null),group=useRef<HTMLDivElement>(null);
  const primary=()=>{try{return selectedMcpPrimary();}catch{return undefined;}};
  const recipient=primary();
  useLayoutEffect(()=>{setQuestion('');setNotice('');setOpened(false);},[proposal,signal]);
  const add=(event:MouseEvent<HTMLButtonElement>)=>{
    const field=input.current,host=group.current,button=event.currentTarget;
    if(!event.nativeEvent.isTrusted||button.disabled||!field||!host?.isConnected||!host.contains(field)||!host.contains(button)||
      field.value!==question||!recipient||signal.aborted||!current())return;
    try{
      const selected=primary();
      if(!selected||selected.endpoint!==recipient.endpoint||selected.model!==recipient.model||selected.numPredict!==recipient.numPredict)throw Error(selectedMcpUnavailable);
      handoffSelectedMcp(proposal,question,signal,()=>field===input.current&&field.value===question&&host===group.current&&
        host.isConnected&&host.contains(button)&&host.contains(field)&&current());
    }catch(error){setNotice(error instanceof Error?error.message:selectedMcpUnavailable);}
  };
  if(!hasSelectedLocalMcpManifest(proposal.manifest))return <p className="mt-2 text-text-tertiary">Selected agent tasks need unambiguous discovery responses from the exact local MCP endpoint. This report is available for legacy manual review only. Test and discover again before selecting a task.</p>;
  return <div ref={group} className="mt-2 space-y-2 rounded border border-border-subtle p-2">
    {!opened?<button type="button" className="rounded border border-border-subtle px-2 py-1" onClick={event=>{if(event.nativeEvent.isTrusted&&current())setOpened(true);}}>Prepare selected MCP agent task</button>:
      <>
        <p>Use this exact selected tool and arguments in an ordinary task. The call requires fresh permission, then a separate review before its eligible result reaches your local model. No call or task starts here. Do not use secret data. Loopback is only the first hop.</p>
        {recipient?<p>Selected primary: {recipient.model} ({recipient.endpoint})</p>:<p>Save a supported primary Ollama model and its exact loopback access point first.</p>}
        <label className="block">Question for the approved result
          <textarea ref={input} value={question} onChange={event=>{setQuestion(event.currentTarget.value);setNotice('');}} maxLength={1024} rows={3}
            className="mt-1 block w-full rounded border border-border-subtle bg-bg-tertiary p-2"/>
        </label>
        <button type="button" className="rounded border border-border-subtle px-2 py-1 disabled:opacity-40"
          disabled={!recipient||!selectedMcpQuestion(question)} onClick={add}>Add selected MCP task to composer</button>
        <button type="button" className="ml-2" onClick={()=>{setOpened(false);setQuestion('');setNotice('');}}>Close task preparation</button>
      </>}
    {notice&&<p role="status">{notice}</p>}
  </div>;
}
