import { GUIDE_LIMIT, parseGuide, type GuideStep, type Pixel } from '../../components/screen/freefallGuideGeometry';

// Only manually named image targets. IDs are assigned by Manus, not by a
// model, and never expose window handles or image coordinates to Ollama.
export type GuideTarget = Readonly<{label:string; point:Pixel}>;
export const FREEFALL_TARGET_LIMIT=6;
const labelLimit=64, objectiveLimit=512;
const printable=/^[\x20-\x7e]+$/;
export function validGuideLabel(s:string):boolean {
  return typeof s==='string'&&s.length<=labelLimit&&s===s.trim()&&printable.test(s);
}
export function validGuideObjective(s:string):boolean {
  return typeof s==='string'&&s.length<=objectiveLimit&&s===s.trim()&&printable.test(s);
}
export function prepareGuideTargets(targets:readonly GuideTarget[],w:number,h:number):readonly GuideTarget[]|null {
  if(!Array.isArray(targets)||!targets.length||targets.length>FREEFALL_TARGET_LIMIT)return null;
  const result:GuideTarget[]=[];
  for(const t of targets){
    if(!t||!validGuideLabel(t.label)||!t.point||
      !Number.isSafeInteger(t.point.x)||!Number.isSafeInteger(t.point.y)||
      !parseGuide('move '+t.point.x+' '+t.point.y,w,h)||
      result.some(r=>r.label.toLowerCase()===t.label.toLowerCase()||
        r.point.x===t.point.x&&r.point.y===t.point.y))return null;
    result.push(Object.freeze({label:t.label,point:Object.freeze({x:t.point.x,y:t.point.y})}));
  }
  return Object.freeze(result);
}

// Adaptation of pinned Freefall clients/core/src/lines.rs: element_id and
// element(), 146–164, 417–435 (MIT, see public/licenses/freefall-mit.txt).
// Canonical subset exactly "focus #N" or "click #N", no aliases, numeric
// coordinates, options or input dispatch. "focus" marks a point on the still.
export function parseFreefallTargetGuide(guide:string,targets:readonly GuideTarget[],w:number,h:number):readonly GuideStep[]|null{
  const saved=prepareGuideTargets(targets,w,h);
  if(!saved||typeof guide!=='string'||!guide||guide.length>96)return null;
  const lines=guide.split(/\r?\n/);
  if(lines.length>GUIDE_LIMIT)return null;
  const steps:string[]=[];
  for(const line of lines){
    const m=/^(focus|click) #([1-6])$/.exec(line);
    if(!m||m[0]!==line)return null;
    const target=saved[Number(m[2])-1];
    if(!target)return null;
    steps.push((m[1]==='focus'?'move':'click')+' '+target.point.x+' '+target.point.y);
  }
  const parsed=parseGuide(steps.join('\n'),w,h);
  return parsed&&Object.freeze(parsed.map(p=>Object.freeze(p)));
}
