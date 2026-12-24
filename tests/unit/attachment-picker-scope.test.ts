import { describe, expect, it } from 'vitest';
import { acceptsAttachmentPickerResult, attachmentPickerKey } from '../../src/lib/attachmentPickerScope';

describe('exact composer attachment picker ownership',()=>{
  it('uses a distinct input identity for a draft versus every exact selected session',()=>{
    expect(attachmentPickerKey(null)).not.toBe(attachmentPickerKey('draft'));
    expect(attachmentPickerKey('A')).not.toBe(attachmentPickerKey('B'));
    expect(attachmentPickerKey('A')).not.toBe(attachmentPickerKey('a'));
    expect(attachmentPickerKey('attachment:draft')).not.toBe(attachmentPickerKey(null));
    expect(attachmentPickerKey('A')).toBe(attachmentPickerKey('A'));
  });
  it('accepts only the connected input that is still mounted for the exact live owner',()=>{
    const first={isConnected:true}, other={isConnected:true},detached={isConnected:false};
    expect(acceptsAttachmentPickerResult(first,first,'A','A')).toBe(true);
    expect(acceptsAttachmentPickerResult(first,first,null,null)).toBe(true);
    expect(acceptsAttachmentPickerResult(first,first,'A','B')).toBe(false);
    expect(acceptsAttachmentPickerResult(first,first,null,'B')).toBe(false);
    expect(acceptsAttachmentPickerResult(first,first,'A',null)).toBe(false);
    expect(acceptsAttachmentPickerResult(first,other,'A','A')).toBe(false);
    expect(acceptsAttachmentPickerResult(first,null,'A','A')).toBe(false);
    expect(acceptsAttachmentPickerResult(detached,detached,'A','A')).toBe(false);
    expect(acceptsAttachmentPickerResult(detached,other,'A','B')).toBe(false);
    // Returning to A doesn't revive the replaced input from its earlier visit.
    expect(acceptsAttachmentPickerResult(first,other,'A','A')).toBe(false);
  });
});
