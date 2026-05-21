


import { AuditLog } from '../../db/schema';
import { EventEmitter } from 'eventemitter3';

class AuditService extends EventEmitter {
  private logs: AuditLog[] = [];

  constructor() {
    super();
    // Preload some dummy logs if needed or leave empty
  }

  // In reality, this would call a Tauri command like:
  // await invoke('audit_log_write', { log })
  async writeLog(entry: Omit<AuditLog, 'id' | 'timestamp'>) {
    const id = crypto.randomUUID();
    const timestamp = Date.now();
    const log: AuditLog = { ...entry, id, timestamp };

    this.logs.push(log);
    this.emit('new_log', log);
    return log;
  }

  async getLogs(): Promise<AuditLog[]> {
    return [...this.logs].sort((a, b) => b.timestamp - a.timestamp); // descending
  }

  exportToCSV(): string {
    if (this.logs.length === 0) return '';
    const headers = ['id', 'session_id', 'timestamp', 'event_type', 'actor', 'tool_name', 'success', 'file_path', 'url'];
    const escapeCsv = (str: string) => '"' + String(str).replace(/"/g, '""') + '"';

    let csv = headers.join(',') + '\\n';
    for (const log of this.logs) {
      const row = [
        log.id,
        log.session_id || '',
        new Date(log.timestamp).toISOString(),
        log.event_type,
        log.actor,
        log.tool_name || '',
        log.success !== undefined ? String(log.success) : '',
        log.file_path || '',
        log.url || ''
      ];
      csv += row.map(escapeCsv).join(',') + '\\n';
    }
    return csv;
  }
}

export const auditService = new AuditService();

