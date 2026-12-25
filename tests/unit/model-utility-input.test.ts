import { afterEach, expect, it, vi } from 'vitest';
import type { PermissionRequest, PermissionResponse } from '../../src/agent-core/security/permissions';
import { permissionManager } from '../../src/agent-core/security/permissions';
import { auditService } from '../../src/agent-core/security/audit';
import { ToolRegistry } from '../../src/tools/registry';
import { defaultUtilities, prepareUtilityInput } from '../../src/tools/utilityInput';
import type { ToolContext } from '../../src/tools/types';
import { WordCountTool } from '../../src/tools/utilities';

const context: ToolContext = { sessionId: 'test', workingDirectory: '', onProgress: () => {}, signal: new AbortController().signal };
const registry = new ToolRegistry();
afterEach(() => vi.restoreAllMocks());

it('advertises finite, closed scalar contracts for every registered local utility', () => {
  expect(defaultUtilities).toEqual(registry.getAll().filter(t => t.name.startsWith('Utility.')));
  for (const tool of defaultUtilities) {
    expect(tool.schema.additionalProperties).toBe(false);
    for (const f of Object.values(tool.schema.properties) as Array<Record<string, unknown>>) {
      expect(['string', 'integer', 'number', 'boolean']).toContain(f.type);
      if (f.type === 'string') expect(f.maxLength).toBeGreaterThan(0);
    }
  }
});
it.each([
  ['wordCount', null], ['wordCount', []], ['wordCount', {}], ['wordCount', {text:12}],
  ['wordCount', {text:'private-invalid', extra:'private-invalid'}], ['wordCount', {text:'x'.repeat(8193)}],
  ['wordCount', {text:'🪐'.repeat(8193)}], ['base64Encode', {content:'a', urlSafe:'true'}],
  ['textTruncate', {text:'x',maxLength:-1}], ['textTruncate', {text:'x', maxLength:1.5}],
  ['numberBaseConvert', {input:'11',fromBase:3}], ['colorConvert', {color:'#ffffff',targetFormat:'cmyk'}],
  ['generateRandomInt', {min:0.5}], ['generateRandomFloat', {min:NaN}], ['generateRandomFloat', {min:3, max:1}],
] as const)('blocks malformed %s before consent, audit or utility execution', async (name, data) => {
  const tool = registry.getByName('Utility.'+name)!;
  const grant = vi.spyOn(permissionManager, 'checkPermission');
  const audit = vi.spyOn(auditService, 'writeLog');
  const run = vi.spyOn(tool, 'execute');
  const result = await registry.execute(tool.name, data, context);
  expect(result.success).toBe(false);
  expect(result.error).toMatch(/Invalid input.*did not run/);
  expect(result.error).not.toContain('private-invalid');
  expect(run).not.toHaveBeenCalled(); expect(grant).not.toHaveBeenCalled(); expect(audit).not.toHaveBeenCalled();
});
it('previews exactly the frozen parameters that run; even existing broad grants cannot bypass the dialog', async () => {
  const input = {text:'first\n\u202e<word> 🪐'};
  const original = input.text;
  const audit = vi.spyOn(auditService, 'writeLog').mockResolvedValue(undefined);
  const execute = vi.spyOn(WordCountTool, 'execute');
  const requests: PermissionRequest[] = [];
  function allow(req: PermissionRequest, respond: (r: PermissionResponse) => void) {
    requests.push(req);
    input.text='changed after proposal';
    respond({granted: true, scope:'once'}); // a strict one-time response
  }
  permissionManager.addPermission({id:'synthetic-utility-test',tool_category:'system:access', granted:true, scope:'always', granted_at:1});
  permissionManager.on('request',allow);
  try {
    expect((await registry.execute(WordCountTool.name,input,context)).output).toBe(3);
    expect((await registry.execute(WordCountTool.name,{text:'next'},context)).output).toBe(1);
    expect(requests).toHaveLength(2);
    expect(requests[0].onceOnly).toBe(true);
    expect(requests[0].preview?.kind).toBe('utility');
    const json=requests[0].preview!.content;
    expect(JSON.parse(json)).toEqual({text:original});
    expect(json).not.toContain('\u202e');
    expect(execute.mock.calls[0][0]).toEqual({text:original});
    expect(Object.isFrozen(execute.mock.calls[0][0])).toBe(true);
    expect(JSON.stringify(audit.mock.calls)).not.toContain('<word>');
  } finally {
    permissionManager.off('request',allow);
    permissionManager.revokePermission('synthetic-utility-test');
  }
});
it.each(['always','session'] as const)('a malformed %s scope never executes the exact preview utility',async scope=>{
  vi.spyOn(auditService,'writeLog').mockResolvedValue(undefined);
  const run=vi.spyOn(WordCountTool,'execute');
  const respond=(_req:PermissionRequest,reply:(response:PermissionResponse)=>void)=>reply({granted:true,scope});
  permissionManager.on('request',respond);
  try{
    const result=await registry.execute(WordCountTool.name,{text:'local private fixture'},context);
    expect(result).toMatchObject({success:false,output:null,errorCode:'permission_denied'});
    expect(run).not.toHaveBeenCalled();
  }finally{permissionManager.off('request',respond);run.mockRestore();}
});
it('rejects accessors without invoking them and accepts an exact Unicode boundary', () => {
  const read=vi.fn();
  expect(prepareUtilityInput(WordCountTool,Object.defineProperty({},'text',{enumerable:true,get:read}))).toHaveProperty('error');
  expect(read).not.toHaveBeenCalled();
  const text='🪐'.repeat(8192);
  expect(prepareUtilityInput(WordCountTool,{text})).toHaveProperty('input.text',text);
});
