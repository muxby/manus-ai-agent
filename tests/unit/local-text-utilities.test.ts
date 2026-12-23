import { afterEach, expect, it, vi } from 'vitest';
import { extractMarkupText, parseWebUrl, truncateText, validateJsonText } from '../../src/lib/localTextUtilities';
import { ToolRegistry } from '../../src/tools/registry';
import { permissionManager, type PermissionRequest, type PermissionResponse } from '../../src/agent-core/security/permissions';
import { auditService } from '../../src/agent-core/security/audit';

afterEach(() => vi.restoreAllMocks());

it.each([
  ['null', 'null', 0, 0],
  ['true', 'boolean', 0, 0],
  ['123', 'number', 0, 0],
  ['"hello"', 'string', 0, 0],
  ['{}', 'object', 0, 1],
  ['[]', 'array', 0, 1],
  ['[{},{}]', 'array', 0, 2],
  ['{"a":{"a":1},"b":[{"c":2},[false, null]]}', 'object', 4, 3],
  ['{"a":1,"a":2}', 'object', 1, 1],
  ['{"__proto__":{"constructor":{}}}', 'object', 2, 3],
] as const)('reports actual JSON structure for %s', (text,type,keys,depth) => {
  expect(validateJsonText(text)).toEqual({valid:true,type,keys,depth});
});

it('rejects invalid JSON without echoing source data; handles deeply nested valid values iteratively', () => {
  for (const x of ['', '{', 'undefined','NaN', '01', '{"example":secret-value}', '[1,]','{"x":1,}']) {
    expect(validateJsonText(x)).toEqual({valid:false,error:'Invalid JSON syntax.'});
  }
  expect(validateJsonText('['.repeat(4094)+'null'+']'.repeat(4094))).toEqual({valid:true,type:'array',keys:0,depth:4094});
  expect(()=>validateJsonText(' '.repeat(8193))).toThrow();
});

it('respects all target and suffix limits without splitting surrogate pairs', () => {
  for (const text of ['', 'abcd', '🪐x𝟙🙂', 'e\u0301']) {
    for (const suffix of ['','...','✨','too long🪐']) for (let cap=0;cap<12;cap++) {
      const actual=truncateText(text,cap,suffix), n=Array.from(text).length;
      expect(Array.from(actual).length).toBe(Math.min(n,cap));
      if (n<=cap) expect(actual).toBe(text);
      else expect(actual.endsWith(Array.from(suffix).slice(0,cap).join(''))).toBe(true);
      expect(/[\ud800-\udfff]/u.test(actual)).toBe(false);
    }
  }
  expect(truncateText('hello',0)).toBe('');
  expect(truncateText('hello',1)).toBe('.');
  expect(truncateText('hello',4)).toBe('h...');
  expect(truncateText('🪐🪐🪐',2,'✨')).toBe('🪐✨');
  expect(truncateText('🪐'.repeat(8192),8191,'')).toBe('🪐'.repeat(8191));
  for(const bad of [-1,1.5,NaN,Infinity,Number.MAX_SAFE_INTEGER+1]) expect(()=>truncateText('a',bad)).toThrow();
});

it('returns normalized URL components and preserves repeated and ordered query parameters',()=>{
  expect(parseWebUrl('HTTPS://EXAMPLE.test:8443/a/../b?x=1&x=2&space=a+b&empty&encoded=%F0%9F%AA%90#item')).toEqual({
    protocol:'https:',host:'example.test:8443',hostname:'example.test',port:'8443',
    pathname:'/b',search:'?x=1&x=2&space=a+b&empty&encoded=%F0%9F%AA%90',hash:'#item',
    queryParameters:[['x','1'],['x','2'],['space','a b'],['empty',''],['encoded','🪐']],
  });
  expect(parseWebUrl('http://example.test:80/')).toMatchObject({port:'',queryParameters:[]});
  expect(parseWebUrl('http://[::1]:8080/test')).toMatchObject({hostname:'[::1]',port:'8080'});
  for (const bad of ['', 'relative/path', '//example.test', 'https:///example.test', 'https://',
    'file:///etc/passwd','data:text/plain,test','ftp://example.test','http://example.test:65536/',
    'https://user:password@example.test','https://@example.test','https://example.test/space here',
    'https://exa\tmple.test','https://\\example.test','https://bad host.test',
    'https://example.test/'+ 'x'.repeat(8192)]) expect(()=>parseWebUrl(bad)).toThrow();
});

it('extracts a balanced fragment with common entities, inline text and local block removal',()=>{
  const fragment='<section><HEADER>hidden top</HEADER><nav><a href="https://fixture.invalid">hidden nav</a></nav>'+
    '<p title="a > b">Fish &amp; <b>Chips</b><br/>Before&nbsp;<em>it</em>self &lt;&gt; &#x1FA90; &#65; &quot; &apos;</p>'+
    '<!-- hide --> <script type="text/javascript">window.fetch("https://fixture.invalid"); const f = 1 < 2;</SCRIPT >'+
    '<style> p {background: url(https://fixture.invalid)}</style><footer><div>hidden end</div></footer>'+
    '<p><img src=https://fixture.invalid/image alt="not rendered">Visible &copy;</p></section>';
  expect(extractMarkupText(fragment)).toBe('Fish & Chips Before itself <> 🪐 A " \' Visible &copy;');
  expect(extractMarkupText('<nav><nav>secret</nav></nav><p>ok</p>')).toBe('ok');
  expect(extractMarkupText('<ul><li>one</li><li><strong>two</strong></li></ul>')).toBe('one two');
  expect(extractMarkupText('<table><tbody><tr><td>a</td><td>b</td></tr></tbody></table>')).toBe('a b');
  expect(extractMarkupText('<p>&#0; &#xD800; &#1114112;</p>')).toBe('� � �');
  expect(extractMarkupText('<span>hi</span>'+' '.repeat(8177))).toBe('hi');
});
it('handles bounded deep markup, but rejects unsupported or malformed source rather than guessing',()=>{
  const deep='<b>'.repeat(1000)+'hello'+'</b>'.repeat(1000);
  expect(extractMarkupText(deep)).toBe('hello');
  for(const bad of ['<p>open','<p>x</div>','<img></img>','<p/>','<unknown>x</unknown>',
    '<!DOCTYPE html><html></html>', '<svg></svg>','<script>no close','<style>no close',
    '<p title="unterminated>', '<p x=>a</p>', '<!--', '<iframe src="https://fixture.invalid"></iframe>',
    '<p>unescaped 2 < 3</p>','x'.repeat(8193)]) expect(()=>extractMarkupText(bad)).toThrow();
});

it('runs each correction after one-time exact preview through the real default registry, without any fetch or DOM',async()=>{
  vi.spyOn(auditService,'writeLog').mockResolvedValue(undefined);
  const transport=vi.spyOn(globalThis,'fetch').mockImplementation(()=>{throw Error('Unexpected external I/O');});
  const registry=new ToolRegistry(), requests:PermissionRequest[]=[];
  const choice=(r:PermissionRequest,reply:(p:PermissionResponse)=>void)=>{requests.push(r);reply({granted:true,scope:'once'});};
  const context={sessionId:'text-tools-fixture',workingDirectory:'',onProgress:()=>{},signal:new AbortController().signal};
  permissionManager.on('request',choice);
  try {
    for(const c of [
      {tool:'validateJson',args:{input:'{"a":{"b":2}}'},output:{valid:true,type:'object',keys:2,depth:2},success:true},
      {tool:'validateJson',args:{input:'null'},output:{valid:true,type:'null',keys:0,depth:0},success:true},
      {tool:'validateJson',args:{input:'{"a":}'},output:{valid:false,error:'Invalid JSON syntax.'},success:true},
      {tool:'textTruncate',args:{text:'hello',maxLength:0},output:'',success:true},
      {tool:'htmlToText',args:{html:'<nav>hidden</nav><p>One &amp; two</p>'},output:'One & two',success:true},
      {tool:'urlParse',args:{url:'not a url'},output:null,success:false},
      {tool:'htmlToText',args:{html:'<iframe src="https://fixture.invalid"></iframe>'},output:null,success:false},
    ]) {
      const actual=await registry.execute('Utility.'+c.tool,c.args,context);
      expect(actual).toMatchObject({success:c.success,output:c.output});
      expect(JSON.parse(requests.at(-1)!.preview!.content)).toEqual(c.args);
      expect(requests.at(-1)!.onceOnly).toBe(true);
    }
    expect(transport).not.toHaveBeenCalled();
  } finally { permissionManager.off('request',choice); }
});
