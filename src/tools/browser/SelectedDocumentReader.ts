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

export class SelectedDocumentReader{
  private review?:ReadReview;
  private pending?:AbortController;
  constructor(private readonly applicationHref:()=>string,private readonly owns:()=>boolean){}
  cancel(){this.review=undefined;const old=this.pending;this.pending=undefined;old?.abort();}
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
      current();const receipt=Object.freeze({source:exact.url,bytes:size,text});issuedEvidence.add(receipt);return receipt;
    }catch(e){
      if(ctrl.signal.aborted||!this.owns())throw expired();
      if(e instanceof TypeError)throw Error('The document could not be read. Check the source and its cross-origin policy. No fallback or retry was attempted.');
      throw e;
    }finally{clearTimeout(deadline);void reader?.cancel().catch(()=>{});if(this.pending===ctrl)this.pending=undefined;}
  }
}
