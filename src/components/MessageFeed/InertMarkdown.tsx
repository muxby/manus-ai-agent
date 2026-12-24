import React from 'react';
import ReactMarkdown, { type Components } from 'react-markdown';
import remarkGfm from 'remark-gfm';
import rehypeHighlight from 'rehype-highlight';
import { displayedMarkdownUrl, inertMarkdownUrlTransform } from '../../lib/markdownOutputPolicy';

// Keep ordinary Markdown, code, GFM tables and task-list text. No active
// elements, embedded media, raw HTML plugin or ambient resource references.
const allowedElements=['p','br','hr','blockquote','h1','h2','h3','h4','h5','h6',
  'ul','ol','li','strong','em','del','pre','code','table','thead','tbody','tr','th','td',
  'span','div','section','sup','a','img','input'];

const linkStyle='text-accent-purple underline decoration-accent-purple/30 break-words select-text';
const urlStyle='text-text-tertiary text-xs break-all select-text';
const InertLink:NonNullable<Components['a']>=({href,children})=>{
  const url=displayedMarkdownUrl(href);
  return <span className="break-words select-text" data-markdown-link="inert" title="Model link shown as text; no destination is opened.">
    <span className={linkStyle}>{children}</span>
    {url?(typeof children==='string'&&children===url?null:<span className={urlStyle}> ({url})</span>):
      <span className={urlStyle}> (link blocked)</span>}
  </span>;
};
const InertImage:NonNullable<Components['img']>=({alt,src})=>{
  const url=displayedMarkdownUrl(src);
  return <span data-markdown-image="inert" className="inline-block rounded border border-border-subtle bg-bg-secondary/50 px-2 py-1 text-xs text-text-tertiary select-text break-words">
    [Image not loaded{alt?`: ${alt}`:''}]{url&&<span className="break-all"> ({url})</span>}
  </span>;
};
const InertCheckbox:NonNullable<Components['input']>=({checked})=><span aria-label={checked?'Completed task':'Incomplete task'}>{checked?'☑':'☐'} </span>;

/** Shared final/streaming renderer. Callers may style ordinary elements;
 * they cannot install raw HTML, replace URL policy, or restore active links. */
export function InertMarkdown({children,components,highlight=false}:{
  children:string;components?:Omit<Components,'a'|'img'|'input'>;highlight?:boolean;
}){
  return <ReactMarkdown remarkPlugins={[remarkGfm]} rehypePlugins={highlight?[rehypeHighlight]:[]}
    allowedElements={allowedElements}
    urlTransform={inertMarkdownUrlTransform}
    // ReactMarkdown escapes raw HTML as text without rehype-raw. Preserve
    // apparent markup for reading/copying rather than silently executing it.
    skipHtml={false}
    components={{...components,a:InertLink,img:InertImage,input:InertCheckbox}}>
    {children}
  </ReactMarkdown>;
}
