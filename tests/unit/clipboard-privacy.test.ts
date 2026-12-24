import { describe, expect, it } from 'vitest';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';

const src=fileURLToPath(new URL('../../src/',import.meta.url));
function sources(folder:string):string[] {
  return readdirSync(folder,{withFileTypes:true}).flatMap(entry=>{
    const path=join(folder,entry.name);
    return entry.isDirectory()?sources(path):/\.[jt]sx?$/.test(entry.name)?[path]:[];
  });
}
describe('clipboard privacy source boundary',()=>{
  it('has no app-side clipboard read API, cached monitor, or unsolicited clipboard event',()=>{
    expect(existsSync(join(src,'agent-core/os/ClipboardMonitor.ts'))).toBe(false);
    for(const path of sources(src)){
      const content=readFileSync(path,'utf8');
      expect(content,path).not.toMatch(/\bClipboardMonitor\b|clipboard-captured|\bclipboard\s*\.\s*read(?:Text)?\s*\(|\bread_clipboard_text\b/);
    }
  });
  it('preserves literal composer input and explicit copy of the selected session',()=>{
    const canvas=readFileSync(join(src,'components/layout/WorkspaceCanvas.tsx'),'utf8');
    const palette=readFileSync(join(src,'components/layout/CommandPalette.tsx'),'utf8');
    expect(canvas).not.toContain('@paste');
    expect(canvas).not.toContain('clipboardToast');
    expect(palette).not.toContain('Clipboard History');
    expect(palette).toContain('Copy current session');
    expect(palette).toContain('navigator.clipboard.writeText(text)');
  });
});
