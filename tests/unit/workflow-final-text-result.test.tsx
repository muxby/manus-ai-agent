import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { WorkflowFinalTextResult } from '../../src/components/workflows/WorkflowFinalTextResult';
import { filePermissionPreview } from '../../src/components/layout/filePermissionPreview';

const label = 'Final text';
const render = (content: string) => renderToStaticMarkup(<WorkflowFinalTextResult content={content} label={label} />);
const field = (html: string) => html.match(/<textarea[^>]*>([\s\S]*?)<\/textarea>/)?.[1];

describe('inert exact workflow final text presentation', () => {
  it('distinguishes the empty output from the literal former placeholder', () => {
    const empty = render('');
    const literal = render('(empty text)');
    expect(empty).toContain('Empty text (0 characters).');
    expect(field(empty)).toBe('');
    expect(field(literal)).toBe('(empty text)');
    expect(literal).not.toContain('Empty text (0 characters).');
  });
  it('renders exact whitespace, escaped text, Unicode and an explicitly focusable read-only value', () => {
    const content = '  🙂 <b>\t\n trailing  ';
    const html = render(content);
    expect(field(html)).toBe('  🙂 &lt;b&gt;\t\n trailing  ');
    expect(html).toContain('aria-label="Final text"');
    expect(html).toContain('aria-describedby=');
    expect(html).toContain('readOnly=""');
    expect(html).toContain('tabindex="0"');
    expect(html).not.toContain('<b>');
    expect(field(render(' \t '))).toBe(' \t ');
  });
  it('uses the existing reversible notation for CR/CRLF and separate IDs for branch descriptions', () => {
    const text = 'a\r\nb\rc';
    const html = render(text);
    expect(html).toContain('Read-only JSON string notation preserves exact CR/LF positions.');
    expect(field(html)).toBe('&quot;a\\r\\nb\\rc&quot;');
    expect(JSON.parse(filePermissionPreview(text).value)).toBe(text);
    const branches = renderToStaticMarkup(<>
      <WorkflowFinalTextResult label="Final branch text for step 2" content="first" />
      <WorkflowFinalTextResult label="Final branch text for step 3" content="rest" />
    </>);
    expect(branches).toContain('aria-label="Final branch text for step 2"');
    expect(branches).toContain('aria-label="Final branch text for step 3"');
    const descriptions = [...branches.matchAll(/aria-describedby="([^"]+)"/g)].map(m => m[1]);
    expect(descriptions).toHaveLength(2);
    expect(new Set(descriptions).size).toBe(2);
    for (const id of descriptions) expect(branches).toContain(`id="${id}"`);
  });
});
