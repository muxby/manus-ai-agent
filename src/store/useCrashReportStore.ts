import { create } from 'zustand';
import { createJSONStorage, persist } from 'zustand/middleware';
import { LOCAL_CRASH_FORMAT, MAX_LOCAL_CRASH_REPORTS, MAX_LOCAL_CRASH_NOTE, makeLocalCrashRecord } from '../lib/crashReports';

export interface CrashReport {
  id: string;
  error: string;
  stack?: string;            // historical data only, never included in a share package
  componentStack?: string;   // historical data only
  description?: string;     // optional user-entered local note, not shared
  includeSessionData: boolean;
  submitted: boolean;        // historical flag only, not evidence of an upload
  captureFormat?: typeof LOCAL_CRASH_FORMAT;
  sharedLocallyAt?: number;   // explicit user's local annotation only
  createdAt: number;
}

type ReportResult = {ok:true;id:string} | {ok:false;error:string};
interface CrashReportState {
  reports: CrashReport[];
  saveLocalReport: (category: unknown, note: string) => ReportResult;
  markSharedLocally: (id: string) => ReportResult;
  clearReports: () => {ok:true}|{ok:false;error:string};
}
const storageKey='manus-crash-reports';
const saveUnavailable='Could not verify the report was saved locally. Restart without saving or try again.';

function storageMatchesRows(rows:unknown):boolean {
  try {
    const raw=localStorage.getItem(storageKey);
    if(raw===null)return Array.isArray(rows)&&rows.length===0;
    const stored=JSON.parse(raw)?.state?.reports;
    return Array.isArray(stored)&&Array.isArray(rows)&&JSON.stringify(stored)===JSON.stringify(rows);
  }catch{return false;}
}

function storedMatches(id:string, predicate:(row:Record<string,unknown>)=>boolean):boolean {
  try {
    const rows:unknown=JSON.parse(localStorage.getItem(storageKey)||'{}')?.state?.reports;
    if(!Array.isArray(rows))return false;
    const matches=rows.filter(row=>row&&typeof row==='object'&&row.id===id);
    return matches.length===1&&predicate(matches[0]);
  } catch { return false; }
}

export const useCrashReportStore = create<CrashReportState>()(
  persist(
    (set,get) => ({
      reports: [],
      saveLocalReport: (category,note) => {
        const previous=get().reports;
        if(!Array.isArray(previous)||!storageMatchesRows(previous))return {ok:false,error:'Local report storage could not be read or changed elsewhere. No existing reports were overwritten.'};
        // Preserve historical reports instead of silently evicting them.
        if(previous.length>=MAX_LOCAL_CRASH_REPORTS)return {ok:false,error:'Local report list is full. Restart without saving, then review or clear reports in Health settings.'};
        if(typeof note!=='string'||note.length>MAX_LOCAL_CRASH_NOTE)return {ok:false,error:'Local note must be 1,000 characters or fewer.'};
        let report:CrashReport;
        try { report=makeLocalCrashRecord('crash_'+crypto.randomUUID(),category,note,Date.now()); }
        catch { return {ok:false,error:saveUnavailable}; }
        const id=report.id;
        try {
          set({reports:[report,...previous]});
          if(storedMatches(id,row=>JSON.stringify(row)===JSON.stringify(report)))return {ok:true,id};
        } catch { /* no raw storage/driver error in UI */ }
        try {set({reports:previous});}catch {/* don't claim persistence */ }
        return {ok:false,error:saveUnavailable};
      },
      markSharedLocally: id => {
        const previous=get().reports;
        if(!Array.isArray(previous)||!storageMatchesRows(previous))return {ok:false,error:'Local report storage is unavailable or changed elsewhere.'};
        const matches=previous.filter(row=>row?.id===id);
        if(matches.length!==1)return {ok:false,error:'The local report is no longer uniquely available.'};
        const row=matches[0];
        if(typeof row.sharedLocallyAt==='number'&&Number.isFinite(new Date(row.sharedLocallyAt).getTime()))
          return storedMatches(id,saved=>saved.sharedLocallyAt===row.sharedLocallyAt)?{ok:true,id}:{ok:false,error:'Could not verify the local share annotation.'};
        const markedAt=Date.now();
        try{
          // Called only by the user's explicit marker in the Health UI;
          // never set the historical submitted flag or imply an upload.
          set({reports:previous.map(item=>item===row?{...item,sharedLocallyAt:markedAt}:item)});
          if(storedMatches(id,saved=>saved.sharedLocallyAt===markedAt&&saved.submitted===row.submitted))return {ok:true,id};
        }catch{/* report a generic local failure */}
        try{set({reports:previous});}catch{/* do not claim the marker persisted */}
        return {ok:false,error:'Could not save the local share annotation.'};
      },
      clearReports: () => {
        const previous=get().reports;
        if(!storageMatchesRows(previous))return {ok:false,error:'Could not verify the current local records. Reopen Health before clearing.'};
        try{
          set({reports:[]});
          if(storageMatchesRows([]))return {ok:true};
        }catch{/* generic local failure only */}
        try{set({reports:previous});}catch{/* do not claim removal */}
        return {ok:false,error:'Could not verify local report removal.'};
      },
    }),
    {
      name: storageKey,
      storage: createJSONStorage(() => localStorage),
      // Historical records remain untouched, and persisted JSON cannot
      // replace executable store actions.
      partialize: state=>({reports:state.reports}),
      merge: (persisted,current) => {
        // Never hydrate unknown properties over the store's methods. Keep even
        // malformed historical records intact until the user explicitly clears.
        if(persisted && typeof persisted==='object' && Object.prototype.hasOwnProperty.call(persisted,'reports'))
          return {...current,reports:(persisted as {reports:CrashReport[]}).reports};
        return current;
      },
    }
  )
);
