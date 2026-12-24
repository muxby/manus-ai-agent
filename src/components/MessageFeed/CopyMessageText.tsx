import { useEffect, useRef, useState } from 'react';
import { Copy, Check } from 'lucide-react';

/** Explicit user action only; never reads the clipboard or sends output. */
export async function copyOutputText(text:string,clipboard:Pick<Clipboard,'writeText'>|undefined):Promise<boolean>{
  try{
    if(!clipboard)return false;
    await clipboard.writeText(text);
    return true;
  }catch{return false;}
}

export function CopyMessageText({text}:{text:string}){
  const [result,setResult]=useState<'idle'|'copied'|'failed'>('idle');
  const generation=useRef(0);
  useEffect(()=>{
    generation.current++;
    setResult('idle');
    return ()=>{generation.current++;};
  },[text]);
  const copy=async()=>{
    const owner=++generation.current;
    let copied=false;
    try{copied=await copyOutputText(text,navigator.clipboard);}catch{/* truthful failure */}
    if(generation.current===owner)setResult(copied?'copied':'failed');
  };
  return <span className="inline-flex items-center gap-1 normal-case tracking-normal">
    <button type="button" aria-label="Copy response text" onClick={()=>void copy()}
      className="inline-flex items-center gap-1 rounded px-2 py-1 text-text-tertiary hover:text-text-secondary hover:bg-hover-overlay">
      {result==='copied'?<Check size={12}/>:<Copy size={12}/>} Copy text
    </button>
    {result!=='idle'&&<span role="status" className="max-w-40">{result==='copied'?'Copied.':'Copy unavailable. Select the response text instead.'}</span>}
  </span>;
}
