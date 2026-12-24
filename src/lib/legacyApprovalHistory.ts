type RecordObject = Record<string, unknown>;

function object(value: unknown): RecordObject | undefined {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as RecordObject : undefined;
}

const kinds = new Map([
  ['CONFIRM_DESTRUCTIVE', 'Destructive action'],
  ['CONFIRM_EXPENSIVE', 'Expensive action'],
  ['CONFIRM_IRREVERSIBLE', 'Irreversible action'],
]);
const statuses = new Map([
  ['pending', 'Unresolved record (not active)'],
  ['approved', 'Recorded approved (unverified)'],
  ['denied', 'Recorded denied (unverified)'],
  ['expired', 'Recorded expired (unverified)'],
]);

export function isResolvedLegacyRecord(value:unknown): boolean {
  const status=object(value)?.status;
  return status === 'approved' || status === 'denied' || status === 'expired';
}

// Existing persisted records are not live requests and their optimistic
// statuses cannot attest to a genuine approval. Never expose raw IDs, prose,
// contexts, session names or unknown labels from those old records here.
export function legacyApprovalPresentation(value:unknown) {
  const row=object(value);
  if (!row) return undefined;
  const kind = typeof row.breakpointType === 'string' ? kinds.get(row.breakpointType) : undefined;
  const status = typeof row.status === 'string' ? statuses.get(row.status) : undefined;
  const date = typeof row.createdAt === 'number' ? new Date(row.createdAt) : undefined;
  return {
    kind:kind || 'Legacy breakpoint',
    status:status || 'Unknown status (unverified)',
    timestamp:date && Number.isFinite(date.getTime()) ? date.toISOString() : null,
  };
}

export function legacyApprovalRows(values:unknown) {
  if (!Array.isArray(values)) return [];
  return values.slice(0,8).flatMap(value=>{
    const presentation=legacyApprovalPresentation(value);
    return presentation ? [presentation] : [];
  });
}

// New legacy events are metadata-only. Never persist an event's freeform
// description or context through this history store. Existing records are
// left untouched, including at the collection limit.
export function newLegacyApprovalRecord(input: {id:string;sessionId?:string;breakpointType?:string},createdAt:number) {
  return {
    id:input.id,
    ...(input.sessionId ? {sessionId:input.sessionId}:{}),
    actionDescription:'Legacy breakpoint event',
    ...(input.breakpointType && kinds.has(input.breakpointType) ? {breakpointType:input.breakpointType}:{}),
    status:'pending' as const,
    createdAt,
  };
}

export function mayAppendLegacyRecord(values: unknown, id:string): boolean {
  return Array.isArray(values) && values.length < 100 &&
    !values.some(value => object(value)?.id === id);
}
