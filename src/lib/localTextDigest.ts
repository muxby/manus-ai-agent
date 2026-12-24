/** Bounded SHA-256 for explicitly provided nonsecret text only.
 * No OS paths, password handling, network, or fallback hash algorithm. */
export const MAX_TEXT_DIGEST_BYTES=4096;

export function textDigestBytes(text:unknown):Uint8Array<ArrayBuffer> {
  // Reject oversize strings before encoding and lone surrogates before
  // TextEncoder could silently replace them with a different character.
  if(typeof text!=='string'||text.length>MAX_TEXT_DIGEST_BYTES||/[\ud800-\udfff]/u.test(text)) {
    throw Error('Use valid Unicode text of at most 4 KiB (4,096 UTF-8 bytes).');
  }
  const data=new TextEncoder().encode(text);
  if(data.byteLength>MAX_TEXT_DIGEST_BYTES)throw Error('Use valid Unicode text of at most 4 KiB (4,096 UTF-8 bytes).');
  // Copy into an owned ArrayBuffer for Web Crypto BufferSource typing.
  const owned=new Uint8Array(new ArrayBuffer(data.byteLength));
  owned.set(data);
  return owned;
}

export async function sha256Text(text:unknown,algorithm:unknown='sha256'):Promise<string>{
  if(algorithm!=='sha256')throw Error('Only SHA-256 is supported for text integrity checks.');
  const data=textDigestBytes(text);
  const subtle=globalThis.crypto?.subtle;
  if(!subtle||typeof subtle.digest!=='function')throw Error('SHA-256 is unavailable in this app context; no digest was produced.');
  let result:ArrayBuffer;
  try {result=await subtle.digest('SHA-256',data);}
  catch {throw Error('SHA-256 failed in this app context; no digest was produced.');}
  if(result.byteLength!==32)throw Error('SHA-256 returned an invalid digest length.');
  return Array.from(new Uint8Array(result),b=>b.toString(16).padStart(2,'0')).join('');
}
