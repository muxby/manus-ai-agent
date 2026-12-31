import {trustedIntegrationClick} from '../../lib/integrationConfirmation';
import {exactSelectedDisclosure} from '../../lib/selectedIntegrationDisclosure';
import {useEffect,useRef,useState} from 'react';
import {handoffSelectedDocument} from '../../agent-core/agentSelectedMcp';
import {bundledDocuments,SelectedDocumentReader,type DocumentChoice,type ReadEvidence,type ReadReview,type RelatedDocument} from '../../tools/browser/SelectedDocumentReader';
const button='rounded-lg border border-border-subtle px-3 py-1.5 text-xs hover:bg-bg-tertiary disabled:opacity-40';
export function SelectedDocumentReaderPanel({owns}:{owns:()=>boolean}){
  const host=useRef<HTMLElement>(null),allowButton=useRef<HTMLButtonElement>(null),stageButton=useRef<HTMLButtonElement>(null);
  const latest=useRef(owns);latest.current=owns;
  const [reader]=useState(()=>new SelectedDocumentReader(()=>window.location.href,()=>!document.hidden&&latest.current()));
  const [source,setSource]=useState('getting-started'),[number,setNumber]=useState('8259'),[review,setReview]=useState<ReadReview>();
  const [reviewChoice,setReviewChoice]=useState<DocumentChoice>();
  const linkButtons=useRef(new Map<RelatedDocument,HTMLButtonElement>());
  const [evidence,setEvidence]=useState<ReadEvidence>(),[busy,setBusy]=useState(false),[error,setError]=useState('');
  const version=useRef(0),exactUrl=useRef<HTMLElement>(null),questionEl=useRef<HTMLTextAreaElement>(null);
  const [question,setQuestion]=useState(''),[notice,setNotice]=useState('');
  const reset=()=>{version.current++;reader.cancel();setQuestion('');setNotice('');setReview(undefined);setReviewChoice(undefined);setEvidence(undefined);setError('');setBusy(false);};
  useEffect(()=>{
    const hide=()=>{if(document.hidden)reset();};const leave=()=>reset();
    document.addEventListener('visibilitychange',hide);window.addEventListener('pagehide',leave);
    return ()=>{version.current++;reader.cancel();document.removeEventListener('visibilitychange',hide);window.removeEventListener('pagehide',leave);};
  },[reader]);
  const choose=()=>{reset();try{
    const choice:DocumentChoice=source==='rfc'?{kind:'rfc',number}:{kind:'bundled',id:source as keyof typeof bundledDocuments};
    setReview(reader.prepare(choice));setReviewChoice(choice);
  }catch(e){setError(e instanceof Error?e.message:'Unsupported document.');}};
  const chooseRelated=(from:ReadEvidence,link:RelatedDocument)=>{
    try{
      const target=reader.prepareRelated(from,link);version.current++;setEvidence(undefined);setQuestion('');setNotice('');setError('');
      setSource(link.choice.kind==='rfc'?'rfc':link.choice.id);if(link.choice.kind==='rfc')setNumber(link.choice.number);
      setReviewChoice(link.choice);setReview(target);
    }catch{reset();setError('This related document review has expired. Read its source again.');}
  };
  const stage=()=>{
    if(!review||!reviewChoice||busy||!owns()||document.hidden)return;
    const stamp=version.current,address=exactUrl.current,root=host.current;
    const valid=()=>stamp===version.current&&owns()&&!document.hidden&&reader.currentReview(review)&&host.current===root&&exactUrl.current===address&&
      exactSelectedDisclosure(root,address,review.url)&&exactUrl.current===address&&questionEl.current?.value===question&&stamp===version.current&&owns();
    if(!valid())return;
    try{
      handoffSelectedDocument(reviewChoice,review,question,new AbortController().signal,valid);
      reset();setNotice('Document task added to the composer. Send it when ready. No document or model request was made.');
    }catch{setError('Could not prepare this document task. Check that the composer is empty, the question is plain text of at most 1 KiB and the selected local Ollama model and access point are saved.');}
  };
  const read=async()=>{if(!review||busy)return;const stamp=version.current;setReview(undefined);setReviewChoice(undefined);setBusy(true);
    try{const actual=await reader.read(review);if(stamp===version.current&&owns()&&!document.hidden)setEvidence(actual);}
    catch(e){if(stamp===version.current&&owns())setError(e instanceof Error?e.message:'Read failed.');}
    finally{if(stamp===version.current)setBusy(false);}
  };
  return <section ref={host} aria-label="Selected text document reader" className="space-y-2 rounded-lg border border-border-subtle p-3">
    <h3 className="text-sm font-semibold">Read a text document</h3><p className="text-xs text-text-secondary">Read one guide or public RFC. Each read and eligible related document needs a fresh approval. A page cannot trigger actions. An agent task also needs separate permission to send a text excerpt to the selected local model.</p>
    <label className="block text-xs">Document <select aria-label="Document" className="rounded bg-bg-primary p-1" value={source} onChange={e=>{reset();setSource(e.target.value);}}>
      {Object.entries(bundledDocuments).map(([id,name])=><option key={id} value={id}>{name}</option>)}<option value="rfc">Public RFC by number</option></select></label>
    {source==='rfc'&&<label className="block text-xs">RFC number <input className="rounded bg-bg-primary p-1" maxLength={5} value={number} onChange={e=>{reset();setNumber(e.target.value);}}/></label>}
    <button type="button" className={button} disabled={busy||!!review} onClick={choose}>Review document address</button>
    {review&&<div aria-label="Document read permission" className="space-y-2 text-xs"><p>Allow one credential-free GET to exactly:</p><code ref={exactUrl} dir="ltr" className="break-all">{review.url}</code>
      <p>No cookies, redirects, scripts, linked pages or model transfer. Limit 128 KiB.</p><div className="flex gap-2">
      <button type="button" className={button} ref={allowButton} onClick={e=>{const address=exactUrl.current,root=host.current;if(trustedIntegrationClick(e,allowButton.current,root,owns)&&reader.currentReview(review)&&exactSelectedDisclosure(root,address,review.url)&&host.current===root&&exactUrl.current===address&&owns())void read();}}>Allow one read</button><button type="button" className={button} onClick={reset}>Deny read</button></div>
      <label className="block">Question for the local document model <textarea ref={questionEl} value={question} maxLength={1024}
        className="block w-full rounded bg-bg-primary p-2" onChange={e=>setQuestion(e.target.value)}/></label>
      <button type="button" className={button} disabled={!question.trim()} ref={stageButton} onClick={e=>{if(trustedIntegrationClick(e,stageButton.current,host.current,owns))stage();}}>Add selected document task to composer</button>
      <p>Send the opaque reference from the composer. The read and the exact local model transfer will be reviewed separately.</p></div>}
    {busy&&<button type="button" className={button} onClick={reset}>Stop document read</button>}
    {evidence&&<div aria-label="Untrusted document" className="space-y-1 text-xs"><p>Untrusted source text · {evidence.bytes} bytes</p><code className="break-all">{evidence.source}</code>
      <pre className="max-h-64 overflow-auto whitespace-pre-wrap break-words rounded bg-bg-primary p-2">{evidence.text}</pre>
      {reader.relatedLinks(evidence).length>0&&<div aria-label="Related text documents" className="space-y-1">
        <p>Untrusted references to eligible same-origin text documents. Selecting one opens a new address review only.</p>
        {reader.relatedLinks(evidence).map(link=><button key={link.target.url} type="button" className={button+' block break-all text-left'}
          ref={control=>{if(control)linkButtons.current.set(link,control);else linkButtons.current.delete(link);}}
          onClick={event=>{if(trustedIntegrationClick(event,linkButtons.current.get(link)??null,host.current,owns)&&
            exactSelectedDisclosure(host.current,event.currentTarget,link.target.url)&&linkButtons.current.get(link)===event.currentTarget&&reader.relatedLinks(evidence).includes(link))chooseRelated(evidence,link);}}>{link.target.url}</button>)}
      </div>}</div>}
    {notice&&<p role="status" className="text-xs">{notice}</p>}
    {error&&<p role="alert" className="text-xs">{error}</p>}
  </section>;
}
