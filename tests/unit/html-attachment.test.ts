import { afterEach, describe, expect, it, vi } from 'vitest';
import { Agent } from '../../src/agent-core/agent';
import { extractMarkupText } from '../../src/lib/localTextUtilities';
import type { AgentEvent, Message, ToolContext, WorkspaceDestination } from '../../src/agent-core/types';
import { permissionManager, type PermissionRequest, type PermissionResponse } from '../../src/agent-core/security/permissions';
import { auditService } from '../../src/agent-core/security/audit';
import { globalRegistry } from '../../src/tools/registry';
import { attachmentMarkupUnsupported, bindAttachmentFiles, findAttachment, mergeAttachmentSelection, readApprovedAttachment, revokeAttachmentFiles, revokeSessionAttachments, stageAttachmentFiles } from '../../src/tools/attachments';

const sessionId='html-attachment-fixture',taskId='html-attachment-task',runId='html-attachment-run';
const destination:WorkspaceDestination={provider:'ollama',model:'html-fixture',endpoint:'http://127.0.0.1:11434'};
const html='<main><p>Visible &amp; text</p><img src="https://fixture.invalid/RAW_URL" alt="RAW_ATTRIBUTE"><script>RAW_SCRIPT</script><div hidden>REVIEW_HIDDEN_TEXT</div></main>';
const extracted='Visible & text REVIEW_HIDDEN_TEXT';
const file=(value:string|Uint8Array=html,name='fragment.html',type='text/html')=>new File([value as BlobPart],name,{type});
const context=(changes:Partial<ToolContext>={}):ToolContext=>({
  sessionId,runId,attachmentTaskId:taskId,signal:new AbortController().signal,
  workingDirectory:'',onProgress(){},workspaceDestination:()=>destination,...changes,
});
const input={name:'fragment.html'};
function stage(f:File){
  expect(stageAttachmentFiles(sessionId,taskId,[f])).toBe(true);
  expect(bindAttachmentFiles(sessionId,taskId,runId,1)).toBe(true);
}
const read=(ctx=context())=>globalRegistry.execute('Attachments.readText',input,ctx);
function approvals(handler:(req:PermissionRequest,reply:(response:PermissionResponse)=>void)=>void){
  const prompt=vi.fn(handler);permissionManager.on('request',prompt);return prompt;
}
afterEach(()=>{permissionManager.removeAllListeners('request');revokeSessionAttachments(sessionId);vi.restoreAllMocks();});

describe('bounded local HTML fragment attachment extraction',()=>{
  it('accepts only the supported HTML name/MIME/size combination without reading bytes',()=>{
    const good=file(),htm=file(html,'piece.HTM');
    const wrongMime=file(html,'fragment.html','text/plain');
    const cases=[wrongMime,file(html,'fragment.html',''),file(html,'document.pdf','application/pdf'),
      file(html,'document.docx','application/vnd.openxmlformats-officedocument.wordprocessingml.document'),
      file(html,'image.png','image/png'),file('x'.repeat(4097))];
    const bytes=vi.spyOn(good,'arrayBuffer');
    expect(mergeAttachmentSelection([],[good,htm]).files).toEqual([good,htm]);
    expect(mergeAttachmentSelection([],cases)).toEqual({files:[],refused:cases.length});
    expect(bytes).not.toHaveBeenCalled();
  });
  it('denying the first local extraction does not read bytes or open a transfer approval',async()=>{
    const selected=file();stage(selected);const bytes=vi.spyOn(selected,'arrayBuffer');
    const prompt=approvals((req,reply)=>{
      expect(req.category).toBe('attachment:html-extract');expect(req.onceOnly).toBe(true);
      expect(req.actionDescription).toContain('No markup or extracted text is sent by this approval');
      expect(req.preview).toBeUndefined();expect(bytes).not.toHaveBeenCalled();
      reply({granted:false,scope:'once'});
    });
    await expect(read()).resolves.toMatchObject({success:false,errorCode:'permission_denied',output:null});
    expect(prompt).toHaveBeenCalledOnce();expect(bytes).not.toHaveBeenCalled();
  });
  it.each(['always','session'] as const)('malformed %s scope never grants HTML extraction or separate observation disclosure',async scope=>{
    const selected=file(),bytes=vi.spyOn(selected,'arrayBuffer');stage(selected);
    const first=approvals((_req,reply)=>reply({granted:true,scope}));
    await expect(read()).resolves.toMatchObject({success:false,errorCode:'permission_denied',output:null});
    expect(first).toHaveBeenCalledOnce();expect(bytes).not.toHaveBeenCalled();
    permissionManager.removeAllListeners('request');
    const second=approvals((req,reply)=>reply({granted:true,scope:req.category==='attachment:html-extract'?'once':scope}));
    await expect(read()).resolves.toMatchObject({success:false,errorCode:'permission_denied',output:null});
    expect(second).toHaveBeenCalledTimes(2);expect(bytes).toHaveBeenCalledOnce();
    const logs=JSON.stringify(await auditService.getLogs());
    expect(logs).not.toMatch(/Visible & text|RAW_URL|RAW_ATTRIBUTE|RAW_SCRIPT|REVIEW_HIDDEN_TEXT/);
  });
  it('extracts only locally, then waits for a separate exact-preview transfer approval',async()=>{
    const selected=file();stage(selected);const bytes=vi.spyOn(selected,'arrayBuffer');
    let second!:(r:PermissionResponse)=>void;
    const prompt=approvals((req,reply)=>{
      expect(req.onceOnly).toBe(true);
      if(req.category==='attachment:html-extract'){
        expect(bytes).not.toHaveBeenCalled();reply({granted:true,scope:'once'});
      }else{
        expect(req.category).toBe('attachment:html-transfer');
        expect(req.preview).toEqual({kind:'attachment',content:extracted});
        expect(req.actionDescription).toContain('ollama/html-fixture (http://127.0.0.1:11434)');
        expect(req.actionDescription).toContain('may forward requests');
        expect(req.actionDescription).toContain('hidden by styling');second=reply;
      }
    });
    let finished=false;
    const result=read().finally(()=>{finished=true;});
    await vi.waitFor(()=>expect(prompt).toHaveBeenCalledTimes(2));
    expect(bytes).toHaveBeenCalledOnce();expect(finished).toBe(false);
    second({granted:true,scope:'once'});
    await expect(result).resolves.toMatchObject({success:true,output:{name:'fragment.html',text:extracted}});
    const logs=JSON.stringify(await auditService.getLogs());
    expect(logs).not.toMatch(/Visible & text|RAW_URL|RAW_ATTRIBUTE|RAW_SCRIPT|REVIEW_HIDDEN_TEXT/);
  });
  it.each(['deny','revoke','recipient','abort'] as const)('does not return an extracted observation after second-phase %s',async(change)=>{
    const selected=file();stage(selected);let target=destination;
    const ac=new AbortController();const ctx=context({signal:ac.signal,workspaceDestination:()=>target});
    let second!:(r:PermissionResponse)=>void;
    const prompt=approvals((req,reply)=>{
      if(req.category==='attachment:html-extract')reply({granted:true,scope:'once'});
      else second=reply;
    });
    const result=read(ctx);await vi.waitFor(()=>expect(prompt).toHaveBeenCalledTimes(2));
    if(change==='revoke')revokeAttachmentFiles(sessionId,taskId);
    if(change==='recipient')target={...destination,model:'unapproved-model'};
    if(change==='abort')ac.abort();
    second({granted:change!=='deny',scope:'once'});
    await expect(result).resolves.toMatchObject({success:false,output:null});
    const actual=await result;if(change==='deny')expect(actual.errorCode).toBe('permission_denied');
  });
  it.each([
    '<!doctype html><html><head><title>unsupported</title></head><body>doc</body></html>',
    '<p>unclosed','<iframe src="https://fixture.invalid"></iframe>','plain text without markup',
    '<p>&#x202E;misleading</p>','<p></p>',new Uint8Array([255,254,0,1]),
  ])('fails unsupported, empty, non-UTF-8 or misleading fragments without a second approval',async(value)=>{
    stage(file(value));
    const prompt=approvals((_req,reply)=>reply({granted:true,scope:'once'}));
    await expect(read()).resolves.toMatchObject({success:false,output:null,error:attachmentMarkupUnsupported});
    expect(prompt).toHaveBeenCalledOnce();
  });
  it('cannot read HTML through the generic reader without an exact-transfer approval callback',async()=>{
    const selected=file();stage(selected);const bytes=vi.spyOn(selected,'arrayBuffer');
    expect(findAttachment(input,context())).toBe(selected);
    await expect(readApprovedAttachment(selected,input,context(),'ollama/html-fixture (http://127.0.0.1:11434)')).resolves.toMatchObject({success:false,output:null,error:attachmentMarkupUnsupported});
    expect(bytes).not.toHaveBeenCalled();
  });
  it.each(['allow','deny','deny-extraction','malformed'] as const)('normal agent flow: %s never sends raw markup or guesses on unsupported extraction',async(mode)=>{
    stage(file(mode==='malformed'?'<p>unclosed':html));
    const requests:Message[][]=[],events:AgentEvent[]=[];
    const agent=new Agent({async *chat(messages:Message[]){
      requests.push(messages);
      yield {type:'text',text:requests.length===1?'Action: Attachments.readText\nAction Input: {"name":"fragment.html"}':'Final Answer: '+extracted};
    }},globalRegistry,null,event=>events.push(event));
    const prompt=approvals((req,reply)=>reply({granted:mode!=='deny-extraction'&&(mode!=='deny'||req.category==='attachment:html-extract'),scope:'once'}));
    const run=agent.run('Read the attached HTML fragment.',context());
    if(mode==='malformed')await expect(run).rejects.toThrow(attachmentMarkupUnsupported);
    else if(mode==='deny')await expect(run).resolves.toBe('Permission not granted for Attachments.readText. Local extraction completed inside Manus, but no extracted text was sent by this tool, and the task was stopped.');
    else if(mode==='deny-extraction')await expect(run).resolves.toBe('Permission not granted for Attachments.readText. The tool did not run, and the task was stopped.');
    else await expect(run).resolves.toBe(extracted);
    expect(prompt).toHaveBeenCalledTimes(mode==='malformed'||mode==='deny-extraction'?1:2);
    expect(requests).toHaveLength(mode==='allow'?2:1);
    expect(JSON.stringify(requests[0])).not.toContain(extracted);
    expect(JSON.stringify(requests)).not.toMatch(/RAW_URL|RAW_ATTRIBUTE|RAW_SCRIPT/);
    if(mode==='allow')expect(requests[1].at(-1)?.content).toContain(extracted);
    expect(events.some(e=>e.type==='final_answer')).toBe(mode==='allow');
    expect(JSON.stringify(events.filter(e=>e.type!=='final_answer'))).not.toMatch(/REVIEW_HIDDEN_TEXT|RAW_URL|RAW_ATTRIBUTE|RAW_SCRIPT/);
    expect(JSON.stringify(await auditService.getLogs())).not.toMatch(/Visible & text|REVIEW_HIDDEN_TEXT|RAW_URL|RAW_ATTRIBUTE|RAW_SCRIPT/);
    expect(agent.getMemory().length).toBe(0);
  });
});

describe('strict HTML attachment Unicode, bounds and late revocation',()=>{
  const invalidText=[
    ['<p>a\u00adb</p>','a\u00adb'], // raw soft hyphen
    ['<p>a&#xFFF9;b</p>','a\uFFF9b'], // decoded interlinear annotation
    ['<p>a&#0;b</p>','a\uFFFDb'],
    ['<p>a&#xD800;b</p>','a\uFFFDb'],
    ['<p>a&#x110000;b</p>','a\uFFFDb'],
    ['<p>a&#11;b</p>','a b'], // control that whitespace folding would hide
    ['<p>a&#xFEFF;b</p>','a b'],
    ['<p>a&#x2028;b</p>','a b'],
    ['<p>a&#xG;b</p>','a&#xG;b'],
  ] as const;
  it.each(invalidText)('refuses invisible controls/invalid numeric text references before transfer, without changing generic lexical utility behavior: %s',async(source,generic)=>{
    expect(extractMarkupText(source)).toBe(generic);
    expect(()=>extractMarkupText(source,{strictAttachmentText:true})).toThrow();
    stage(file(source));const prompt=approvals((req,reply)=>{
      expect(req.category).toBe('attachment:html-extract');
      reply({granted:true,scope:'once'});
    });
    await expect(read()).resolves.toMatchObject({success:false,output:null,error:attachmentMarkupUnsupported});
    expect(prompt).toHaveBeenCalledOnce();
  });
  it.each([
    ['<pre>first\r\nsecond\t&#128512; &#xA; e\u0301 مرحبا </pre>','first second 😀 e\u0301 مرحبا',undefined],
    ['<p>'+'é'.repeat(2044)+'a</p>','é'.repeat(2044)+'a',4096],
    ['<p>'+'&#128512;'.repeat(454)+'abc</p>','😀'.repeat(454)+'abc',4096],
    ['\uFEFF<p>encoding signature only</p>','encoding signature only',undefined],
  ] as const)('shows the exact normalized Unicode result with both byte caps respected',async(source,expected,exactBytes)=>{
    const selected=file(source);
    if(exactBytes!==undefined)expect(selected.size).toBe(exactBytes);
    stage(selected);let preview: string | undefined;
    const prompt=approvals((req,reply)=>{
      if(req.category==='attachment:html-extract')expect(req.preview).toBeUndefined();
      else {expect(req.category).toBe('attachment:html-transfer');preview=req.preview?.content;expect(preview).toBe(expected);}
      reply({granted:true,scope:'once'});
    });
    const result=await read();
    expect(result).toMatchObject({success:true,output:{name:'fragment.html',text:expected}});
    expect(preview).toBe(expected);expect(new TextEncoder().encode(preview!).byteLength).toBeLessThanOrEqual(4096);
    expect(prompt).toHaveBeenCalledTimes(2);
  });
  it('refuses 4097-byte multibyte or entity-laden sources before reading even when decoded text would fit',()=>{
    const files=[file('<p>'+'é'.repeat(2045)+'</p>'),file('<p>'+'&#128512;'.repeat(454)+'abcd</p>')];
    for(const selected of files){
      expect(selected.size).toBe(4097);const bytes=vi.spyOn(selected,'arrayBuffer');
      expect(mergeAttachmentSelection([],[selected])).toEqual({files:[],refused:1});
      expect(bytes).not.toHaveBeenCalled();
    }
  });
  it('ordinary UTF-8 text attachments retain their exact literal content and original approval',async()=>{
    const selected=file('a\u00adb &#xG;','sample.txt','text/plain');stage(selected);
    const prompt=approvals((req,reply)=>{
      expect(req.category).toBe('attachment:read');expect(req.preview).toBeUndefined();reply({granted:true,scope:'once'});
    });
    await expect(globalRegistry.execute('Attachments.readText',{name:'sample.txt'},context()))
      .resolves.toMatchObject({success:true,output:{name:'sample.txt',text:'a\u00adb &#xG;'}});
    expect(prompt).toHaveBeenCalledOnce();
  });
  it('does not open the text-transfer preview if the selected session grant is revoked during the first approved File read',async()=>{
    const selected=file();stage(selected);
    let finishRead!: (buffer: ArrayBuffer) => void;
    vi.spyOn(selected,'arrayBuffer').mockImplementation(()=>new Promise(resolve=>{finishRead=resolve;}));
    const prompt=approvals((req,reply)=>{
      expect(req.category).toBe('attachment:html-extract');reply({granted:true,scope:'once'});
    });
    const pending=read();await vi.waitFor(()=>expect(finishRead).toBeTypeOf('function'));
    revokeSessionAttachments(sessionId);finishRead(new TextEncoder().encode(html).buffer as ArrayBuffer);
    await expect(pending).resolves.toMatchObject({success:false,output:null});
    expect(prompt).toHaveBeenCalledOnce();
  });
  it('still blocks model transfer if the selected session grant is revoked after both approvals while reporting audit metadata',async()=>{
    stage(file());const requests:Message[][]=[],events:AgentEvent[]=[];let ended=false;
    const agent=new Agent({async *chat(messages:Message[]){
      requests.push(messages);
      yield {type:'text',text:requests.length===1?'Action: Attachments.readText\nAction Input: {"name":"fragment.html"}':'Final Answer: '+extracted};
    }},globalRegistry,null,event=>events.push(event));
    const prompt=approvals((_req,reply)=>reply({granted:true,scope:'once'}));
    const revokeOnEnd=(entry:{event_type:string;tool_name?:string})=>{
      if(entry.event_type==='tool_execution_end'&&entry.tool_name==='Attachments.readText'){ended=true;revokeSessionAttachments(sessionId);}
    };
    auditService.on('new_log',revokeOnEnd);
    try {
      await expect(agent.run('Read the attached HTML fragment.',context())).rejects.toThrow(/original attachment selection/);
      expect(ended).toBe(true);expect(prompt).toHaveBeenCalledTimes(2);expect(requests).toHaveLength(1);
      expect(events.some(e=>e.type==='final_answer')).toBe(false);
      expect(JSON.stringify([requests,events,await auditService.getLogs()])).not.toContain('REVIEW_HIDDEN_TEXT');
      expect(agent.getMemory().length).toBe(0);
    } finally { auditService.off('new_log',revokeOnEnd); }
  });
});
