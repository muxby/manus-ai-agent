import { expect,test } from '@playwright/test';
import { readFile } from 'node:fs/promises';
const url=process.env.MANUS_TEST_BASE_URL || 'http://localhost:3000';
test('audit details and both downloads expose only origin and recorded synthetic counts',async({page})=>{
  await page.route('**/*',r=>new URL(r.request().url()).origin===new URL(url).origin?r.continue():r.abort());
  await page.goto(url); await page.getByRole('button',{name:/skip setup/i}).click();
  await page.getByRole('button',{name:'Application settings'}).click();
  await page.getByRole('button',{name:'Audit Log',exact:true}).click();
  await expect(page.getByRole('heading',{name:'Local Activity Log'})).toBeVisible();
  const csv=page.getByRole('button',{name:'Export CSV'}), summary=page.getByRole('button',{name:'Activity summary'});
  await expect(csv).toBeDisabled();await expect(summary).toBeDisabled();
  // Local fixture calls the same event writer that actual tools call; no network/file tool is executed.
  await page.evaluate(async()=>{
    const modulePath='/src/agent-core/security/audit.ts';
    const {auditService}=await import(modulePath);
    await auditService.writeLog({event_type:'network:blocked',actor:'agent',success:false,
      url:'https://account:private-marker@example.test:8443/secret/private-marker?token=private-marker#private-marker',
      file_path:'/class/private-marker',details:{fixture:'private-marker'}});
  });
  await expect(page.getByRole('cell',{name:'https://example.test:8443',exact:true})).toBeVisible();
  await page.getByRole('button',{name:'Details',exact:true}).click();
  await expect(page.getByText('No additional details recorded.')).toBeVisible();
  expect(await page.locator('main').count() ? await page.locator('main').innerText() : await page.locator('body').innerText()).not.toContain('private-marker');
  for(const [button,contains] of [[csv,'https://example.test:8443'],[summary,'Blocked network events: 1']] as const) {
    const done=page.waitForEvent('download');await button.click();const download=await done;
    const data=await readFile((await download.path())!,'utf8');
    expect(data).toContain(contains);expect(data).not.toContain('private-marker');expect(data).not.toContain('/secret/');
  }
});

test('attachment audit event and status labels stay readable in exact order at constrained widths',async({page})=>{
  await page.route('**/*',r=>new URL(r.request().url()).origin===new URL(url).origin?r.continue():r.abort());
  await page.setViewportSize({width:1720,height:980});
  await page.goto(url); await page.getByRole('button',{name:/skip setup/i}).click();
  await page.getByRole('button',{name:'Application settings'}).click();
  await page.getByRole('button',{name:'Audit Log',exact:true}).click();
  await expect(page.getByRole('heading',{name:'Local Activity Log'})).toBeVisible();
  // Six fixed, sanitized events simulate the two denials and one successful
  // read observed by the native oracle. No file or model access takes place.
  await page.evaluate(async()=>{
    const modulePath='/src/agent-core/security/audit.ts';
    const {auditService}=await import(modulePath);
    for(const success of [false,false,true]){
      const common={actor:'agent' as const,tool_name:'Attachments.readText',
        file_path:'/fixture/private-audit-marker',details:{fixture:'private-audit-marker'}};
      await auditService.writeLog({...common,event_type:'tool_execution_start'});
      await auditService.writeLog({...common,event_type:'tool_execution_end',success});
    }
  });
  const table=page.getByRole('table');
  const rows=table.locator('tbody tr').filter({has:page.getByRole('cell',{name:'Attachments.readText',exact:true})});
  await expect(rows).toHaveCount(6);
  const expected=[
    ['tool_execution_end','success'],['tool_execution_start','info'],
    ['tool_execution_end','failed'],['tool_execution_start','info'],
    ['tool_execution_end','failed'],['tool_execution_start','info'],
  ] as const;
  for(const size of [{width:1720,height:980},{width:1280,height:640},{width:900,height:640}]){
    await page.setViewportSize(size);
    // The summary must be accessible via the table's own scroll region even
    // when the surrounding desktop settings view is narrow. Match both the
    // DOM and rendered text for every ordered row, not just the title tooltip.
    for(let i=0;i<expected.length;i++){
      const row=rows.nth(i),status=row.getByRole('cell').nth(2),summary=row.getByRole('cell').nth(3);
      const [event,result]=expected[i];
      await expect(summary).toHaveText(event,{useInnerText:true});
      expect((await summary.textContent())?.trim()).toBe(event);
      expect((await status.innerText()).trim().toLowerCase()).toBe(result);
      expect((await status.textContent())?.trim().toLowerCase()).toBe(result);
      await expect(summary).toBeVisible();
      await summary.evaluate(cell=>cell.scrollIntoView({block:'center',inline:'center'}));
      await expect(summary).toBeInViewport({ratio:0.8});
      expect(await summary.evaluate(cell=>{
        // Verify the label itself has painted-area geometry inside every
        // clipping ancestor; a visible table cell/tooltip alone is not proof.
        const style=getComputedStyle(cell);
        if(style.overflowX==='hidden'||style.overflowX==='clip'||style.textOverflow==='ellipsis')return false;
        const walker=document.createTreeWalker(cell,NodeFilter.SHOW_TEXT);
        const rects:DOMRect[]=[];
        for(let node=walker.nextNode();node;node=walker.nextNode()){
          if(!node.textContent?.trim())continue;
          const range=document.createRange();range.selectNodeContents(node);
          rects.push(...Array.from(range.getClientRects()).filter(r=>r.width>0&&r.height>0));
        }
        if(!rects.length)return false;
        return rects.every(rect=>{
          let left=0,top=0,right=innerWidth,bottom=innerHeight;
          for(let parent:Element|null=cell;parent;parent=parent.parentElement){
            const css=getComputedStyle(parent),box=parent.getBoundingClientRect();
            if(['auto','scroll','hidden','clip'].includes(css.overflowX)){
              left=Math.max(left,box.left+parent.clientLeft);
              right=Math.min(right,box.left+parent.clientLeft+parent.clientWidth);
            }
            if(['auto','scroll','hidden','clip'].includes(css.overflowY)){
              top=Math.max(top,box.top+parent.clientTop);
              bottom=Math.min(bottom,box.top+parent.clientTop+parent.clientHeight);
            }
          }
          return rect.left>=left-2&&rect.right<=right+2&&rect.top>=top-2&&rect.bottom<=bottom+2;
        });
      })).toBe(true);
    }
    expect(await table.innerText()).not.toContain('private-audit-marker');
    expect(await table.textContent()).not.toContain('private-audit-marker');
  }
});
