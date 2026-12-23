import { afterEach, expect, it, vi } from 'vitest';
import { convertColor, convertIntegerBase, decodeBase64Text, encodeBase64Text } from '../../src/lib/localConversions';
import { ToolRegistry } from '../../src/tools/registry';
import { permissionManager, type PermissionRequest, type PermissionResponse } from '../../src/agent-core/security/permissions';
import { auditService } from '../../src/agent-core/security/audit';

afterEach(() => vi.restoreAllMocks());

it('converts every signed 8-bit value for all 16 base pairs, including canonical prefixes', () => {
  const pref: Record<number,string> = {2:'0b',8:'0o',10:'',16:'0x'};
  for (let n=-128;n<=127;n++) for (const from of [2,8,10,16]) for (const to of [2,8,10,16]) {
    const sign=n<0?'-':'', mag=Math.abs(n);
    const input=sign+pref[from]+mag.toString(from), expected=sign+pref[to]+mag.toString(to);
    expect(convertIntegerBase(input,from,to)).toBe(expected);
    expect(convertIntegerBase(input,undefined,to)).toBe(expected);
  }
});
it('preserves integer precision, signs, explicit radices and the size boundary', () => {
  expect(convertIntegerBase('9007199254740993')).toBe('0x20000000000001');
  expect(convertIntegerBase('  -0X00FF  ', undefined,10)).toBe('-255');
  expect(convertIntegerBase('0BEE',16,10)).toBe('3054');
  expect(convertIntegerBase('-0',10,2)).toBe('0b0');
  expect(convertIntegerBase('+007',undefined,8)).toBe('0o7');
  const huge='f'.repeat(8192);
  expect(convertIntegerBase(huge,16,2)).toBe('0b'+'1'.repeat(32768));
  for (const value of ['', ' ', '0x','0b2','0o8','-', '+-2','12g','1.5','1e3','1_0','10 00','1'.repeat(8193)])
    expect(()=>convertIntegerBase(value)).toThrow();
  for (const base of [0, 3, 17, Infinity, 2.5]) {
    expect(()=>convertIntegerBase('1',base,10)).toThrow();
    expect(()=>convertIntegerBase('1',10,base)).toThrow();
  }
});

it('UTF-8 Base64 matches independent Node encoder for all 128 ASCII code points, URL-safe symbols and Unicode boundaries', () => {
  const samples=[...Array.from({length:128},(_,i)=>String.fromCharCode(i)),
    '', 'é','✓','🪐','\uFEFFtest','a\u0000b','࿿','漢字','\uFFFD','a'.repeat(6144),'🪐'.repeat(1536)];
  for (const s of samples) {
    const bytes=Buffer.from(s,'utf8');
    const std=bytes.toString('base64'), url=bytes.toString('base64url');
    expect(encodeBase64Text(s)).toBe(std);
    expect(encodeBase64Text(s,true)).toBe(url);
    for (const encoded of [std, std.replace(/=+$/,''),url,url.padEnd(std.length,'=')]) expect(decodeBase64Text(encoded)).toBe(s);
  }
  for (const bad of ['\uD800','x\uDFFF','a'.repeat(6145),'🪐'.repeat(1537)]) expect(()=>encodeBase64Text(bad)).toThrow();
  for (const bad of ['Zg=', 'Zh==','Zg===','Z g==','Zg==\n','A','-+AA','🔥','/w==','wA==','A'.repeat(8193)])
    expect(()=>decodeBase64Text(bad)).toThrow();
});

it('round-trips all 4,096 colors of the 12-bit RGB grid in each supported output format', () => {
  for (let n=0;n<4096;n++) {
    const s='#'+n.toString(16).padStart(3,'0').split('').map(c=>c+c).join('');
    for (const f of ['hex','rgb','hsl','hsv']) expect(convertColor(convertColor(s,f),'hex')).toBe(s);
  }
});
it('matches independent known colors and rejects malformed/out-of-range input instead of returning black', () => {
  expect(convertColor('HSV(180, 100%, 50%)','hex')).toBe('#008080');
  expect(convertColor('hsl(30, 100%, 50%)','rgb')).toBe('rgb(255, 128, 0)');
  expect(convertColor('rgb(128, 0, 255)','hsv')).toBe('hsv(270.118, 100%, 100%)');
  expect(convertColor('#808080','hsl')).toBe('hsl(0, 0%, 50.196%)');
  expect(convertColor('hsv(360, 100%, 100%)','hsl')).toBe('hsl(0, 100%, 50%)');
  expect(convertColor('hsv(0, 100%, 0.000000000000001%)','hsl')).toBe('hsl(0, 100%, 0%)');
  for (const s of ['','#fff','#FFFFFF00','rgb(1, 2)','rgb(1,2,3) extra','rgb(256,0,0)','rgb(1.2,0,0)',
    'rgb(-1,2,3)','hsl(0,100,50%)','hsl(361,2%,5%)','hsv(0,101%,0%)','hsv(0,1%,101%)','hsl(0,NaN%,0%)',
    'rgba(1,2,3,1)','red','x'.repeat(129)]) expect(()=>convertColor(s,'hex')).toThrow();
  expect(()=>convertColor('#000000','cmyk')).toThrow();
});

it('uses approved exact parameters and the actual tool implementation from the default agent registry', async () => {
  vi.spyOn(auditService,'writeLog').mockResolvedValue(undefined);
  const registry=new ToolRegistry();
  const requests: PermissionRequest[]=[];
  const allow=(r: PermissionRequest, cb:(p:PermissionResponse)=>void)=>{requests.push(r); cb({scope:'once',granted:true});};
  const ctx={ sessionId:'conversion-fixture', workingDirectory:'', onProgress:()=>{}, signal:new AbortController().signal };
  permissionManager.on('request',allow);
  try {
    for (const [name,input,expected] of [
      ['numberBaseConvert',{input:'ff',fromBase:16,toBase:2},'0b11111111'],
      ['numberBaseConvert',{input:'0o10'},'0x8'],
      ['base64Encode',{content:'࿿',urlSafe:true},'4L-_'],
      ['base64Decode',{input:'4L-_'},'࿿'],
      ['colorConvert',{color:'hsv(240,100%,100%)',targetFormat:'hex'},'#0000ff'],
    ] as const) {
      const result=await registry.execute('Utility.'+name,input,ctx);
      expect(result).toMatchObject({success:true,output:expected});
      expect(JSON.parse(requests.at(-1)!.preview!.content)).toEqual(input);
      expect(requests.at(-1)!.onceOnly).toBe(true);
    }
    expect(await registry.execute('Utility.colorConvert',{color:'not a color',targetFormat:'hex'},ctx)).toMatchObject({success:false,output:null});
  } finally { permissionManager.off('request',allow); }
});
