import type { ModelProvider } from './os';
import { readScalar, requestedScalar, type ScalarType } from './scalarAnswer';

// A deliberately closed grammar, not a calculator and not a generic intent
// heuristic. Only a complete self-contained binary arithmetic request with
// an explicit number-only answer can omit the tool protocol. File/context
// references, questions requiring retrieval, quoted examples and follow-up
// instructions all fail this classification.
const smallWords = /(?:zero|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|(?:twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety)(?:[- ](?:one|two|three|four|five|six|seven|eight|nine))?)/.source;
const numeric = /[+-]?(?:[0-9]{1,12}(?:\.[0-9]{1,8})?|\.[0-9]{1,8})/.source;
const operand = '(?:'+numeric+'|'+smallWords+')';
const wordOperation = /(?:plus|minus|times|multiplied[ \t]+by|divided[ \t]+by)/.source;
const expression = '(?:'+numeric+'[ \t]*[+*/-][ \t]*'+numeric+'|'+operand+'[ \t]+'+wordOperation+'[ \t]+'+operand+')';
const closedArithmetic = new RegExp(String.raw`^(?:please[ \t]+)?(?:(?:what[ \t]+is|what's|calculate|compute|solve)[ \t]+)?`+
  expression+String.raw`[ \t]*[?!.][ \t\r\n]+(?:please[ \t]+)?(?:answer|respond|reply|return)[ \t]+(?:with[ \t]+only|only[ \t]+with|only)[ \t]+(?:(?:a|an|the|one)[ \t]+)?(?:number|integer)[.!]?[ \t]*$`,'i');

export function directArithmeticScalar(objective: string): 'number'|'integer'|undefined {
  if (objective.length > 256) return;
  const type = requestedScalar(objective);
  if ((type === 'number' || type === 'integer') && closedArithmetic.test(objective.trim())) return type;
}

export async function answerDirectScalar(provider: ModelProvider, objective: string,
  type: Extract<ScalarType,'number'|'integer'>, signal: AbortSignal, maxAttempts: number,
  onRepair:()=>void): Promise<string> {
  const fail=()=>Error('The model did not return the requested numeric answer. No tool was run.');
  // No calculated answer, examples, or expected value enter this request.
  // A generic number schema constrains shape, not the model's arithmetic.
  for(let attempt=0;attempt<Math.min(maxAttempts,2);attempt++){
    signal.throwIfAborted();
    const system='Solve the arithmetic in the supplied self-contained question. Return one JSON '+type+
      ' and nothing else. Do not use or request tools. Do not include any labels, explanation, Markdown or action commands.'+
      (attempt ? ' Your previous response was not a single valid number. Return the answer only.' : '');
    let output='';
    for await(const chunk of provider.chat([{role:'system',content:system},{role:'user',content:objective}],
      {signal,scalar:type,strictScalar:true})){
      signal.throwIfAborted();
      if(chunk.type==='error')throw fail();
      if(chunk.type!=='text'||!chunk.text)continue;
      output+=chunk.text;
      if(output.length>256)throw fail();
    }
    signal.throwIfAborted();
    try {
      const answer=readScalar(output,type);
      if(!Number.isFinite(Number(answer)))throw fail();
      return answer;
    }catch {
      if(attempt+1>=Math.min(maxAttempts,2))throw fail();
      onRepair();
    }
  }
  throw fail();
}
