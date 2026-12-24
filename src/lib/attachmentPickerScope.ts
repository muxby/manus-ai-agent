/** One DOM chooser belongs to exactly the session that rendered it.
 * Changing sessions replaces the input rather than reusing an in-flight
 * OS picker. A detached or stale event must not attach or revoke anything. */
export function attachmentPickerKey(sessionId:string|null):string{
  return sessionId===null?'attachment:draft':`attachment:session:${sessionId}`;
}
export function acceptsAttachmentPickerResult<T extends {isConnected:boolean}>(
  target:T,mounted:T|null,renderedOwner:string|null,currentOwner:string|null,
):boolean{
  return target===mounted&&target.isConnected&&renderedOwner===currentOwner;
}
