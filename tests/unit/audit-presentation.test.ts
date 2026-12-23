import { describe,expect,it } from 'vitest';
import { AuditService,auditLimit,auditSummary } from '../../src/agent-core/security/audit';

describe('local audit data minimization',()=>{
  it('keeps only HTTP origin and known fields at storage, event, CSV and summary boundaries',async()=>{
    const service=new AuditService(); const events:unknown[]=[]; service.on('new_log',r=>events.push(r));
    const marker='synthetic-private-detail';
    await service.writeLog({event_type:'network:blocked',actor:'agent',success:false,tool_name:'workspace-'+marker,
      session_id:marker,url:'https://user:'+marker+'@example.test:8443/private/'+marker+'?api_key='+marker+'#'+marker,
      file_path:'/home/'+marker,permission_id:marker,input_hash:marker,output_hash:marker,details:{reason:marker,url:marker,nested:{key:marker}}});
    const logs=await service.getLogs();
    expect(logs[0]).toMatchObject({event_type:'network:blocked',tool_name:'Other tool',url:'https://example.test:8443'});
    expect(logs[0]).not.toHaveProperty('file_path'); expect(logs[0]).not.toHaveProperty('details');
    const csv=service.exportToCSV(); expect(csv).toContain('http_origin'); expect(csv).not.toContain('file_path');
    const summary=auditSummary(logs); expect(summary).toContain('Blocked network events: 1');expect(summary).not.toMatch(/urls visited/i);
    for(const s of [JSON.stringify(logs),JSON.stringify(events),csv,summary])expect(s).not.toContain(marker);
  });
  it('never displays unknown labels, malformed/non-HTTP URLs or formula-shaped source fields',async()=>{
    const service=new AuditService(); const marker='sensitive-example';
    for(const url of ['file:///'+marker,'data:text/plain,'+marker,marker]) {
      await service.writeLog({event_type:'='+marker,actor:marker,tool_name:'='+marker,url,details:{raw:marker},session_id:marker});
    }
    expect((await service.getLogs()).every(l=>l.url===undefined && l.event_type==='other_event')).toBe(true);
    expect(service.exportToCSV()).not.toContain(marker);
  });
  it('retains only recent events and distinguishes audit results from system-wide coverage',async()=>{
    const service=new AuditService();
    const first=await service.writeLog({event_type:'fs:blocked',actor:'agent'});
    for(let i=0;i<auditLimit;i++) await service.writeLog({event_type:'tool_execution_end',actor:'manual-workflow',
      tool_name:'Workflow.normalizeWhitespace',success:true,details:{duration_ms:12,input:'omitted'}});
    const logs=await service.getLogs();expect(logs).toHaveLength(auditLimit);
    expect(logs.some(l=>l.id===first.id)).toBe(false); expect(logs[0].details).toEqual({duration_ms:12});
    expect(auditSummary(logs)).toContain('Successful tool results: '+auditLimit);
    expect(auditSummary([])).toContain('Records shown: 0');
  });
});
