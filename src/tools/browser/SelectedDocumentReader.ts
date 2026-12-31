/** One explicitly reviewed read. This is not a generic URL fetch, crawler or HTML renderer. */
export const bundledDocuments=Object.freeze({
  'getting-started':'Getting started',
  'local-text-plugins':'Local text plugins',
});
export type DocumentChoice=Readonly<{kind:'bundled';id:keyof typeof bundledDocuments}|{kind:'rfc';number:string}>;
export type ReadReview=Readonly<{url:string;label:string}>;
export type ReadEvidence=Readonly<{source:string;bytes:number;text:string}>;
const issuedEvidence=new WeakSet<ReadEvidence>();
export function isActualDocumentEvidence(value:ReadEvidence){return issuedEvidence.has(value);}
export const maxDocumentBytes=128*1024;
const unsupported=()=>Error('Choose a bundled text guide or a numeric RFC document.');
const expired=()=>Error('This read was canceled or its review is no longer current.');
const invalidText=()=>Error('This source did not return a supported UTF-8 plain-text document.');
export function selectedDocument(choice:DocumentChoice,applicationHref:string):ReadReview{
  if(choice?.kind==='rfc'&&typeof choice.number==='string'&&/^[1-9]\d{0,4}$/.test(choice.number)){
    return Object.freeze({url:'https://www.rfc-editor.org/rfc/rfc'+choice.number+'.txt',label:'RFC '+choice.number});
  }
  if(choice?.kind==='bundled'&&Object.hasOwn(bundledDocuments,choice.id)){
    const app=new URL(applicationHref);
    if(!['https:','http:'].includes(app.protocol)||app.username||app.password)throw unsupported();
    return Object.freeze({url:new URL('/browser-reader/'+choice.id+'.txt',app.origin).href,label:bundledDocuments[choice.id]});
  }
  throw unsupported();
}

/** Links are suggestions from untrusted actual text, never general navigation.
 * Only these canonical fixed choices, on the reviewed source's same origin,
 * can become a new explicit review. The helper itself grants no authority. */
export type RelatedDocument=Readonly<{choice:DocumentChoice;target:ReadReview}>;
export function relatedDocumentChoices(source:string,text:string,applicationHref:string):readonly RelatedDocument[]{
  const found:RelatedDocument[]=[],seen=new Set<string>();
  if(typeof text!=='string'||text.length>maxDocumentBytes||new TextEncoder().encode(text).length>maxDocumentBytes)return Object.freeze(found);
  let src:URL;
  try{src=new URL(source);}catch{return Object.freeze(found);}
  const matchRfc=(path:string)=>/^\/rfc\/rfc([1-9]\d{0,4})\.txt$/.exec(path);
  const matchLocal=(path:string)=>/^\/browser-reader\/(getting-started|local-text-plugins)\.txt$/.exec(path);
  const valid=(path:string):DocumentChoice|undefined=>{
    if(src.origin==='https://www.rfc-editor.org'){
      const match=matchRfc(path);return match?Object.freeze({kind:'rfc',number:match[1]}):undefined;
    }
    const match=matchLocal(path);return match?Object.freeze({kind:'bundled',id:match[1] as keyof typeof bundledDocuments}):undefined;
  };
  try{
    const original=valid(src.pathname);
    if(!original||selectedDocument(original,applicationHref).url!==source)return Object.freeze(found);
    for(const token of text.split(/\s+/u)){
      // Match the entire literal token, not a substring of a URL, encoded,
      // credentialed, cross-origin, or normalized alternate URL.
      const path=token.startsWith(src.origin+'/')?token.slice(src.origin.length):token;
      const choice=valid(path);if(!choice)continue;
      const target=selectedDocument(choice,applicationHref);
      if(new URL(target.url).origin!==src.origin||target.url===source||seen.has(target.url)||
          (token!==target.url&&token!==new URL(target.url).pathname))continue;
      seen.add(target.url);found.push(Object.freeze({choice,target}));if(found.length===16)break;
    }
  }catch{return Object.freeze([]);}
  return Object.freeze(found);
}

export class SelectedDocumentReader{
  private review?:ReadReview;
  private pending?:AbortController;
  private latestEvidence?:ReadEvidence;
  private related:readonly RelatedDocument[]=Object.freeze([]);
  constructor(private readonly applicationHref:()=>string,private readonly owns:()=>boolean){}
  cancel(){this.review=undefined;this.latestEvidence=undefined;this.related=Object.freeze([]);const old=this.pending;this.pending=undefined;old?.abort();}
  currentReview(exact:ReadReview){return this.review===exact&&!this.pending&&this.owns();}
  relatedLinks(evidence:ReadEvidence){
    return this.owns()&&evidence===this.latestEvidence&&issuedEvidence.has(evidence)&&!this.pending?this.related:Object.freeze([]);
  }
  prepareRelated(evidence:ReadEvidence,related:RelatedDocument){
    if(!this.relatedLinks(evidence).includes(related))throw expired();
    const exact=selectedDocument(related.choice,this.applicationHref());
    if(exact.url!==related.target.url||exact.label!==related.target.label||new URL(exact.url).origin!==new URL(evidence.source).origin||
      !this.relatedLinks(evidence).includes(related))throw expired();
    // Consumes the reviewed source and every old link; a new GET still
    // needs the separate precise permission for this newly reviewed address.
    return this.prepare(related.choice);
  }
  prepare(choice:DocumentChoice){
    this.cancel();if(!this.owns())throw expired();
    const exact=selectedDocument(choice,this.applicationHref());this.review=exact;return exact;
  }
  async read(exact:ReadReview):Promise<ReadEvidence>{
    if(!this.owns()||!exact||this.review!==exact||this.pending){throw expired();}
    this.review=undefined;
    const ctrl=new AbortController();this.pending=ctrl;
    const deadline=setTimeout(()=>ctrl.abort(),8000);
    const current=()=>{if(this.pending!==ctrl||ctrl.signal.aborted||!this.owns())throw expired();};
    let reader:ReadableStreamDefaultReader<Uint8Array>|undefined;
    try{
      current();
      const response=await fetch(exact.url,{method:'GET',credentials:'omit',mode:'cors',redirect:'error',
        referrerPolicy:'no-referrer',cache:'no-store',headers:{Accept:'text/plain'},signal:ctrl.signal});
      try{
        current();
        if(response.status!==200||response.redirected||response.url!==exact.url)throw Error('The selected document could not be read. Redirects and alternate destinations are not permitted.');
        if(!/^text\/plain(?:\s*;\s*charset\s*=\s*"?(?:utf-8|us-ascii)"?)?$/i.test((response.headers.get('content-type')??'').trim()))throw invalidText();
        if(Number(response.headers.get('content-length'))>maxDocumentBytes)throw Error('The document exceeds 128 KiB.');
      }catch(e){void response.body?.cancel().catch(()=>{});throw e;}
      reader=response.body?.getReader();if(!reader)throw invalidText();
      let size=0,text='';const decode=new TextDecoder('utf-8',{fatal:true});
      while(true){const {done,value}=await reader.read();current();if(done)break;
        size+=value.byteLength;if(size>maxDocumentBytes)throw Error('The document exceeds 128 KiB.');
        try{text+=decode.decode(value,{stream:true});}catch{throw invalidText();}
      }
      try{text+=decode.decode();}catch{throw invalidText();}
      text=text.replace(/\r\n/g,'\n').replace(/\f/g,'\n\n');
      if(!text.trim()||/[\x00-\x08\x0b-\x1f\x7f-\x9f\p{Cf}\u2028\u2029]/u.test(text))throw invalidText();
      current();const receipt=Object.freeze({source:exact.url,bytes:size,text});
      const related=relatedDocumentChoices(receipt.source,receipt.text,this.applicationHref());
      current();issuedEvidence.add(receipt);this.latestEvidence=receipt;this.related=related;return receipt;
    }catch(e){
      if(ctrl.signal.aborted||!this.owns())throw expired();
      if(e instanceof TypeError)throw Error('The document could not be read. Check the source and its cross-origin policy. No fallback or retry was attempted.');
      throw e;
    }finally{clearTimeout(deadline);void reader?.cancel().catch(()=>{});if(this.pending===ctrl)this.pending=undefined;}
  }
}
