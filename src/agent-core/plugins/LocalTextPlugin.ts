// Volatile data-only recipe authority. The pure language is also used by
// the separate installed inventory, without expanding its operations.
import {parseLocalTextRecipe,validateLocalTextInput,applyLocalTextRecipe,type LocalTextPlugin,type LocalTextInvocation} from './localTextRecipeDefinition';
export {exampleTextPlugin,type LocalTextPlugin,type LocalTextInvocation} from './localTextRecipeDefinition';
const stale=()=>Error('This review is no longer current. Review and approve a new request.');

/** Volatile authority tied to the exact visible UI owner. The object returned
 * by review, not a name/ID from storage or a model, is required for approval. */
export class LocalTextPluginSession{
  private draft?:LocalTextPlugin;
  private enabled?:LocalTextPlugin;
  private invocation?:LocalTextInvocation;
  constructor(private readonly stillCurrent:()=>boolean){}
  private current(){
    if(!this.stillCurrent()){this.clear();throw stale();}
  }
  clear(){this.draft=undefined;this.enabled=undefined;this.invocation=undefined;}
  cancelRun(){this.invocation=undefined;}
  review(source:string){
    this.clear();this.current();const draft=parseLocalTextRecipe(source);this.current();this.draft=draft;return draft;
  }
  enable(draft:LocalTextPlugin){
    this.current();if(!draft||this.draft!==draft)throw stale();
    this.enabled=draft;this.draft=undefined;
  }
  prepare(plugin:LocalTextPlugin,input:string):LocalTextInvocation{
    this.cancelRun();this.current();if(!plugin||this.enabled!==plugin)throw stale();
    validateLocalTextInput(input);
    this.invocation=Object.freeze({plugin,input});return this.invocation;
  }
  transfer(approved:LocalTextInvocation):TransferredPluginInput{
    this.current();if(!approved||approved!==this.invocation||approved.plugin!==this.enabled)throw stale();
    this.invocation=undefined;const copy=Object.freeze({plugin:approved.plugin,input:approved.input});
    staged.set(copy,false);return copy;
  }
  run(approved:LocalTextInvocation):string{
    this.current();
    if(!approved||this.invocation!==approved||approved.plugin!==this.enabled)throw stale();
    this.invocation=undefined;
    const text=applyLocalTextRecipe(approved);
    this.current();return text;
  }
}

export type TransferredPluginInput=Readonly<{plugin:LocalTextPlugin;input:string}>;
const staged=new WeakMap<TransferredPluginInput,boolean>();
export function isTransferredPluginInput(item:TransferredPluginInput){return staged.has(item);}
export function useTransferredPluginInput(item:TransferredPluginInput):string{
  if(staged.get(item)!==false)throw stale();staged.set(item,true);return applyLocalTextRecipe(item);
}
