/** Model output is text, not a navigation or resource-loading instruction.
 * Even accepted HTTP(S) values are displayed only as selectable text. */
export const MAX_MARKDOWN_URL_CHARS=4096;
export function displayedMarkdownUrl(value:unknown):string|undefined{
  if(typeof value!=='string'||!value||value.length>MAX_MARKDOWN_URL_CHARS||
    !/^https?:\/\//i.test(value)||
    /[\\\p{Cc}\p{Cf}\p{White_Space}\uD800-\uDFFF]/u.test(value)||
    /%(?:0[0-9a-f]|1[0-9a-f]|7f|5c)/i.test(value))return;
  try{
    const authority=value.slice(value.indexOf('//')+2).split(/[/?#]/,1)[0];
    if(!authority||authority.includes('@'))return;
    const parsed=new URL(value);
    if((parsed.protocol!=='http:'&&parsed.protocol!=='https:')||!parsed.hostname||parsed.username||parsed.password)return;
    return value;
  }catch{return;}
}

/** Only the link/image text renderers receive validated URL-shaped strings.
 * Everything else is blocked, including relative and custom-scheme URLs. */
export function inertMarkdownUrlTransform(value:string,key:string):string {
  return key==='href'||key==='src'?displayedMarkdownUrl(value)??'':'';
}
