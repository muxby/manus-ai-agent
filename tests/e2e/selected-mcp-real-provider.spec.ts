// Opt-in actual provider acceptance, never satisfied by a mocked model.
// Explicitly select a disposable loopback Ollama endpoint and installed tag.
import {expect,test,type Response} from '@playwright/test';
import {createServer} from 'node:http';
import {once} from 'node:events';
import {writeFile} from 'node:fs/promises';
import {clickExposedMcpAction} from './fixtures/mcp-action';
const base=process.env.MANUS_TEST_BASE_URL||'http://127.0.0.1:3000';
const ollama=process.env.MANUS_REAL_OLLAMA_URL,model=process.env.MANUS_REAL_OLLAMA_MODEL;
// Exact positive-only oracle for this synthetic integer result. No substring
// acceptance of 14, 40, "not four", competing answers or unsupported prose.
const correctFour=(answer:string)=>/^(?:(?:the )?word count(?: is)?\s*:?\s*)?(?:4|four)(?: words)?[.!]?$/i.test(answer.trim());
async function peer(allowNative=false){
  const origin=new URL(base).origin,calls:unknown[]=[],methods:string[]=[],digest:number[]=[];
  const rpc=createServer(async(req,res)=>{
    const cors={'access-control-allow-origin':origin,'access-control-allow-methods':'POST, OPTIONS',
      'access-control-allow-headers':'Content-Type, Accept, MCP-Session-Id, MCP-Protocol-Version',
      'access-control-expose-headers':'MCP-Session-Id','access-control-allow-private-network':'true'};
    if(req.url!=='/mcp'||(req.headers.origin!==origin&&!(allowNative&&req.headers.origin===undefined))||req.headers.cookie||req.headers.authorization){res.writeHead(403).end();return;}
    if(req.method==='OPTIONS'){res.writeHead(204,cors).end();return;}
    if(req.method!=='POST'){res.writeHead(405).end();return;}
    const pieces:Buffer[]=[];let size=0;
    for await(const part of req){size+=part.length;if(size>8192){res.writeHead(413).end();return;}pieces.push(part);}
    let body;try{body=JSON.parse(Buffer.concat(pieces).toString());}catch{res.writeHead(400).end();return;}
    const reply=(value:unknown,headers={})=>res.writeHead(200,{...cors,'content-type':'application/json',...headers}).end(JSON.stringify({jsonrpc:'2.0',id:body.id,result:value}));
    methods.push(body.method);
    if(body.method==='initialize')reply({protocolVersion:'2025-11-25',capabilities:{tools:{}},serverInfo:{name:'Disposable count',version:'1'}},{'MCP-Session-Id':'disposable-count'});
    else if(body.method==='notifications/initialized')res.writeHead(202,cors).end();
    else if(body.method==='tools/list')reply({tools:[{name:'count_words',description:'Count words in provided text.',annotations:{readOnlyHint:true,destructiveHint:false,openWorldHint:false},
      inputSchema:{type:'object',properties:{text:{type:'string',maxLength:100}},required:['text'],additionalProperties:false}}]});
    else if(body.method==='tools/call'&&body.params?.name==='count_words'&&typeof body.params.arguments?.text==='string'){
      calls.push(body.params);const words=body.params.arguments.text.trim().split(/\s+/u).filter(Boolean).length;digest.push(words);
      reply({content:[{type:'text',text:'Word count: '+words}],isError:false});
    }else res.writeHead(400,cors).end();
  });
  rpc.listen(0,'127.0.0.1');await once(rpc,'listening');const addr=rpc.address();if(!addr||typeof addr==='string')throw Error('Missing disposable port');
  const endpoint='http://127.0.0.1:'+addr.port+'/mcp';
  return {endpoint,calls,methods,digest,close:()=>new Promise<void>(resolve=>{rpc.close(()=>resolve());rpc.closeAllConnections();})};
}

// This separate diagnostic has no agent/approval/UI scope. It invokes the
// same real read-only MCP fixture and exact product summary transport, with
// a passively observed clone of only the known bounded synthetic response.
test('isolated actual MCP summary transport with real returned text and real selected local model',async({},info)=>{
  test.skip(!ollama||!model,'Requires an explicitly provided live local Ollama and installed model tag.');
  test.setTimeout(100000);
  expect(ollama).toMatch(/^http:\/\/(?:127\.0\.0.1|localhost|\[::1\]):[1-9]\d{0,4}$/);
  const {discoverLocalMCP,executeManualMCP,readEligibleManualMcpText}=await import('../../src/agent-core/mcp/MCPClient');
  const {prepareManualProposal}=await import('../../src/agent-core/mcp/ManualToolContract');
  const {prepareSelectedMcpResultReview,executeSelectedMcpResultReview,discardSelectedMcpResultReview}=await import('../../src/agent-core/mcp/selectedResultInterpretation');
  const fixture=await peer(true),controller=new AbortController(),actualFetch=globalThis.fetch;
  let observed:Promise<void>|undefined;
  const posts:string[]=[];
  const inspect=async(response:globalThis.Response)=>{
    const evidence:Record<string,unknown>={status:response.status,contentType:response.headers.get('content-type')};
    const reader=response.body?.getReader();let decoded='',size=0;
    const decoder=new TextDecoder('utf-8',{fatal:true});
    try{
      if(!reader)throw Error('No response body');
      for(;;){const {done,value}=await reader.read();if(done)break;
        size+=value.byteLength;if(size>65536)throw Error('Diagnostic size exceeded');
        decoded+=decoder.decode(value,{stream:true});
      }
      decoded+=decoder.decode();evidence.raw=decoded;const value=JSON.parse(decoded);
      evidence.envelopeKeys=Object.keys(value);evidence.model=value.model;evidence.done=value.done;evidence.doneReason=value.done_reason;
      evidence.messageKeys=value.message&&Object.keys(value.message);
      try{const parsed=JSON.parse(value.message?.content);evidence.answerType=typeof parsed?.answer;evidence.answer=parsed?.answer;}catch{evidence.invalidAnswerJson=true;}
    }catch(error){evidence.error=String(error).slice(0,256);}
    finally{
      void reader?.cancel().catch(()=>{});
      const file=info.outputPath('isolated-real-summary-envelope.json');
      await writeFile(file,JSON.stringify(evidence,null,2),{mode:0o600});
      await info.attach('isolated-real-summary-envelope',{path:file,contentType:'application/json'});
    }
  };
  // The wrapper forwards each actual fetch unchanged, only cloning the
  // synthetic summary for test evidence. Never supplies a response.
  globalThis.fetch=async(input,init)=>{
    const url=String(input);
    if(url!==fixture.endpoint&&url!==ollama+'/api/tags'&&url!==ollama+'/api/chat')throw Error('Unapproved test endpoint');
    const response=await actualFetch(input,init);
    if(url===ollama+'/api/chat'){posts.push(String(init?.body));observed=inspect(response.clone());}
    return response;
  };
  try{
    const discovery=await discoverLocalMCP(fixture.endpoint,controller.signal);
    const manifest=discovery.tools[0]?.manual;expect(manifest).toBeDefined();
    const proposal=prepareManualProposal(manifest!,{text:'alpha beta gamma delta'});
    const result=await executeManualMCP(proposal,controller.signal,()=>true);
    expect(readEligibleManualMcpText(manifest!,result)).toBe('Word count: 4');expect(fixture.digest).toEqual([4]);
    const config={provider:'ollama',model,baseUrl:ollama,maxTokens:256,temperature:0},access={ollama};
    const review=prepareSelectedMcpResultReview(manifest!,result,config,access,'What is the word count? Answer with the number.');
    try{
      const answer=await executeSelectedMcpResultReview(review,controller.signal,()=>true);
      expect(correctFour(answer.answer),'Exact positive answer four from the actual synthetic result').toBe(true);
    }finally{discardSelectedMcpResultReview(review);expect(posts).toEqual([review.body]);}
  }finally{controller.abort();globalThis.fetch=actualFetch;await observed;await fixture.close();}
});

test('normal selected MCP task uses real loopback MCP and real selected Ollama; no other transport',async({page},info)=>{
  test.skip(!ollama||!model,'Requires an explicitly provided live local Ollama and installed model tag.');
  test.setTimeout(240000);
  expect(ollama).toMatch(/^http:\/\/(?:127\.0\.0\.1|localhost|\[::1\]):[1-9]\d{0,4}$/);
  const server=await peer(),{endpoint,calls,digest,methods}=server;
  const origin=new URL(base).origin,posts:Record<string,unknown>[]=[],blocked:string[]=[];
  // Diagnostic observer of the actual model responses. Never fulfills a
  // request or changes the approved body. This test sends synthetic input.
  const summaryEvidence:Promise<void>[]=[];
  const observe=(response:Response)=>{
    if(response.url()!==ollama+'/api/chat'||response.request().method()!=='POST')return;
    const request=response.request().postDataJSON();
    const summary=request.stream===false;
    if(!summary&&request.stream!==true)return;
    summaryEvidence.push((async()=>{
      const evidence:Record<string,unknown>={status:response.status(),contentType:response.headers()['content-type']??null};
      try{
        // The selected summary has a fixed token/body budget. Retain only
        // bounded diagnostic bytes of this disposable synthetic response.
        const reported=response.headers()['content-length'];
        if(reported!==undefined&&Number(reported)>65536)throw Error('response exceeded diagnostic limit');
        const body=await response.body();evidence.bytes=body.byteLength;
        if(body.byteLength>65536)throw Error('response exceeded diagnostic limit');
        const raw=new TextDecoder('utf-8',{fatal:true}).decode(body);
        if(!summary){
          const chunks=raw.split('\n').filter(Boolean).map(line=>JSON.parse(line));
          evidence.chunkCount=chunks.length;evidence.last=chunks.at(-1);evidence.proposal=chunks.map(chunk=>chunk.message?.content??'').join('');
          evidence.raw=raw;
          return;
        }
        evidence.raw=raw;
        const value=JSON.parse(raw);
        evidence.envelopeKeys=Object.keys(value);evidence.model=value.model;evidence.done=value.done;evidence.doneReason=value.done_reason;
        evidence.messageKeys=value.message&&Object.keys(value.message);
        try{const parsed=JSON.parse(value.message?.content);evidence.answerType=typeof parsed?.answer;evidence.answer=parsed?.answer;}
        catch{evidence.invalidAnswerJson=true;}
      }catch(error){evidence.error=String(error).slice(0,256);}
      finally{
        const label=summary?'actual-approved-summary-response':'actual-opaque-action-response',file=info.outputPath(label+'.json');
        await writeFile(file,JSON.stringify(evidence,null,2),{mode:0o600});
        await info.attach(label,{path:file,contentType:'application/json'});
      }
    })());
  };
  page.on('response',observe);
  try{
    await page.route('**/*',r=>{const req=r.request(),u=new URL(req.url());
      if(u.origin===origin&&['GET','HEAD'].includes(req.method())&&!u.pathname.startsWith('/api/'))return r.continue();
      if(u.href===endpoint&&['POST','OPTIONS'].includes(req.method()))return r.continue();
      if(u.href===ollama+'/api/tags'&&['GET','OPTIONS'].includes(req.method()))return r.continue();
      if(u.href===ollama+'/api/chat'&&['POST','OPTIONS'].includes(req.method())){
        if(req.method()==='POST')posts.push(req.postDataJSON());return r.continue();
      }
      blocked.push(req.method()+' '+u.href);return r.abort();
    });
    await page.addInitScript(({endpoint,ollama,model})=>{
      localStorage.setItem('ai-agent-settings',JSON.stringify({version:0,state:{onboarding_complete:true,shownTips:[],modelConfig:{provider:'ollama',model,baseUrl:ollama,maxTokens:256,temperature:0},providerAccessPoints:{ollama}}}));
      localStorage.setItem('manus-local-mcp-v1',JSON.stringify([{name:'Disposable word counter',endpoint}]));
    },{endpoint,ollama,model});
    await page.goto(base);
    await page.getByRole('button',{name:'Application settings'}).click();
    await page.getByRole('button',{name:'MCP Servers',exact:true}).click();
    await clickExposedMcpAction(page,page.getByRole('button',{name:'Test and discover Disposable word counter',exact:true}));
    await clickExposedMcpAction(page,page.getByRole('button',{name:'Prepare manual call',exact:true}));
    const controls=page.getByRole('group',{name:'Manual local MCP tool'});
    await controls.getByLabel('Tool arguments (JSON)').fill(JSON.stringify({text:'alpha beta gamma delta'}));
    await controls.getByRole('button',{name:'Validate and preview call'}).click();
    await controls.getByRole('button',{name:'Prepare selected MCP agent task'}).click();
    await controls.getByLabel('Question for the approved result').fill('What is the word count? Answer with the number.');
    await controls.getByRole('button',{name:'Add selected MCP task to composer'}).click();
    const composer=page.getByPlaceholder('Describe your next objective...');
    await expect(composer).toHaveValue(/^Use MCP\.callSelectedLocal with reference: [0-9a-f-]{36}$/);
    expect(posts).toHaveLength(0);expect(calls).toHaveLength(0);await composer.press('Enter');
    const dialog=page.getByRole('dialog',{name:'Permission Required',exact:true}),preview=dialog.getByLabel('Exact selected MCP review');
    await expect(preview).toBeVisible({timeout:100000});expect(posts).toHaveLength(1);
    expect(JSON.stringify(posts[0])).not.toContain('alpha beta gamma delta');
    const format=JSON.stringify(posts[0].format);
    expect(format).toContain('reference');expect(format).not.toContain('MCP.callSelectedLocal');
    expect(format).not.toMatch(/[a-f0-9]{8}-[a-f0-9]{4}-/u);
    expect(JSON.parse(await preview.inputValue())).toMatchObject({endpoint,tool:'count_words',parameters:{name:'count_words',arguments:{text:'alpha beta gamma delta'}}});
    await dialog.getByRole('button',{name:/^Allow once/}).click();
    await expect(dialog.getByText('Exact selected local MCP model transfer')).toBeVisible({timeout:20000});
    expect(digest).toEqual([4]);expect(posts).toHaveLength(1);
    const transfer=JSON.parse(await preview.inputValue());
    expect(transfer).toMatchObject({untrustedResult:'Word count: 4',recipient:ollama+'/api/chat',model});
    await dialog.getByRole('button',{name:/^Allow once/}).click();
    const final=page.getByText(/^Local model interpretation of the approved MCP result \(not the server output\): /).first();
    await expect(final).toBeVisible({timeout:100000});
    const shown=((await final.textContent())??'').trim();
    const prefix='Local model interpretation of the approved MCP result (not the server output): ';
    expect(shown.startsWith(prefix)).toBe(true);
    const answer=JSON.parse(shown.slice(prefix.length));
    expect(typeof answer).toBe('string');expect(correctFour(answer)).toBe(true);
    expect(posts).toHaveLength(2);expect(posts[1]).toEqual(JSON.parse(transfer.exactRequestBody));expect(blocked).toEqual([]);
    expect(methods).toEqual(['initialize','notifications/initialized','tools/list','initialize','notifications/initialized','tools/list','tools/call']);
  }finally{page.off('response',observe);await Promise.allSettled(summaryEvidence);await server.close();}
});
