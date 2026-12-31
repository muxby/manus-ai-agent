/** localStorage has no multi-key transactions. Check the consent generation
 * on both sides of the write. If a concurrent tab revoked it, remove this
 * exact abandoned snapshot without deliberately removing another generation.
 * A process crash can interrupt cleanup; startup independently prunes orphans.
 * This is logical deletion, not filesystem-level secure erasure. */
export function writeWhileEnrolled(s:Storage,consentKey:string,cacheKey:string,generation:string,encoded:string):boolean{
  if(s.getItem(consentKey)!==generation)return false;
  s.setItem(cacheKey,encoded);
  if(s.getItem(consentKey)===generation)return true;
  if(s.getItem(cacheKey)===encoded)s.removeItem(cacheKey);
  return false;
}
