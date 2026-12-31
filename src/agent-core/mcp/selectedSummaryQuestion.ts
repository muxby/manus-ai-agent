// Identical to the established manual result-summary policy; kept local because
// the selected-agent transfer must reject before either network side effect.
const invisible=/[\x00-\x08\x0b-\x1f\x7f-\x9f\p{Cf}\u2028\u2029\uD800-\uDFFF]/u;
export function validMcpResultSummaryQuestion(question:unknown):question is string{
  return typeof question==='string'&&!!question.trim()&&question.length<=1024&&
    new TextEncoder().encode(question).length<=1024&&!invisible.test(question);
}
