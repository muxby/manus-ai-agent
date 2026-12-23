import { deepStrictEqual } from 'node:assert/strict';
import { it } from 'vitest';
import { parseReactStep, type ParsedReactStep } from '../../src/agent-core/reactStep';

const headers: Array<(name: string) => string> = [
  name => name + ': ',
  name => name.toLowerCase() + ': ',
  name => '\t' + name.toUpperCase() + '\t:\t',
  name => '**' + name + '**: ',
  name => '**' + name + ':** ',
  name => '> ' + name + ': ',
  name => '- ' + name + ': ',
  name => '> + __' + name + '__: ',
];

const layouts = [
  { nl: '\n', fence: false },
  { nl: '\r\n', fence: false },
  { nl: '\r\n', fence: true },
  { nl: '\r', fence: true },
];

function scenarios(h: (name: string) => string, seed: number): Array<[string, string[], ParsedReactStep]> {
  const text = [
    'مرحبا café 東京 🎮', 'line one\nFinal Answer: quoted', 'tab\tquote"slash\\',
    'combining e\u0301 and nul\u0000', 'literal ```json and { }', 'left\rright',
  ][seed % 6];
  const payload = { text, options: { seed, tags: ['a', null, seed % 2 === 0] } };
  const tool = 'Utility.wordCount';
  const thought = 'Count case ' + seed + '.';
  const answer = '**Result ' + seed + '** for ' + text.split(/[\r\n]/)[0];
  const th = h('Thought') + thought;
  const ac = h('Action') + tool;
  const input = h('Action Input') + JSON.stringify(payload);
  const fin = h('Final Answer') + answer;
  const obs = h('Observation') + 'Reported result ' + seed;
  const action: ParsedReactStep = { kind: 'action', thought: '', action: tool, actionInput: payload };
  const final: ParsedReactStep = { kind: 'final', thought: '', finalAnswer: answer };
  const bad: ParsedReactStep = { kind: 'invalid', attemptedAction: true };
  const badFinal: ParsedReactStep = { kind: 'invalid', attemptedAction: false };
  return [
    ['single action', [ac, input], action],
    ['action with thought', [th, ac, input], { ...action, thought }],
    ['pretty JSON', [ac, h('Action Input'), ...JSON.stringify(payload, null, 2).split('\n')], action],
    ['fenced JSON', [ac, h('Action Input'), '```json', JSON.stringify(payload), '```'], action],
    ['single answer', [fin], final],
    ['multiline answer', [th, fin, '', 'Done.'], { ...final, thought, finalAnswer: answer + '\n\nDone.' }],
    ['wrong order', [input, ac], bad],
    ['two actions', [ac, input, ac, input], bad],
    ['answer after action', [ac, input, fin], bad],
    ['answer before action', [fin, ac, input], bad],
    ['observation after action', [ac, input, obs], bad],
    ['observation before final', [obs, fin], bad],
    ['array input', [ac, h('Action Input') + JSON.stringify([payload])], bad],
    ['truncated JSON', [ac, input.slice(0, -1)], bad],
    ['unframed prefix', ['Unstructured case ' + seed, ac, input], bad],
    ['duplicate answer', [fin, fin], badFinal],
  ];
}

it('checks 102,400 distinct model responses across protocol shapes, formatting, and data', () => {
  const seen = new Set<string>();
  for (const [style, header] of headers.entries()) {
    for (const [layout, { nl, fence }] of layouts.entries()) {
      for (let seed = 0; seed < 200; seed++) {
        for (const [scenario, lines, expected] of scenarios(header, seed)) {
          const wire = (fence ? ['```text', ...lines, '```'] : [...lines, '']).join(nl);
          if (seen.has(wire)) throw new Error('Duplicate input: ' + [scenario, style, layout, seed].join('/'));
          seen.add(wire);
          try {
            deepStrictEqual(parseReactStep(wire), expected);
          } catch (error) {
            throw new Error('Failed case: ' + [scenario, style, layout, seed].join('/'), { cause: error });
          }
        }
      }
    }
  }
  deepStrictEqual(seen.size, 102_400);
}, 30_000);
