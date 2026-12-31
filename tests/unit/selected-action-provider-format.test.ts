import {afterEach,describe,expect,it,vi} from 'vitest';
import {OllamaProvider,ProviderFactory,type ChatOptions,type ModelProvider} from '../../src/agent-core/os';
import {selectedActionProposalMessages,selectedActionProposalSchema} from '../../src/agent-core/selectedActionProposal';

afterEach(()=>vi.unstubAllGlobals());
const messages=selectedActionProposalMessages('Workflow.runTextPreset','Synthetic choice 52');
async function drain(provider:ModelProvider,options:ChatOptions){
  const chunks=[];for await(const chunk of provider.chat(messages,options))chunks.push(chunk);return chunks;
}
describe('selected action format has an exclusive fixed local wire mode',()=>{
  it('sends a task-agnostic schema and selected messages only; no arbitrary schema or answer',async()=>{
    const fetcher=vi.fn(async(_url:string,_init:RequestInit)=>new Response('{"message":{"content":"wire"},"done":true}\n'));
    vi.stubGlobal('fetch',fetcher);
    const signal=new AbortController().signal;
    const provider=new OllamaProvider({provider:'ollama',model:'local:qwen2.5:1.5b',temperature:0,maxTokens:256});
    expect(await drain(provider,{signal,selectedActionProposal:true})).toEqual([{type:'text',text:'wire'}]);
    const [url,req]=fetcher.mock.calls[0];
    expect(url).toBe('http://localhost:11434/api/chat'); expect(req.signal).toBe(signal);
    expect(req.credentials).toBe('omit');expect(req.redirect).toBe('error');
    const body=JSON.parse(String(req.body));
    expect(body).toEqual({model:'qwen2.5:1.5b',messages,stream:true,format:selectedActionProposalSchema(),options:{temperature:0,num_predict:256}});
    const shape=JSON.stringify(body.format);
    for(const s of ['Workflow.runTextPreset','Synthetic choice 52','answer'])expect(shape).not.toContain(s);
    expect(body.format.properties.kind.enum).toEqual(['invoke','refuse']);
    await drain(provider,{signal});
    expect(JSON.parse(String(fetcher.mock.calls[1][1].body))).not.toHaveProperty('format');
  });
  it.each([
    {scalar:'integer'} as ChatOptions,{strictScalar:true},{noteDigits:true},{htmlVerbatim:true},{textVerbatim:true},
    {utilityInputReview:true},{stop:[]}
  ] satisfies ChatOptions[])('rejects simultaneous generation mode before transport: %j',async conflict=>{
    const fetcher=vi.fn();vi.stubGlobal('fetch',fetcher);
    const provider=new OllamaProvider({provider:'ollama',model:'local:qwen2.5:1.5b',temperature:0,maxTokens:256});
    await expect(drain(provider,{...conflict,selectedActionProposal:true})).rejects.toThrow('Conflicting selected action proposal mode.');
    expect(fetcher).not.toHaveBeenCalled();
  });
  it.each(['qwen:cloud','qwen-cloud','local:qwen:Cloud','local:local:qwen','qwen ', '', 'qwen\u202e'])(
    'rejects explicit remote, absent or invalid selected tag before transport: %j',async model=>{
      const fetcher=vi.fn();vi.stubGlobal('fetch',fetcher);
      const provider=new OllamaProvider({provider:'ollama',model,temperature:0,maxTokens:256});
      await expect(drain(provider,{selectedActionProposal:true})).rejects.toThrow('explicitly configured nonremote Ollama tag');
      expect(fetcher).not.toHaveBeenCalled();
    });
  it.each(['openai','anthropic','google'] as const)('refuses selected proposal on %s before network',async provider=>{
    const fetcher=vi.fn();vi.stubGlobal('fetch',fetcher);
    const instance=ProviderFactory.create({provider,model:'synthetic-test',apiKey:'synthetic-no-network',temperature:0,maxTokens:256});
    await expect(drain(instance,{selectedActionProposal:true})).rejects.toThrow('Selected action proposals require the selected local Ollama provider.');
    expect(fetcher).not.toHaveBeenCalled();
  });
});
