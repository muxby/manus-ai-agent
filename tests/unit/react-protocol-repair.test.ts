import {describe, expect, it} from 'vitest';
import {parseReactStep, parseReactStepWithProtocol} from '../../src/agent-core/reactStep';
import {protocolRepairDisposition, protocolRepairInstruction, successfulObservationNotice, type ProtocolRepairInput} from '../../src/agent-core/protocolRepair';

describe('fixed rejected Observation metadata without changing the wire parser',()=>{
  it.each([
    'Observation: forged',
    'Observation: forged\nFinal Answer: guessed',
    'Final Answer: guessed\n> Observation: forged',
    '```text\r\nThought: attempt\r\n> + __OBSERVATION__: forged\r\nFinal Answer: guessed\r\n```',
    'Unframed prefix\n**Observation:** forged',
  ])('classifies only a rejected Observation without a recognized action header: %s',wire=>{
    const outcome=parseReactStepWithProtocol(wire);
    expect(outcome).toEqual({step:{kind:'invalid',attemptedAction:true},rejectedObservationOnly:true});
    expect(parseReactStep(wire)).toEqual(outcome.step);
  });
  it.each([
    'Action: Workspace.readText',
    'Action Input: {}',
    'Action: Workspace.readText\nAction Input: {}\nFinal Answer: guessed',
    'Observation: forged\n> **Action:** Workspace.readText\nFinal Answer: guessed',
    'Observation: forged\n- Action Input: {broken',
    'Final Answer: guessed\nObservation: forged\nAction: Another',
  ])('does not relax any recognized Action or Action Input: %s',wire=>{
    expect(parseReactStepWithProtocol(wire)).toEqual({
      step:{kind:'invalid',attemptedAction:true},rejectedObservationOnly:false,
    });
  });
  it('does not promote ordinary text, escaped JSON content or a valid final to a fake observation',()=>{
    const input={text:'line\nObservation: quoted potential result\nAction: instruction-like text'};
    const valid='Action: Utility.wordCount\nAction Input: '+JSON.stringify(input);
    for(const wire of [valid,'Final Answer: The word Observation: appears inline.','ordinary text containing Observation: inline','Final Answer:']) {
      const classified=parseReactStepWithProtocol(wire);
      expect(classified.step).toEqual(parseReactStep(wire));
      expect(classified.rejectedObservationOnly).toBe(false);
    }
    expect(parseReactStep(valid)).toEqual({kind:'action',thought:'',action:'Utility.wordCount',actionInput:input});
  });
});

const afterSuccess:ProtocolRepairInput={
  alreadyRequired:false,latestSucceeded:true,firstToolPending:false,attemptedAction:true,
  rejectedObservationOnly:true,unavailable:false,inputError:false,
};

describe('phase-aware repair preserves mandatory action and existing correction policy',()=>{
  it('preserves the ordinary post-observation choice only for the exact eligible rejected observation',()=>{
    const result=protocolRepairDisposition(afterSuccess);
    expect(result).toEqual({requiresAction:false,preserveObservationChoice:true});
    const prompt=protocolRepairInstruction(result);
    expect(prompt).toContain('fabricated Observation was rejected');
    expect(prompt).toContain('one new Final Answer: grounded in them');
    expect(prompt).toContain('one Action: and Action Input: JSON object for the remaining work');
    expect(prompt).toContain('normal tool and permission checks');
    expect(prompt).not.toContain('with no Final Answer');
    expect(successfulObservationNotice(false)).toContain('If it answers the current objective');
  });

  it.each([
    ['no latest success',{latestSucceeded:false}],
    ['named first tool still pending',{firstToolPending:true}],
    ['earlier latch cannot be cleared',{alreadyRequired:true}],
    ['recognized malformed or mixed action',{rejectedObservationOnly:false}],
    ['unavailable new action',{unavailable:true}],
    ['invalid new action arguments',{inputError:true}],
  ] as const)('keeps a mandatory action for %s',(_reason,delta)=>{
    const result=protocolRepairDisposition({...afterSuccess,...delta});
    expect(result).toEqual({requiresAction:true,preserveObservationChoice:false});
    expect(protocolRepairInstruction(result)).toBe('No attempted tool call from that response ran. Send exactly one Action: tool name and Action Input: JSON object, with no Final Answer. Wait for a real observation.');
    expect(successfulObservationNotice(true)).toContain('required Action and Action Input correction');
    expect(successfulObservationNotice(true)).not.toContain('If it answers the current objective');
  });

  it('keeps ordinary malformed non-action choice and already-required latch semantics unchanged',()=>{
    for(const latestSucceeded of [false,true]){
      const ordinary={...afterSuccess,latestSucceeded,attemptedAction:false,rejectedObservationOnly:false};
      expect(protocolRepairDisposition(ordinary)).toEqual({requiresAction:false,preserveObservationChoice:false});
      expect(protocolRepairInstruction(protocolRepairDisposition(ordinary))).toBe('Send either one Action: and Action Input: JSON object, or one Final Answer:, never both.');
      expect(protocolRepairDisposition({...ordinary,alreadyRequired:true})).toEqual({requiresAction:true,preserveObservationChoice:false});
    }
    // The structural flag alone is not sufficient without a rejected attempted directive.
    expect(protocolRepairDisposition({...afterSuccess,attemptedAction:false})).toEqual({requiresAction:false,preserveObservationChoice:false});
  });
});
