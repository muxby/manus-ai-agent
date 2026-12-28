import {describe,expect,it,vi} from 'vitest';
import {Agent} from '../../src/agent-core/agent';
import {ToolRegistry} from '../../src/tools/registry';
import {permissionManager} from '../../src/agent-core/security/permissions';
import {selectWorkspace,revokeWorkspace,workspaceObservationUnavailable} from '../../src/tools/workspace';
import type {AgentEvent,Message,WorkspaceDestination} from '../../src/agent-core/types';
import {requestedWorkspaceLiteralCount,matchesWorkspaceLiteralCountInput,workspaceLiteralCountReport,
  workspaceLiteralCountMessages,checkWorkspaceLiteralCountResponse,workspaceLiteralCountInvalid,workspaceLiteralCountUnavailable} from '../../src/agent-core/workspaceLiteralCount';

const request=(raw:string)=>'Use Workspace.findLiteralLines with arguments: '+raw+'. Reply with only the exact matching-line count.';
const input={path:'notes/daily.txt',literal:'Invoice'};
const output=(lines:number[],path=input.path,count=lines.length)=>Object.freeze({path,matchingLines:Object.freeze(lines),count});

describe('closed exact workspace count contract',()=>{
  it('requires exact closed explicit named search and parses reversible two-string arguments',()=>{
    expect(requestedWorkspaceLiteralCount(request(JSON.stringify(input)))).toEqual(input);
    expect(requestedWorkspaceLiteralCount(request('{"literal":"Invoice", "p\\u0061th":"notes/daily.txt"}'))).toEqual(input);
    const unicode={path:'reports/日本語.txt',literal:'invoice "special" \\ café 🍎'};
    expect(requestedWorkspaceLiteralCount(request(JSON.stringify(unicode)))).toEqual(unicode);
    for(const ordinary of ['Use Workspace.findLiteralLines on notes.txt with literal Invoice. Report matching line numbers.',
      'Use Workspace.findLiteralLines with arguments: '+JSON.stringify(input),
      'Example: '+request(JSON.stringify(input)),
      'Use Workspace.readLines on notes.txt. Reply with only the exact matching-line count.'])
      expect(requestedWorkspaceLiteralCount(ordinary)).toBeUndefined();
  });
  it('rejects malformed closed input, duplicate decoded keys, extra fields and unsupported literal bytes',()=>{
    for(const invalid of ['{}','{"path":"notes/daily.txt","path":"notes/daily.txt"}',
      '{"path":"notes/daily.txt","p\\u0061th":"notes/daily.txt","literal":"Invoice"}',
      '{"path":"notes/daily.txt","literal":"Invoice","other":true}',
      '{"path": ["notes/daily.txt"],"literal":"Invoice"}','{"path":"notes/daily.txt","literal":null}',
      '{"path":"notes/daily.txt","literal":"Invoice",}',JSON.stringify({...input,literal:' '}),
      JSON.stringify({...input,literal:'Invoice\nother'}),JSON.stringify({...input,literal:'hidden\u200f'}),
      JSON.stringify({...input,literal:'é'.repeat(129)}),JSON.stringify({...input,literal:'界'.repeat(86)}),
      JSON.stringify({...input,literal:'\ud800'}),JSON.stringify({...input,path:'a'.repeat(513)})])
      expect(()=>requestedWorkspaceLiteralCount(request(invalid))).toThrow(workspaceLiteralCountInvalid);
    for(const malformed of ['Use Workspace.findLiteralLines on notes.txt. Reply with only the exact matching-line count.',
      'Use Workspace.findLiteralLines. Reply with only the exact matching-line count.',
      'Use Workspace.findLiteralLines arguments: '+JSON.stringify(input)+'. Reply with only the exact matching-line count.',
      request(JSON.stringify(input)).replace('findLiteralLines','findliterallines'),
      request(JSON.stringify(input)).replace('}. Reply','} Reply')])
      expect(()=>requestedWorkspaceLiteralCount(malformed)).toThrow(workspaceLiteralCountInvalid);
  });
  it('requires exact actual raw proposal as well as parsed own-data arguments with no accessors',()=>{
    expect(matchesWorkspaceLiteralCountInput(input,input,JSON.stringify(input))).toBe(true);
    const getter=vi.fn(()=>input.path);
    const accessor=Object.defineProperty({literal:input.literal},'path',{get:getter,enumerable:true});
    for(const wrong of [{...input,path:'neighbor.txt'},{...input,literal:'invoice'},
      {...input,unused:1},accessor,Object.assign(Object.create(input),{})])
      expect(matchesWorkspaceLiteralCountInput(input,wrong,JSON.stringify(input))).toBe(false);
    expect(getter).not.toHaveBeenCalled();
    expect(matchesWorkspaceLiteralCountInput(input,input,'{"path":"notes/daily.txt","literal":"other","literal":"Invoice"}')).toBe(false);
    expect(matchesWorkspaceLiteralCountInput(input,input,undefined)).toBe(false);
  });
  it('uses only authentic bounded frozen matching line metadata and treats zero as real success',()=>{
    for(const lines of [[],[2,4],[1,65536],Array.from({length:64},(_,i)=>i+1)]){
      const actual=output(lines),report=workspaceLiteralCountReport(input,actual);
      expect(report.observation).toEqual(actual);
      expect(workspaceLiteralCountMessages(report)[1]).toEqual({role:'user',content:'Approved workspace search observation: '+JSON.stringify(actual)});
      expect(workspaceLiteralCountMessages(report)).toHaveLength(2);
      expect(workspaceLiteralCountMessages(report)[0].content).not.toContain(input.path);
      expect(checkWorkspaceLiteralCountResponse(report,' \t'+lines.length+'\r\n')).toEqual({kind:'finish',answer:String(lines.length)});
    }
    const getter=vi.fn(()=>2);
    const sparse=Object.freeze(new Array<number>(2));
    const access=Object.freeze(Object.defineProperty([1,2],'1',{get:getter,enumerable:true}));
    for(const wrong of [output([2,2]),output([4,2]),output([0]),output([65537]),output([1.5]),
      output([1],'neighbor.txt'),output([1],input.path,2),output([],input.path,-0),output(Array.from({length:65},(_,i)=>i+1)),
      {path:input.path,matchingLines:[2,4],count:2},Object.freeze({path:input.path,matchingLines:[2,4],count:2}),
      Object.freeze({path:input.path,matchingLines:sparse,count:2}),Object.freeze({path:input.path,matchingLines:access,count:2}),
      Object.freeze({...output([2,4]),extra:'not approved'})])
      expect(()=>workspaceLiteralCountReport(input,wrong)).toThrow(workspaceLiteralCountUnavailable);
    expect(getter).not.toHaveBeenCalled();
  });
  it('only accepts the exact model-authored canonical count; no guessed or model-supplied action',()=>{
    const report=workspaceLiteralCountReport(input,output([2,4]));
    for(const wrong of ['0','3','-2','+2','02','"2"','2.0','2e0','Final Answer: 2','[2]','{"count":2}','2 matches',
      '2\u200f','2\u00a0','Action: Workspace.readText\nAction Input: {}','1 '.repeat(300),''])
      expect(checkWorkspaceLiteralCountResponse(report,wrong)).toEqual({kind:'invalid'});
    expect(checkWorkspaceLiteralCountResponse(report,'2')).toEqual({kind:'finish',answer:'2'});
    expect(checkWorkspaceLiteralCountResponse(report,'null')).toEqual({kind:'abstain'});
    report.retry=true;
    expect(workspaceLiteralCountMessages(report)[1].content).toEqual('Approved workspace search observation: '+JSON.stringify(output([2,4])));
  });
});

// Actual Agent and selected-file registry in-process; only model output and
// permission decision are fixtures. A synchronous result observer cannot
// change the source or recipient before the first reporting request.

describe('exact workspace count dispatch ownership',()=>{
  for(const change of ['revoke','replace','recipient'] as const)it('does not send a result after a synchronous '+change+' observer',async()=>{
    const session='count-observer-fixture',local:WorkspaceDestination={provider:'ollama',model:'fixture',endpoint:'http://127.0.0.1:11434'};
    let destination=local,calls=0,prompts=0;
    const file=new File(['Invoice garden\nother meadow\nInvoice river'],'daily.txt',{type:'text/plain'});
    const replacement=new File(['Invoice distant mountain'],'daily.txt',{type:'text/plain'});
    for(const f of [file,replacement])Object.defineProperty(f,'webkitRelativePath',{value:'fixture/'+input.path});
    const read=vi.spyOn(file,'arrayBuffer'),other=vi.spyOn(replacement,'arrayBuffer');
    const posts:Message[][]=[],events:AgentEvent[]=[];
    const provider={async *chat(messages:Message[]){
      posts.push(messages);calls++;
      if(calls!==1)throw Error('Unexpected report request after source retirement');
      yield {type:'text',text:'Action: Workspace.findLiteralLines\nAction Input: '+JSON.stringify(input)};
    }};
    const registry=new ToolRegistry();
    const agent=new Agent(provider,registry,null,event=>{
      events.push(event);
      if(event.type==='tool_result'&&event.success){
        if(change==='revoke')revokeWorkspace(session);
        else if(change==='replace')selectWorkspace(session,[replacement]);
        else destination={...local,model:'replacement-fixture'};
      }
    });
    try{
      selectWorkspace(session,[file]);
      permissionManager.on('request',(preview,respond)=>{
        prompts++;expect(preview.onceOnly).toBe(true);expect(read).not.toHaveBeenCalled();
        respond({granted:true,scope:'once'});
      });
      await expect(agent.run(request(JSON.stringify(input)),{sessionId:session,runId:'count-run',
        signal:new AbortController().signal,workspaceDestination:()=>destination})).rejects.toThrow(workspaceObservationUnavailable);
      expect(calls).toBe(1);expect(posts).toHaveLength(1);expect(prompts).toBe(1);
      expect(read).toHaveBeenCalledOnce();expect(other).not.toHaveBeenCalled();
      expect(events.filter(e=>e.type==='tool_result'&&e.success)).toHaveLength(1);
      expect(events.some(e=>e.type==='final_answer')).toBe(false);
      expect(JSON.stringify({events,posts})).not.toMatch(/Invoice garden|other meadow|Invoice river|distant mountain|matchingLines/);
      expect(agent.getMemory().length).toBe(0);
    }finally{
      permissionManager.removeAllListeners('request');revokeWorkspace(session);vi.restoreAllMocks();
    }
  });
});
