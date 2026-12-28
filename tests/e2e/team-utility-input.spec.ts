import {expect,test} from '@playwright/test';

const app=process.env.MANUS_TEST_BASE_URL||'http://localhost:3000',origin=new URL(app).origin;
const provider='http://127.0.0.1:11981';
const value='black cat\nwhite fox.';

test.describe('reviewed named utility input from the real composer',()=>{
  test.use({serviceWorkers:'block'});
  for(const outcome of ['allow','panel-allow','slugify-allow','zero-count','empty-slug','deny','disagree','duplicate-primary','wrong-case','malformed','different-helper','unsupported-format','abort-review'] as const){
    test(outcome+' uses independent proposals and only existing exact approval',async({page})=>{
      const panel=outcome==='panel-allow',slug=outcome==='slugify-allow'||outcome==='empty-slug';
      const tool=slug?'Utility.slugify':'Utility.wordCount';
      const input=outcome==='empty-slug'?'!!!':outcome==='zero-count'?'':slug?' Hello  World! ':value;
      const output=slug?(outcome==='empty-slug'?'':'hello-world'):(outcome==='zero-count'?0:4);
      const fact='Actual approved local tool result ('+tool+', not model-generated): '+JSON.stringify(output);
      const args=JSON.stringify({text:input});
      const objective='Use '+(outcome==='wrong-case'?tool.toLowerCase():tool)+' with '+args;
      const action=(proposed=args)=>'Action: '+tool+'\nAction Input: '+proposed;
      const calls:Array<{messages:Array<{role:string,content:string}>,format?:unknown}>=[];
      const helperFormat={type:'object',properties:{text:{type:'string'}},required:['text'],additionalProperties:false};
      const unexpected:string[]=[];
      let tags=0;
      let release!:()=>void;
      const gate=new Promise<void>(resolve=>{release=resolve;});
      let settled!:()=>void;
      const lateSettled=new Promise<void>(resolve=>{settled=resolve;});
      let userStopped=false;
      await page.addInitScript(provider=>{
        localStorage.setItem('ai-agent-settings',JSON.stringify({version:0,state:{
          onboarding_complete:true,shownTips:['tip1','tip2','tip3'],fallbackProviderIds:[],
          modelConfig:{provider:'ollama',model:'fixture',baseUrl:provider,maxTokens:4096,temperature:0},
          providerAccessPoints:{ollama:provider},
        }}));
      },provider);
      await page.route('**/*',async route=>{
        const req=route.request(),u=new URL(req.url()),method=req.method();
        if(u.origin===origin&&['GET','HEAD'].includes(method)&&!/^\/api(?:\/|$)/.test(u.pathname))return route.continue();
        const headers={'access-control-allow-origin':origin,'access-control-allow-methods':'GET, POST, OPTIONS','access-control-allow-headers':'content-type'};
        if(u.origin===provider&&['/api/tags','/api/chat'].includes(u.pathname)&&method==='OPTIONS')return route.fulfill({headers,status:204});
        if(u.origin===provider&&u.pathname==='/api/tags'&&method==='GET'){tags++;return route.fulfill({headers,json:{models:[{name:'fixture'}]}});}
        if(u.origin!==provider||u.pathname!=='/api/chat'||method!=='POST'||calls.length>=(panel?4:2)){
          unexpected.push(method+' '+u.origin+u.pathname);return route.abort();
        }
        const call=req.postDataJSON();calls.push(call);
        const at=calls.length;
        if(at===1&&outcome==='unsupported-format')return route.fulfill({headers,status:400,json:{error:'Synthetic unsupported format'}});
        let reply:string;
        if(at===1)reply=outcome==='different-helper'?'{"text":"a different literal"}':outcome==='malformed'?'{"text":"wrong","text":"black cat\\nwhite fox."}':args;
        else if(outcome==='abort-review'&&at===2)reply='Fresh run.';
        else if(at===2)reply=outcome==='disagree'?action('{"text":"different"}')
          :outcome==='duplicate-primary'?action('{"text":"PRIMARY-DUPLICATE-CANARY","te\\u0078t":'+JSON.stringify(value)+'}'):action();
        else if(panel&&at===3){
          expect(JSON.parse(call.messages.at(-1).content)).toEqual({objective,draft:fact});
          reply='Propose the wrong count 99.';
        }else if(panel&&at===4){
          expect(JSON.parse(call.messages.at(-1).content).reviews).toEqual([{role:'alternative',note:'Propose the wrong count 99.'}]);
          reply='The count was 99.';
        }else throw Error('Unexpected model request');
        const delayed=outcome==='abort-review'&&at===1;
        try{
          if(delayed)await gate;
          return await route.fulfill({headers:{...headers,'content-type':'application/x-ndjson'},
            body:JSON.stringify({done:false,message:{role:'assistant',content:reply}})+'\n'+JSON.stringify({done:true})+'\n'});
        }catch(error){if(!delayed||!userStopped)throw error;}
        finally{if(delayed)settled();}
      });
      const queueStatuses=()=>page.evaluate(()=>JSON.parse(localStorage.getItem('manus-task-queue-store')!).state.tasks.map((task:{status:string})=>task.status));
      const recorded=()=>page.evaluate(()=>Object.values(JSON.parse(localStorage.getItem('manus-transcript-store')!).state.eventsBySession).flat() as Array<{type:string,detail:string}>);
      try{
        await page.goto(app);
        const composer=page.getByPlaceholder('Describe your next objective...');
        const dialog=page.getByRole('dialog',{name:'Permission Required'});
        const graph=page.getByRole('region',{name:'Agent coordination'});
        const helper=graph.locator('[data-coordination-agent="utility-input-reviewer"]');
        const submit=async(text:string)=>{await composer.fill(text);await composer.press('Enter');};
        await submit((panel?'/panel ':'/review ')+objective);
        if(outcome==='wrong-case'){
          await expect(page.getByText(/The explicitly reviewed utility is unavailable/).first()).toBeVisible();
          expect(calls).toHaveLength(0);expect(tags).toBe(0);
          await expect(dialog).toHaveCount(0);
          expect((await recorded()).filter(event=>event.type==='tool_call'||event.type==='tool_result'||event.type==='final_answer')).toEqual([]);
          expect(unexpected).toEqual([]);return;
        }
        await expect.poll(()=>calls.length).toBeGreaterThanOrEqual(1);
        expect(calls[0].messages).toHaveLength(2);
        expect(calls[0].format).toEqual(helperFormat);
        expect(calls[0]).not.toHaveProperty('tools');
        if(input)expect(JSON.stringify(calls[0].format)).not.toContain(input);
        expect(JSON.parse(calls[0].messages[1].content)).toMatchObject({objective,tool});
        expect(calls[0].messages[0].content).toContain('cannot call any tools');
        if(outcome==='abort-review'){
          await expect(helper.getByText('thinking',{exact:true})).toBeVisible();
          await expect(dialog).toHaveCount(0);
          await page.getByRole('button',{name:'Abort',exact:true}).click();userStopped=true;
          await expect.poll(queueStatuses).toEqual(['cancelled']);
          await expect(helper.getByText('cancelled',{exact:true})).toBeVisible();
          const stopped=await recorded();
          release();await lateSettled;
          await submit('/solo /text A fresh ordinary request.');
          await expect(page.getByText('Fresh run.',{exact:true}).first()).toBeVisible();
          expect(calls).toHaveLength(2);expect(calls[1]).not.toHaveProperty('format');
          expect((await recorded()).filter(event=>event.type==='tool_call'||event.type==='tool_result')).toEqual([]);
          expect(stopped.filter(event=>event.type==='final_answer')).toEqual([]);
          await expect(helper).toHaveCount(0);
        }else if(outcome==='malformed'||outcome==='different-helper'||outcome==='unsupported-format'||outcome==='disagree'||outcome==='duplicate-primary'){
          const helperFailed=outcome==='malformed'||outcome==='different-helper'||outcome==='unsupported-format';
          const diagnostic=helperFailed?'No usable utility input review was received.':'The primary and input reviewer did not agree';
          await expect(page.getByText(new RegExp(diagnostic)).first()).toBeVisible();
          await expect(dialog).toHaveCount(0);
          expect(calls).toHaveLength(helperFailed?1:2);
          if(!helperFailed)expect(calls[1]).not.toHaveProperty('format');
          expect((await recorded()).filter(event=>event.type==='tool_call'||event.type==='tool_result'||event.type==='final_answer')).toEqual([]);
          expect(JSON.stringify(await recorded())).not.toContain('PRIMARY-DUPLICATE-CANARY');
        }else{
          await expect(helper.getByText('completed',{exact:true})).toBeVisible();
          await expect(dialog).toBeVisible();
          expect(calls).toHaveLength(2);
          expect(calls[1].messages.at(-1)?.content).toBe(objective);
          expect(calls[1]).not.toHaveProperty('format');
          const preview=dialog.getByLabel('Exact utility input');
          expect(JSON.parse((await preview.textContent())!)).toEqual({text:input});
          await expect(dialog.getByRole('button',{name:/Allow always|Allow this session/})).toHaveCount(0);
          expect((await recorded()).filter(event=>event.type==='tool_result')).toEqual([]);
          if(outcome==='deny'){
            await dialog.getByRole('button',{name:/^Deny/}).click();
            await expect(page.getByText('Permission not granted for Utility.wordCount. The tool did not run, and the task was stopped.',{exact:true}).first()).toBeVisible();
            expect(calls).toHaveLength(2);
            expect((await recorded()).filter(event=>event.type==='final_answer')).toEqual([]);
          }else{
            await dialog.getByRole('button',{name:/^Allow once/}).click();
            const rendered=page.locator('[data-index] .prose').filter({hasText:fact}).last();
            await expect(rendered).toContainText(fact);
            if(panel)await expect(rendered).toContainText('Unverified AI review (no further tools used): The count was 99.');
            expect(calls).toHaveLength(panel?4:2);
            if(panel){expect(calls[2]).not.toHaveProperty('format');expect(calls[3]).not.toHaveProperty('format');}
            const history=await recorded();
            expect(history.filter(event=>event.type==='tool_result').map(e=>e.detail)).toEqual([String(output)]);
            expect(history.filter(event=>event.type==='final_answer').map(e=>e.detail)).toEqual([
              panel?fact+'\n\nUnverified AI review (no further tools used): The count was 99.':fact,
            ]);
            await expect(graph.locator('[data-coordination-agent]')).toHaveCount(panel?3:2);
            if(panel)await expect(graph.locator('[data-coordination-agent="alternative"]').getByText('completed',{exact:true})).toBeVisible();
          }
        }
        expect(unexpected).toEqual([]);
      }finally{release();}
    });
  }
});
