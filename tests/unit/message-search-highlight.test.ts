import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { MessageSearchHighlight } from '../../src/components/MessageFeed/MessageSearchHighlight';

function html(text: string, query: string) {
  return renderToStaticMarkup(createElement(MessageSearchHighlight, { text, query }));
}

function marks(markup: string) {
  return [...markup.matchAll(/<mark[^>]*>(.*?)<\/mark>/gs)].map(match => match[1]);
}

describe('message search highlights', () => {
  it('renders literal conversation tags as text, not HTML elements', () => {
    const markup = html('A <em>Literal</em> & ordinary words', 'literal');
    expect(markup).toContain('&lt;em&gt;');
    expect(markup).toContain('&lt;/em&gt; &amp; ordinary words');
    expect(markup).not.toContain('<em>');
    expect(marks(markup)).toEqual(['Literal']);
  });

  it('also escapes a matched literal tag inside the generated mark', () => {
    const markup = html('Start <em> end', '<em>');
    expect(markup).not.toContain('<em>');
    expect(marks(markup)).toEqual(['&lt;em&gt;']);
  });

  it('matches each occurrence case-insensitively and preserves its case', () => {
    expect(marks(html('Case, CASE and case; untouched', 'case'))).toEqual(['Case', 'CASE', 'case']);
  });

  it('treats regexp metacharacters, brackets and backslashes literally', () => {
    const phrase = 'a.b*(c)[d]\\e?+';
    const markup = html(`aXb test ${phrase} again ${phrase}`, phrase);
    expect(marks(markup)).toEqual([phrase, phrase]);
    expect(markup).toContain('aXb test ');
    expect(marks(html('a.b and aXb', 'a.b'))).toEqual(['a.b']);
    expect(marks(html('literal [ without closing', '['))).toEqual(['[']);
  });

  it('keeps empty and unmatched queries as plain escaped text', () => {
    expect(html('No <em>markup</em>', '')).toBe('No &lt;em&gt;markup&lt;/em&gt;');
    expect(html('No <em>markup</em>', 'missing')).toBe('No &lt;em&gt;markup&lt;/em&gt;');
  });
});
