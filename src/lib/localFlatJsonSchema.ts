/** Deliberately restricted flat-object JSON Schema subset.
 * No evaluation, regex supplied by a caller, network I/O, or references. */
export const MAX_FLAT_JSON_BYTES=4096;
const MAX_PROPERTIES=32, MAX_NODES=512, MAX_DEPTH=8;
const invalidSchema=()=>Error('Unsupported flat schema. Use a closed object with supported scalar fields; references and other keywords are not supported.');
const badJson=()=>Error('Expected bounded, unambiguous JSON with unique object keys and literal safe integers.');
const unsafe=new Set(['__proto__','prototype','constructor']);
const labelPattern=/^[A-Za-z_][A-Za-z0-9_.-]{0,63}$/;
type Obj=Record<string,unknown>;
type Scalar=string|number|boolean|null;
type ScalarType='string'|'integer'|'boolean'|'null';
type Field={type:ScalarType;enum?:Scalar[];minLength?:number;maxLength?:number;minimum?:number;maximum?:number};
type Contract={fields:Map<string,Field>;required:Set<string>};
type Issue={field?:string;code:'root-type'|'missing-required'|'unexpected-property'|'wrong-type'|'enum'|'min-length'|'max-length'|'minimum'|'maximum'};
export type FlatValidation={valid:boolean;issues:Issue[]};

export function requireFlatJsonText(text:unknown):asserts text is string{
  if(typeof text!=='string'||text.length>MAX_FLAT_JSON_BYTES||/[\ud800-\udfff]/u.test(text)||
    new TextEncoder().encode(text).length>MAX_FLAT_JSON_BYTES) {
    throw Error('Supply valid Unicode JSON text of at most 4,096 UTF-8 bytes per input.');
  }
}

// JSON.parse provides syntax semantics. The bounded scan additionally detects
// duplicate decoded keys, unsupported precision and unsafe property names
// before that parsed value is used. No attacker-supplied pattern is compiled.
function parseBounded(input:unknown):unknown{
  requireFlatJsonText(input);
  const text: string=input;
  let parsed:unknown;
  try{parsed=JSON.parse(text);}catch{throw badJson();}
  let i=0,nodes=0;
  const ws=()=>{while(i<text.length&&/[ \t\r\n]/.test(text[i]))i++;};
  function literalString():string{
    const start=i++;
    while(i<text.length){
      if(text[i++]==='\\'){i++;continue;}
      if(text[i-1]==='"'){
        let value:string;
        try{value=JSON.parse(text.slice(start,i)) as string;}catch{throw badJson();}
        if(/[\ud800-\udfff]/u.test(value))throw badJson();
        return value;
      }
    }
    throw badJson();
  }
  function scan(depth:number){
    if(depth>MAX_DEPTH||++nodes>MAX_NODES)throw badJson();
    ws();
    if(text[i]==='"'){literalString();return;}
    if(text[i]==='{'){
      i++;ws();if(text[i]==='}'){i++;return;}
      const keys=new Set<string>();
      for(;;){
        ws();const key=literalString();
        if(keys.has(key)||unsafe.has(key)||++nodes>MAX_NODES)throw badJson();
        keys.add(key);ws();i++;scan(depth+1);ws();
        if(text[i++]==='}')return;
      }
    }
    if(text[i]==='['){
      i++;ws();if(text[i]===']'){i++;return;}
      for(;;){scan(depth+1);ws();if(text[i++]===']')return;}
    }
    const start=i;
    while(i<text.length&&!/[ \t\r\n,}\]]/.test(text[i]))i++;
    const token=text.slice(start,i);
    if(token==='true'||token==='false'||token==='null')return;
    if(!/^-?(?:0|[1-9][0-9]*)$/.test(token)||!Number.isSafeInteger(Number(token)))throw badJson();
  }
  scan(0);ws();if(i!==text.length)throw badJson();
  return parsed;
}

function object(value:unknown):Obj|undefined{
  return value!==null&&typeof value==='object'&&!Array.isArray(value)?value as Obj:undefined;
}
function strict(value:unknown,allowed:readonly string[]):Obj{
  const obj=object(value);
  if(!obj||Object.keys(obj).some(key=>!allowed.includes(key)))throw invalidSchema();
  return obj;
}
function typeMatches(type:ScalarType,value:unknown):value is Scalar{
  if(type==='null')return value===null;
  if(type==='integer')return typeof value==='number'&&Number.isSafeInteger(value);
  return typeof value===type;
}
function finiteInteger(value:unknown):number|undefined{
  if(value===undefined)return;
  if(typeof value!=='number'||!Number.isSafeInteger(value))throw invalidSchema();
  return value;
}
function lengthBound(value:unknown):number|undefined{
  const n=finiteInteger(value);
  if(n!==undefined&&(n<0||n>MAX_FLAT_JSON_BYTES))throw invalidSchema();
  return n;
}
export function prepareFlatSchema(schemaText:unknown):Contract{
  const schema=strict(parseBounded(schemaText),['$schema','type','properties','required','additionalProperties']);
  if(schema.type!=='object'||schema.additionalProperties!==false||
      (schema.$schema!==undefined&&schema.$schema!=='https://json-schema.org/draft/2020-12/schema'))throw invalidSchema();
  const properties=object(schema.properties);
  if(!properties||Object.keys(properties).length>MAX_PROPERTIES)throw invalidSchema();
  const fields=new Map<string,Field>();
  for(const [key,raw] of Object.entries(properties)){
    if(!labelPattern.test(key)||unsafe.has(key))throw invalidSchema();
    const prop=strict(raw,['type','enum','minLength','maxLength','minimum','maximum']);
    const type=prop.type;
    if(type!=='string'&&type!=='integer'&&type!=='boolean'&&type!=='null')throw invalidSchema();
    const minLength=lengthBound(prop.minLength),maxLength=lengthBound(prop.maxLength),minimum=finiteInteger(prop.minimum),maximum=finiteInteger(prop.maximum);
    if((type!=='string'&&(minLength!==undefined||maxLength!==undefined))||
      (type!=='integer'&&(minimum!==undefined||maximum!==undefined))||
      (minLength!==undefined&&maxLength!==undefined&&minLength>maxLength)||
      (minimum!==undefined&&maximum!==undefined&&minimum>maximum))throw invalidSchema();
    let choices:Scalar[]|undefined;
    if(prop.enum!==undefined){
      if(!Array.isArray(prop.enum)||!prop.enum.length||prop.enum.length>16||
        new Set(prop.enum).size!==prop.enum.length||!prop.enum.every(x=>typeMatches(type,x)))throw invalidSchema();
      choices=[...prop.enum] as Scalar[];
    }
    fields.set(key,{type,enum:choices,minLength,maxLength,minimum,maximum});
  }
  const rawRequired=schema.required===undefined?[]:schema.required;
  if(!Array.isArray(rawRequired)||new Set(rawRequired).size!==rawRequired.length||
      rawRequired.some(x=>typeof x!=='string'||!fields.has(x)))throw invalidSchema();
  return {fields,required:new Set(rawRequired as string[])};
}

/** False means a supported schema was evaluated and the document failed it.
 * Invalid JSON or out-of-subset schema/data throws; never call that a pass. */
export function validateFlatJsonSchema(schemaText:unknown,dataText:unknown):FlatValidation{
  const contract=prepareFlatSchema(schemaText);
  const data=object(parseBounded(dataText));
  if(!data)return {valid:false,issues:[{code:'root-type'}]};
  const issues:Issue[]=[];
  // Do not echo arbitrary extra keys or data values in diagnostic output.
  if(Object.keys(data).some(key=>!contract.fields.has(key)))issues.push({code:'unexpected-property'});
  for(const [field,rules] of contract.fields){
    if(!Object.hasOwn(data,field)){
      if(contract.required.has(field))issues.push({field,code:'missing-required'});
      continue;
    }
    const value=data[field];
    if(!typeMatches(rules.type,value)){issues.push({field,code:'wrong-type'});continue;}
    if(rules.enum&&!rules.enum.includes(value))issues.push({field,code:'enum'});
    if(typeof value==='string'){
      const length=Array.from(value).length;
      if(rules.minLength!==undefined&&length<rules.minLength)issues.push({field,code:'min-length'});
      if(rules.maxLength!==undefined&&length>rules.maxLength)issues.push({field,code:'max-length'});
    }else if(typeof value==='number'){
      if(rules.minimum!==undefined&&value<rules.minimum)issues.push({field,code:'minimum'});
      if(rules.maximum!==undefined&&value>rules.maximum)issues.push({field,code:'maximum'});
    }
  }
  return {valid:issues.length===0,issues};
}
