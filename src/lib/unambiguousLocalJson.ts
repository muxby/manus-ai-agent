/** Strict bounded JSON envelope scan: duplicate decoded object keys and
 * prototype keys are refused even if JSON.parse would accept them. Callers
 * retain their own byte limits, exact shape checks and fixed errors. */
export function parseUnambiguousLocalJson(text:string,bad:()=>Error):unknown {
  let parsed:unknown;
  try{parsed=JSON.parse(text);}catch{throw bad();}
  let i=0,nodes=0;
  function ws(){while(i<text.length&&/[ \t\r\n]/.test(text[i]))i++;}
  function str(){
    const start=i++;
    while(i<text.length){
      if(text[i++]==='\\'){i++;continue;}
      if(text[i-1]==='"'){
        const val=JSON.parse(text.slice(start,i));
        if(typeof val!=='string'||/[\uD800-\uDFFF]/u.test(val))throw bad();
        return val;
      }
    }
    throw bad();
  }
  function scan(depth:number):void{
    if(depth>16||++nodes>32_768)throw bad();
    ws();
    if(text[i]==='"'){str();return;}
    if(text[i]==='{'){
      i++;ws();if(text[i]==='}'){i++;return;}
      const seen=new Set<string>();
      for(;;){
        ws();const key=str();if(seen.has(key)||['__proto__','constructor','prototype'].includes(key))throw bad();
        seen.add(key);ws();i++;scan(depth+1);ws();if(text[i++]==='}')return;
      }
    }
    if(text[i]==='['){
      i++;ws();if(text[i]===']'){i++;return;}
      for(;;){scan(depth+1);ws();if(text[i++]===']')return;}
    }
    const start=i;while(i<text.length&&!/[ \t\r\n,}\]]/.test(text[i]))i++;
    const token=text.slice(start,i);
    if(['true','false','null'].includes(token))return;
    if(!Number.isFinite(Number(token)))throw bad();
  }
  scan(0);ws();if(i!==text.length)throw bad();
  return parsed;
}
