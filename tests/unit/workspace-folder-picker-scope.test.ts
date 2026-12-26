import { describe, expect, it, vi } from 'vitest';
import { WorkspaceFolderPickerScope,folderPickerOwnerCurrent,sameDisplayedFolderGrant,type FolderPickerLocation } from '../../src/lib/workspaceFolderPickerScope';
import type { ComposerDraftScope } from '../../src/lib/composerDrafts';
const scope=(owner:string|null|undefined,generation=0):ComposerDraftScope=>Object.freeze({owner,generation});
const location=(s:ComposerDraftScope|undefined,owner:string|null=s?.owner??null,view='workspace'):FolderPickerLocation=>({scope:s,owner,view});
const input=(fileGetter=vi.fn(()=>{throw Error('unexpected metadata access');}))=>({
  isConnected:true,get files(){return fileGetter();},fileGetter,
});

describe('one-shot exact workspace folder picker',()=>{
  it('a stale or absent displayed grant cannot revoke its replacement, even when names match',()=>{
    const shown=Object.freeze({id:'old',label:'same'}),replacement=Object.freeze({id:'new',label:'same'});
    expect(sameDisplayedFolderGrant(shown,shown)).toBe(true);
    expect(sameDisplayedFolderGrant(shown,replacement)).toBe(false);
    expect(sameDisplayedFolderGrant(undefined,replacement)).toBe(false);
    expect(sameDisplayedFolderGrant(shown,undefined)).toBe(false);
    expect(sameDisplayedFolderGrant(undefined,undefined)).toBe(false);
  });

  it('requires a fresh connected mounted input, explicit launch and exact unique live scope',()=>{
    const gate=new WorkspaceFolderPickerScope<ReturnType<typeof input>>(), a=scope('A'), t=input(),other=input();
    expect(gate.consume(t,t,location(a))).toBeUndefined(); // hidden/unlaunched
    expect(gate.begin(gate.generation,t,other,a,location(a))).toBe(false);
    expect(gate.begin(gate.generation,t,t,a,location(scope('A')))).toBe(false);
    expect(gate.begin(gate.generation,t,t,a,location(a,'A','settings'))).toBe(false);
    expect(folderPickerOwnerCurrent(scope(undefined),location(undefined,null))).toBe(false);
    t.isConnected=false;
    expect(gate.begin(gate.generation,t,t,a,location(a))).toBe(false);
    t.isConnected=true;
    expect(gate.begin(gate.generation,t,t,a,location(a))).toBe(true);
    expect(gate.consume(other,t,location(a))).toBeUndefined();
    const receipt=gate.consume(t,t,location(a))!;
    expect(receipt.input).toBe(t);
    expect(gate.consume(t,t,location(a))).toBeUndefined();
    expect(gate.begin(gate.generation,t,t,a,location(a))).toBe(false);
    expect(gate.beforeCommit(receipt,t,location(a))).toBe(true);
    expect(gate.beforeCommit({...receipt},t,location(a))).toBe(false);
    expect(t.fileGetter).not.toHaveBeenCalled();
    expect(other.fileGetter).not.toHaveBeenCalled();
  });

  it.each(['session ABA','view ABA','duplicate/missing owner'] as const)('retires a late selection through %s before any metadata',()=>{
    const gate=new WorkspaceFolderPickerScope<ReturnType<typeof input>>(), a=scope('A'), old=input(),fresh=input();
    expect(gate.begin(gate.generation,old,old,a,location(a))).toBe(true);
    gate.invalidate(true);gate.invalidate(true); // both store transitions, even before a React render
    expect(gate.consume(old,old,location(a))).toBeUndefined();
    expect(gate.begin(gate.generation,fresh,fresh,a,location(a))).toBe(true);
    expect(gate.consume(old,fresh,location(a))).toBeUndefined();
    expect(gate.consume(fresh,fresh,location(a))).toBeDefined();
    expect(old.fileGetter).not.toHaveBeenCalled();
  });

  it('retires on revoke/replacement, newer launch or cancel, while the consumed location can survive its own grant notification',()=>{
    const gate=new WorkspaceFolderPickerScope<ReturnType<typeof input>>(), a=scope('A'), old=input(),fresh=input();
    const start=gate.generation;
    expect(gate.begin(start,old,old,a,location(a))).toBe(true);
    gate.invalidate(); // external grant change or explicit cancel, no owner change
    expect(gate.consume(old,old,location(a))).toBeUndefined();
    expect(gate.begin(start,old,old,a,location(a))).toBe(false);
    expect(gate.begin(gate.generation,fresh,fresh,a,location(a))).toBe(true);
    const receipt=gate.consume(fresh,fresh,location(a))!;
    expect(gate.beforeCommit(receipt,fresh,location(a))).toBe(true);
    gate.invalidate(); // own selectWorkspace notification
    expect(gate.beforeCommit(receipt,fresh,location(a))).toBe(false);
    expect(gate.locationCurrent(receipt.scope,receipt.locationGeneration,location(a))).toBe(true);
    gate.invalidate(true);
    expect(gate.locationCurrent(receipt.scope,receipt.locationGeneration,location(a))).toBe(false);
  });

  it('requires an exact null-owner scope to start a new conversation; a replacement owner or invalid scope cannot reuse it',()=>{
    const gate=new WorkspaceFolderPickerScope<ReturnType<typeof input>>(), draft=scope(null), a=scope('A'), old=input(),fresh=input();
    expect(gate.begin(gate.generation,old,old,draft,location(draft))).toBe(true);
    expect(gate.consume(old,old,location(a))).toBeUndefined();
    expect(gate.consume(old,old,location(undefined))).toBeUndefined();
    expect(gate.consume(old,old,location(scope(null,1)))).toBeUndefined();
    gate.invalidate(true);
    expect(gate.begin(gate.generation,fresh,fresh,draft,location(draft))).toBe(true);
    expect(gate.consume(fresh,fresh,location(draft))?.scope.owner).toBeNull();
    expect(old.fileGetter).not.toHaveBeenCalled();
  });
});
