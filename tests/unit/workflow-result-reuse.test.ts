import {afterEach,beforeEach,describe,expect,it,vi} from 'vitest';
import {workflowResultReuseProblem,createWorkflowResultReuseOwner} from '../../src/components/workflows/workflowResultReuse';
import {useAgentStore,type AgentSession} from '../../src/store/useAgentStore';

describe('exact completed workflow text reuse bounds',()=>{
  it('accepts only non-blank exact textarea-compatible text within the current workflow limit',()=>{
    expect(workflowResultReuseProblem('  α\n\t beta\u200b ',false)).toBeNull();
    expect(workflowResultReuseProblem('x'.repeat(8192),false)).toBeNull();
    expect(workflowResultReuseProblem('x'.repeat(4095),true)).toBeNull();
    for(const value of ['', ' \t\n ',null,1,{},'x\r\ny','x\ry','x'.repeat(8193)]){
      expect(workflowResultReuseProblem(value,false)).not.toBeNull();
    }
    expect(workflowResultReuseProblem('x'.repeat(4096),true)).toContain('4,095');
    expect(workflowResultReuseProblem('x'.repeat(4096),false)).toBeNull();
  });
});

describe('completed result exact editor and session lifetime',()=>{
  const session=(id:string):AgentSession=>({id,title:id,status:'idle',timestamp:1});
  let previous:Pick<ReturnType<typeof useAgentStore.getState>,'view'|'sessions'|'currentSessionId'>;
  let doc:EventTarget&{hidden:boolean},win:EventTarget;
  let owners:ReturnType<typeof createWorkflowResultReuseOwner>[];
  const newOwner=(retired=vi.fn())=>{
    const owner=createWorkflowResultReuseOwner(retired);owners.push(owner);return {owner,retired};
  };
  beforeEach(()=>{
    const state=useAgentStore.getState();
    previous={view:state.view,sessions:state.sessions,currentSessionId:state.currentSessionId};
    doc=Object.assign(new EventTarget(),{hidden:false});win=new EventTarget();owners=[];
    vi.stubGlobal('document',doc);vi.stubGlobal('window',win);
    useAgentStore.setState({view:'workflows',sessions:[session('a'),session('b')],currentSessionId:'a'});
  });
  afterEach(()=>{
    for(const owner of owners)owner.dispose();
    useAgentStore.setState(previous);vi.unstubAllGlobals();
  });
  it('retains benign updates but retires a same-turn session A-B-A permanently',()=>{
    const {owner,retired}=newOwner();
    expect(owner.current()).toBe(true);
    useAgentStore.getState().updateSession('a',{title:'Benign rename'});
    expect(owner.current()).toBe(true);
    useAgentStore.getState().setCurrentSession('b');useAgentStore.getState().setCurrentSession('a');
    expect(owner.current()).toBe(false);expect(retired).toHaveBeenCalledOnce();
    expect(newOwner().owner.current()).toBe(true);
  });
  it('retires on a reentrant own-session ABA even while a hidden getter returns the old visible value',()=>{
    const {owner,retired}=newOwner();
    let fired=false;
    Object.defineProperty(doc,'hidden',{configurable:true,get(){
      if(!fired){fired=true;useAgentStore.getState().setCurrentSession('b');useAgentStore.getState().setCurrentSession('a');}
      return false;
    }});
    expect(owner.current()).toBe(false);expect(fired).toBe(true);expect(retired).toHaveBeenCalledOnce();
    expect(owner.current()).toBe(false);
  });
  it('uses delivered next and previous states even when an earlier subscriber already returned to A',()=>{
    const release=useAgentStore.subscribe(next=>{
      if(next.currentSessionId==='b')useAgentStore.getState().setCurrentSession('a');
    });
    try{
      const {owner,retired}=newOwner();
      expect(owner.current()).toBe(true);
      useAgentStore.getState().setCurrentSession('b');
      expect(useAgentStore.getState().currentSessionId).toBe('a');
      expect(owner.current()).toBe(false);expect(retired).toHaveBeenCalledOnce();
    }finally{release();}
  });
  it('refuses an accessor-backed session identity rather than invoking it',()=>{
    const getId=vi.fn(()=> 'a');
    const accessor=Object.defineProperty({...session('a')},'id',{get:getId,enumerable:true});
    // Set the synthetic state through the normal store first; other
    // subscribers may inspect the session. The reuse check itself must not.
    useAgentStore.setState({sessions:[accessor,session('b')]});
    getId.mockClear();
    expect(newOwner().owner.current()).toBe(false);
    expect(getId).not.toHaveBeenCalled();
  });
  it('fails closed for wrong or ambiguous session identities and retires exact owner deletion',()=>{
    const {owner,retired}=newOwner();
    useAgentStore.setState({sessions:[session('b')]});
    expect(owner.current()).toBe(false);expect(retired).toHaveBeenCalledOnce();
    expect(newOwner().owner.current()).toBe(false);
    useAgentStore.setState({sessions:[session('a'),session('a'),session('b')]});
    expect(newOwner().owner.current()).toBe(false);
    useAgentStore.setState({currentSessionId:null});
    const none=newOwner();expect(none.owner.current()).toBe(true);
    useAgentStore.getState().setCurrentSession('b');useAgentStore.setState({currentSessionId:null});
    expect(none.owner.current()).toBe(false);expect(none.retired).toHaveBeenCalledOnce();
  });
  it('retires on view ABA, visibility change and pagehide; explicit disposal never calls retirement twice',()=>{
    const view=newOwner();useAgentStore.getState().setView('settings');useAgentStore.getState().setView('workflows');
    expect(view.owner.current()).toBe(false);expect(view.retired).toHaveBeenCalledOnce();
    const visibility=newOwner();doc.hidden=true;doc.dispatchEvent(new Event('visibilitychange'));
    doc.hidden=false;doc.dispatchEvent(new Event('visibilitychange'));
    expect(visibility.owner.current()).toBe(false);expect(visibility.retired).toHaveBeenCalledOnce();
    const page=newOwner();win.dispatchEvent(new Event('pagehide'));
    expect(page.owner.current()).toBe(false);expect(page.retired).toHaveBeenCalledOnce();
    page.owner.dispose();expect(page.retired).toHaveBeenCalledOnce();
    const explicit=newOwner();explicit.owner.dispose();useAgentStore.getState().setView('settings');
    expect(explicit.owner.current()).toBe(false);expect(explicit.retired).not.toHaveBeenCalled();
  });
});
