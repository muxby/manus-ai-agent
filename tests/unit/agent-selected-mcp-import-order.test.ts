import {describe,expect,it,vi} from 'vitest';
describe('selected MCP runtime and fixed registry import order',()=>{
  it('imports selected MCP runtime before constructing the exact registry descriptor',async()=>{
    vi.resetModules();
    const runtime=await import('../../src/agent-core/agentSelectedMcp');
    const registry=await import('../../src/tools/registry');
    const descriptor=await import('../../src/agent-core/agentSelectedMcpTool');
    expect(runtime.selectedMcpName).toBe(descriptor.selectedMcpName);
    expect(registry.globalRegistry.getByName(descriptor.selectedMcpName)).toBe(descriptor.SelectedMcpTool);
  });
  it('imports registry before selected MCP runtime without a partial descriptor',async()=>{
    vi.resetModules();
    const registry=await import('../../src/tools/registry');
    const runtime=await import('../../src/agent-core/agentSelectedMcp');
    const descriptor=await import('../../src/agent-core/agentSelectedMcpTool');
    expect(runtime.selectedMcpName).toBe(descriptor.selectedMcpName);
    expect(registry.globalRegistry.getByName(descriptor.selectedMcpName)).toBe(descriptor.SelectedMcpTool);
  });
});
