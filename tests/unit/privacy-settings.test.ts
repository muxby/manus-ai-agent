import { expect, it, vi } from 'vitest';
import { PermissionManager } from '../../src/agent-core/security/permissions';
import { forgetReviewedAgentGrants, isAgentGrant } from '../../src/components/settings/rememberedAgentGrants';
import type { ToolPermission } from '../../src/db/schema';
const permission=(id:string,tool_category:string,granted=true,scope:ToolPermission['scope']='always'):ToolPermission=>({
  id,tool_category,granted,scope,granted_at:1,
});

it('forgetting reviewed agent decisions preserves default, workflow and unreviewed decisions',async()=>{
  const manager=new PermissionManager();
  const workspace=permission('workspace','workspace:one',true,'session');
  // Populate a real remembered session decision through the actual manager.
  const allow=(_req:unknown,respond:(v:{granted:boolean,scope:'session'})=>void)=>respond({granted:true,scope:'session'});
  manager.on('request',allow);
  expect(await manager.checkPermission('Workspace.readText',workspace.tool_category,'Synthetic read')).toBe(true);
  manager.off('request',allow);
  const deny=permission('deny','workspace:two',false);
  const utility=permission('utility','system:access');
  const other=permission('unrelated','workflow:word-count');
  manager.addPermission(deny);manager.addPermission(utility);manager.addPermission(other);
  const reviewed=manager.getPermissions().filter(isAgentGrant).map(p=>({...p}));
  const fresh=permission('fresh','workspace:three');
  manager.addPermission(fresh);
  expect(forgetReviewedAgentGrants(manager,reviewed)).toBe(3);
  expect(manager.getPermissions()).toEqual(expect.arrayContaining([other,fresh]));
  expect(manager.getPermissions().some(p=>p.tool_category==='network:allowlist')).toBe(true);
  expect(manager.getPermissions().filter(isAgentGrant)).toEqual([fresh]);
  expect(await manager.checkPermission('Workspace.readText',workspace.tool_category,'Synthetic read')).toBe(false);
});
it('skips newly replaced or removed records rather than clearing arbitrary ids',()=>{
  const manager=new PermissionManager();
  const existing=permission('existing','workspace:one'), replaced=permission('replaced','workspace:two');
  const removed=permission('removed','system:access'), unrelated=permission('unrelated','network:another');
  for(const p of [existing,replaced,removed,unrelated])manager.addPermission(p);
  const snapshot=manager.getPermissions().filter(isAgentGrant).map(p=>({...p}));
  const changed={...replaced,granted:false,granted_at:2};
  manager.addPermission(changed);manager.revokePermission(removed.id);
  const spy=vi.spyOn(manager,'revokePermission');
  expect(forgetReviewedAgentGrants(manager,[...snapshot,unrelated])).toBe(1);
  expect(spy.mock.calls).toEqual([[existing.id]]);
  expect(manager.getPermissions()).toContainEqual(changed);
  expect(manager.getPermissions()).toContainEqual(unrelated);
});
