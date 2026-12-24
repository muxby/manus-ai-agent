export type FilePermissionPreview = Readonly<{format:'text'|'json-string'|'empty';value:string;rows:number}>;

/** A textarea exposes its visible read-only value to assistive technology,
 * including WebView2's accessibility provider. HTML textareas normalize CR
 * and CRLF, though file proposals preserve those bytes. In that case show a
 * complete reversible JSON string instead, with an explicit format notice.
 * No proposal is rewritten, trimmed, shortened or duplicated in hidden DOM. */
export function filePermissionPreview(content:string):FilePermissionPreview {
  const format=content.length===0?'empty':content.includes('\r')?'json-string':'text';
  const value=format==='json-string'?JSON.stringify(content):content;
  // A compact field that scrolls, not an expanded dialog or capped text.
  const lines=value.split('\n').length;
  const rows=Math.min(8,Math.max(2,lines,Math.ceil(value.length/64)));
  return {format,value,rows};
}
