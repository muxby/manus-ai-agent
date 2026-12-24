import React from 'react';
import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { displayedMarkdownUrl, inertMarkdownUrlTransform, MAX_MARKDOWN_URL_CHARS } from '../../src/lib/markdownOutputPolicy';
import { InertMarkdown } from '../../src/components/MessageFeed/InertMarkdown';
import { MessageItem } from '../../src/components/MessageFeed/MessageItem';
import { StreamingText } from '../../src/components/MessageFeed/StreamingText';
import { copyOutputText } from '../../src/components/MessageFeed/CopyMessageText';

const output=[
  '[ordinary destination](https://example.invalid/path?item=1&next=2)',
  '[mail](mailto:fixture@example.invalid) [relative](../safe) [scheme](custom:fixture) [script](javascript:fixture)',
  '![remote example](https://example.invalid/never-fetch.png)',
  '<script>fixture_marker</script><img src="https://example.invalid/raw.png" onerror="fixture_marker">',
  '- [x] done\n- [ ] waiting',
  '| Field | Value |\n| --- | --- |\n| fixture | visible |',
  '~~~js\nconst EXACT_SYNTHETIC_CODE = 42;\n~~~',
  'Inline `literal <tag>`',
].join('\n\n');
const plainText=(markup:string)=>markup.replace(/<[^>]*>/g,'').replaceAll('&lt;','<').replaceAll('&gt;','>').replaceAll('&amp;','&').replaceAll('&quot;','"').replaceAll('&#x27;',"'");
const noActiveMarkup=(markup:string)=>{
  expect(markup).not.toMatch(/<(?:a|img|iframe|script|object|embed|video|audio|source|link|input|form)\b/i);
  expect(markup).not.toMatch(/\s(?:href|src|srcset|action)=["']/i);
  expect(markup).not.toContain('rel="preload"');
};

describe('inert model Markdown and exact output copying',()=>{
  it('allows only bounded unambiguous absolute HTTP(S) as display text, never relative or special schemes',()=>{
    for(const url of ['https://example.invalid/path?item=1&next=2','http://127.0.0.1:11434/path','HTTPS://example.invalid/Upper','https://example.invalid/a%20b#section','https://[::1]:11434/path']){
      expect(displayedMarkdownUrl(url)).toBe(url);
      expect(inertMarkdownUrlTransform(url,'href')).toBe(url);
      expect(inertMarkdownUrlTransform(url,'src')).toBe(url);
      expect(inertMarkdownUrlTransform(url,'srcset')).toBe('');
    }
    for(const url of [undefined,'','//example.invalid','../file','#anchor','file:///fixture','javascript:fixture','data:text/plain,fixture',
      'mailto:fixture@example.invalid','custom:fixture','http:example.invalid','https:///example.invalid','https://','https://user:password@example.invalid',
      'https://@example.invalid','https://example.invalid\\fixture',' https://example.invalid','https://example.invalid/a\n','https://example.invalid/a\u202E',
      'https://example.invalid/a\u2060','https://example.invalid/a%0d','https://example.invalid/a%5C','https://'+('a'.repeat(MAX_MARKDOWN_URL_CHARS))]){
      expect(displayedMarkdownUrl(url)).toBeUndefined();
      if(typeof url==='string')expect(inertMarkdownUrlTransform(url,'href')).toBe('');
    }
  });

  it('renders both final and streamed content as real readable React text, with no navigable/resource tags',()=>{
    const final=renderToStaticMarkup(<MessageItem message={{role:'assistant',content:output,timestamp:1}}/>);
    const stream=renderToStaticMarkup(<StreamingText content={output}/>);
    for(const markup of [final,stream]){
      noActiveMarkup(markup);
      expect(markup).toContain('data-markdown-link="inert"');
      expect(markup).toContain('data-markdown-image="inert"');
      expect(markup).toContain('Image not loaded');
      expect(markup).toContain('link blocked');
      expect(plainText(markup)).toContain('https://example.invalid/path?item=1&next=2');
      expect(plainText(markup)).toContain('https://example.invalid/never-fetch.png');
      expect(plainText(markup)).toContain('<script>fixture_marker</script>');
      expect(plainText(markup)).toContain('const EXACT_SYNTHETIC_CODE = 42;');
      expect(plainText(markup)).toContain('literal <tag>');
      expect(markup).toContain('<table');
      expect(markup).toContain('aria-label="Completed task"');
      expect(markup).not.toContain('[object Object]');
    }
    expect(final).toContain('aria-label="Copy response text"');
  });

  it('does not permit a caller to accidentally replace active-link or image safety rendering',()=>{
    const markup=renderToStaticMarkup(<InertMarkdown components={{
      a:()=> <a href="https://example.invalid/unsafe">bad</a>,
      img:()=> <img src="https://example.invalid/unsafe" alt="bad"/>,
    } as any}>{'[fixture](https://example.invalid/link) ![fixture](https://example.invalid/image)'}</InertMarkdown>);
    noActiveMarkup(markup);
    expect(plainText(markup)).toContain('https://example.invalid/link');
    expect(plainText(markup)).toContain('https://example.invalid/image');
    expect(markup).not.toContain('https://example.invalid/unsafe');
  });

  it('copies the exact user-requested response, including literal blocked markup; clipboard failure is not success',async()=>{
    const written:string[]=[];
    expect(await copyOutputText(output,{writeText:async text=>{written.push(text);}})).toBe(true);
    expect(written).toEqual([output]);
    expect(await copyOutputText(output,undefined)).toBe(false);
    expect(await copyOutputText(output,{writeText:async()=>{throw Error('fixture permission denial');}})).toBe(false);
  });
});
