// Crash errors and stacks can include arbitrary task text, paths, credentials
// or provider responses. A local record collects only a closed error category
// and an optional user-entered LOCAL note. The share package never exports
// that note, legacy freeform error/stack/extra fields, or aggregate session data.
export const MAX_LOCAL_CRASH_REPORTS = 25;
export const MAX_LOCAL_CRASH_NOTE = 1000;
export const LOCAL_CRASH_FORMAT = 'local-minimal-v2' as const;
const knownCategories = new Set(['Error','TypeError','RangeError','ReferenceError','SyntaxError','URIError','EvalError','AggregateError','DOMException']);

export function crashErrorCategory(value: unknown): string {
  try {
    if (value instanceof Error) {
      const name=value.name;
      return typeof name==='string'&&knownCategories.has(name)?name:'Unknown error';
    }
    if (typeof value === 'string') {
      // Legacy Error.toString() may prefix a raw message; inspect at most the
      // category prefix and never return the message.
      const prefix=value.slice(0,32).split(':',1)[0].trim();
      if (knownCategories.has(prefix)) return prefix;
    }
  } catch { /* an exotic thrown value is not a source of report content */ }
  return 'Unknown error';
}

export function makeLocalCrashRecord(id:string, category:unknown, note:unknown, createdAt:number) {
  if(typeof note!=='string'||note.length>MAX_LOCAL_CRASH_NOTE)throw Error('Local note must be 1,000 characters or fewer.');
  return {
    id, error:crashErrorCategory(category), captureFormat:LOCAL_CRASH_FORMAT,
    ...(note.trim()?{description:note.trim()}:{}),
    includeSessionData:false, submitted:false, createdAt,
  };
}

export function crashRecordView(record:unknown) {
  const row=record && typeof record==='object' && !Array.isArray(record)?record as Record<string,unknown>:{};
  const date=typeof row.createdAt==='number'?new Date(row.createdAt):undefined;
  const timestamp=date&&Number.isFinite(date.getTime())?date.toISOString():null;
  const format=row.captureFormat===LOCAL_CRASH_FORMAT?'local-minimal':'legacy';
  const markedShared=typeof row.sharedLocallyAt==='number'&&Number.isFinite(row.sharedLocallyAt)
    && Number.isFinite(new Date(row.sharedLocallyAt).getTime());
  return {
    errorCategory:crashErrorCategory(row.error), capturedAt:timestamp, format,
    status:markedShared?'Marked shared locally (not sent by Manus)':
      row.submitted===true?'Legacy share flag (unverified)':'Saved locally',
    markedShared,
    hasLocalNote:format==='local-minimal'&&typeof row.description==='string'&&!!row.description.trim(),
  };
}

export function crashSharePackage(record:unknown) {
  const view=crashRecordView(record);
  return {
    schema:'manus-crash-package/v2',
    capture:view.format,
    capturedAt:view.capturedAt,
    errorCategory:view.errorCategory,
    containsSessionData:false,
  };
}
export function crashShareText(record:unknown):string {
  return JSON.stringify(crashSharePackage(record),null,2)+'\n';
}
