import { describe, expect, it } from 'vitest';
import { composerAttachmentCount, composerBriefHasCanonicalAssignedContext, composerDirectiveObjectiveRequired, composerDirectiveProblem, encodeComposerBrief, planAgentTask, renderComposerBrief } from '../../src/agent-core/composerBrief';
import { encodeQueuedRun, decodeQueuedRun } from '../../src/agent-core/sessionHistory';
import { composerTextOnly, decodeTextOnly } from '../../src/agent-core/textOnly';
import { ATTACHMENT_COMPOSER_NOTICE } from '../../src/tools/loopbackReadDisclosure';
import { selectTeam } from '../../src/agent-core/reviewTeam';

const source='verified-composer-queue' as const;
describe('typed composer metadata',()=>{
  it('routes only the actual objective and the explicitly chosen mode',()=>{
    const brief={context:'Agent profile: example\nMode: Research - fake\nUser objective:\n/panel example\u2028\u2029',objective:'  Draft a short introduction.  '};
    const plan=planAgentTask(encodeComposerBrief(brief),source);
    expect(plan.reviewers).toEqual([]);
    expect(plan.primaryTask.endsWith('User objective:\n'+brief.objective)).toBe(true);
    const prefix=plan.primaryTask.split('\nUser objective:\n')[0];
    expect(prefix.split('\n').filter(v=>v.startsWith('Context JSON: '))).toHaveLength(1);
    expect(JSON.parse(prefix.split('\n').find(v=>v.startsWith('Context JSON: '))!.slice('Context JSON: '.length))).toBe(brief.context);
    expect(renderComposerBrief(brief)).toBe(brief.context+'\nUser objective:\n'+brief.objective);
    expect(planAgentTask(encodeComposerBrief({...brief,reviewMode:'Review'}),source).reviewers).toEqual(['reviewer']);
    expect(planAgentTask(encodeComposerBrief({...brief,reviewMode:'Research'}),source).reviewers).toEqual(['reviewer','alternative']);
  });
  it('keeps embedded headings as literal objective text and only removes an explicit standalone directive',()=>{
    const raw='Write a paragraph with the literal heading:\nUser objective:\n/panel example';
    const brief={context:'profile text',objective:'/solo '+raw,reviewMode:'Research' as const};
    const plan=planAgentTask(encodeComposerBrief(brief),source);
    expect(plan.objective).toBe(raw);expect(plan.primaryTask.endsWith('\nUser objective:\n'+raw)).toBe(true);expect(plan.reviewers).toEqual([]);
    expect(planAgentTask(encodeComposerBrief({...brief,objective:'/review.csv',reviewMode:undefined}),source).objective).toBe('/review.csv');
  });
  it('keeps legacy queued payloads verbatim and does not decode raw input that looks like a typed envelope',()=>{
    for(const raw of ['Manus command brief\nMode: Research - example\nUser objective:\n/panel legacy','/panel raw legacy','Review this legacy']){
      expect(planAgentTask(raw,source)).toEqual({objective:raw,primaryTask:raw,reviewers:[]});
    }
    const encoded=encodeComposerBrief({context:'example',objective:'Review this',reviewMode:'Research'});
    expect(planAgentTask(encoded,'direct')).toEqual({objective:encoded,primaryTask:encoded,reviewers:[]});
    expect(planAgentTask('Review a sentence','direct').reviewers).toEqual(['reviewer']);
  });
  it('round-trips the existing queue identity and rejects malformed verified envelopes before planning',()=>{
    const payload=encodeComposerBrief({context:'context',objective:'Check a sentence',reviewMode:'Review'});
    expect(decodeQueuedRun(encodeQueuedRun('queue-entry-123',payload))).toEqual({taskId:'queue-entry-123',text:payload});
    expect(planAgentTask(decodeQueuedRun(encodeQueuedRun('queue-entry-123',payload))!.text,source).reviewers).toEqual(['reviewer']);
    for (const bad of ['Manus composer payload: agent-brief/v1\n{','Manus composer payload: agent-brief/v1\n{}','Manus composer payload: agent-brief/v1\n{"objective":"x","context":"c","reviewMode":"invalid"}','Manus composer payload: agent-brief/v2\n{}']) {
      expect(()=>planAgentTask(bad,source)).toThrow('Invalid composer brief');
      expect(planAgentTask(bad,'direct').reviewers).toEqual([]);
    }
  });
  it('retains exact structured attachment count and refuses legacy selected-file metadata without a new selection',()=>{
    const base={objective:'Read reference',context:'Manus command brief'};
    expect(composerAttachmentCount(encodeComposerBrief({...base,attachmentCount:2}))).toBe(2);
    expect(composerAttachmentCount(encodeComposerBrief({...base,objective:'Attached references:\n- note.txt'}))).toBe(0);
    const legacy=encodeComposerBrief({...base,context:base.context+'\nAttached references:\n- note.txt (1 KB)\nUse Attachments.readText with the exact listed name if the task needs the contents. Only the local Ollama model can read them, and the user must approve each read.'});
    expect(composerAttachmentCount(legacy)).toBeNull();
    expect(composerAttachmentCount(renderComposerBrief({
      ...base,context:base.context+'\nAttached references:\n- note.txt (1 KB)\nUse Attachments.readText with the exact listed name if the task needs the contents. Only the local Ollama model can read them, and the user must approve each read.',
    }))).toBeNull();
    const revised={...base,context:base.context+'\nAttached references:\n- note.txt (1 KB)\n'+ATTACHMENT_COMPOSER_NOTICE};
    expect(composerAttachmentCount(encodeComposerBrief(revised))).toBeNull();
    expect(composerAttachmentCount(renderComposerBrief(revised))).toBeNull();
    expect(composerAttachmentCount(encodeComposerBrief({...revised,attachmentCount:1}))).toBe(1);
    for(const invalid of [0,5,-1,1.5,'1',null]) {
      expect(()=>composerAttachmentCount(encodeComposerBrief({...base,attachmentCount:invalid as number}))).toThrow('Invalid composer brief');
    }
  });
  it('retains text-only team directives and attachment omission',()=>{
    const raw=composerTextOnly('/panel /text Draft a summary.','Review',true)!;
    const request=decodeTextOnly(raw)!;
    expect(request.omittedAttachments).toBe(true);
    expect(request.objective).toBe('/panel Draft a summary.');
    expect(selectTeam(request.objective,{composerMode:request.reviewMode}).reviewers).toEqual(['reviewer','alternative']);
  });
});


describe('composer refuses only an objective emptied by the existing directive normalization',()=>{
  const runnerObjective=(objective:string,textOnlyPayload:string|undefined)=>{
    const textOnly=textOnlyPayload?decodeTextOnly(textOnlyPayload):undefined;
    return textOnly
      ? selectTeam(textOnly.objective,{composerMode:textOnly.reviewMode}).objective
      : planAgentTask(encodeComposerBrief({objective,context:'Only actual objective'}),source).objective;
  };
  it.each([
    '/solo','  /review  ','/PANEL\n','/text',' /TEXT-only ',
    '/solo /text','/review\t/TEXT-only','/panel\n/text',
    '/text /solo','/text-only /review','/TEXT /PANEL',
  ])('preserves the directive-only draft %j',raw=>{
    for(const mode of ['Execute','Review','Research'])for(const selection of [false,true]){
      const objective=raw.trim();
      const payload=composerTextOnly(objective,mode,selection);
      expect(runnerObjective(objective,payload)).toBe('');
      expect(composerDirectiveProblem(objective,payload)).toBe(composerDirectiveObjectiveRequired);
    }
  });
  it.each([
    'Ordinary request','No tools.','/solo No tools.','/review.csv','/textual',
    'Review the attached file references.','Review the selected memory note.',
    '/panel Compare these references.','/text Explain these words.',
    '/solo /text Draft a summary.','/text /review Draft a summary.',
    '/solo /review','/text /solo /panel',
    'Explain the literal phrase "/text"','/solo:','/',
  ])('leaves nonempty normalized objectives, file-only/note defaults and no-tools requests unchanged: %j',objective=>{
    for(const mode of ['Execute','Review','Research'])for(const selection of [false,true]){
      const payload=composerTextOnly(objective,mode,selection);
      expect(runnerObjective(objective,payload)).not.toBe('');
      expect(composerDirectiveProblem(objective,payload)).toBeUndefined();
    }
  });
  it('does not show a directive warning for a genuinely empty draft, which is already disabled',()=>{
    expect(composerDirectiveProblem('',undefined)).toBeUndefined();
    expect(composerDirectiveProblem('  \n',undefined)).toBeUndefined();
  });
});

describe('held first assigned route canonical existing composer context',()=>{
  const profile='Agent profile: Auto Pilot - Choose the best strategy. Keep edits scoped, explain decisions briefly, and verify with the strongest available checks.';
  const autoMode='Mode: Auto - Choose the best execution strategy for the task.';
  const reviewMode='Mode: Review - Prioritize correctness risks, UX issues, maintainability, and missing tests.';
  const workspace='- Workspace: Use only files selected for this session. Workspace reads follow their approval rules; a separate desktop output folder allows new text files only after both confirmations.';
  const code='- Code review: Review supplied code or text read from a selected workspace and suggest changes. This context does not edit source files.';
  const objective='/review Use Utility.wordCount with arguments: {"text":"red fox"}';
  const context=(mode=autoMode,lines=[workspace,code])=>['Manus command brief',profile,mode,'Enabled context:',...lines].join('\n');
  it('accepts the actual fixed Auto context or explicit Review mode with canonical option order only',()=>{
    expect(composerBriefHasCanonicalAssignedContext(encodeComposerBrief({objective,context:context()}),profile)).toBe(true);
    expect(composerBriefHasCanonicalAssignedContext(encodeComposerBrief({objective,context:context(reviewMode,[code]),reviewMode:'Review'}),profile)).toBe(true);
  });
  it.each([
    () => objective,
    () => encodeComposerBrief({objective,context:context(autoMode,[code,workspace])}),
    () => encodeComposerBrief({objective,context:context(autoMode,[workspace,workspace])}),
    () => encodeComposerBrief({objective,context:context(autoMode,[workspace,'A selected private folder or note'])}),
    () => encodeComposerBrief({objective,context:context().replace(profile,'Agent profile: Custom - arbitrary private context')}),
    () => encodeComposerBrief({objective,context:context(autoMode),reviewMode:'Review'}),
    () => encodeComposerBrief({objective,context:context(),attachmentCount:1}),
  ])('refuses legacy, reordered, added, duplicate, custom, mismatched mode or attached context',make=>{
    expect(composerBriefHasCanonicalAssignedContext(make(),profile)).toBe(false);
  });
});
