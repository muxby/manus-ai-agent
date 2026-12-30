import {describe,expect,it,vi} from 'vitest';

describe('preset and registry module initialization order',()=>{
  it('can initialize the actual runtime preset module before constructing its fixed registry',async()=>{
    vi.resetModules();
    const preset=await import('../../src/agent-core/agentWorkflowPreset');
    const registry=await import('../../src/tools/registry');
    const descriptor=await import('../../src/agent-core/agentWorkflowPresetTool');
    expect(registry.globalRegistry.getByName(descriptor.presetToolName)).toBe(descriptor.RunAgentPresetTool);
    expect(preset.RunAgentPresetTool).toBe(descriptor.RunAgentPresetTool);
  });
  it('can initialize the actual registry before opening workflow or preset runtime modules',async()=>{
    vi.resetModules();
    const registry=await import('../../src/tools/registry');
    const preset=await import('../../src/agent-core/agentWorkflowPreset');
    const descriptor=await import('../../src/agent-core/agentWorkflowPresetTool');
    expect(registry.globalRegistry.getByName(descriptor.presetToolName)).toBe(descriptor.RunAgentPresetTool);
    expect(preset.RunAgentPresetTool).toBe(descriptor.RunAgentPresetTool);
  });
});
