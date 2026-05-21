
import { SessionRepository } from './repositories/SessionRepository';
import { MessageRepository } from './repositories/MessageRepository';
import { ToolCallRepository } from './repositories/ToolCallRepository';
import { ArtifactRepository } from './repositories/ArtifactRepository';
import { database } from './sqlite';

// Fallback UUID generation
const uuidv4 = () => {
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, function(c) {
    var r = Math.random() * 16 | 0, v = c == 'x' ? r : (r & 0x3 | 0x8);
    return v.toString(16);
  });
};

export async function exportSession(
    sessionId: string,
    format: 'json' | 'markdown' | 'archive',
    outputPath: string,
    passphrase?: string
): Promise<any> {
    const sessionRepo = new SessionRepository();
    const msgRepo = new MessageRepository();
    const toolRepo = new ToolCallRepository();
    const artifactRepo = new ArtifactRepository(database);

    const session = sessionRepo.findById(sessionId);
    if (!session) throw new Error(`Session ${sessionId} not found`);

    const messages = msgRepo.findBySession(sessionId);
    const toolCalls = toolRepo.findBySession(sessionId);
    const artifacts = artifactRepo.findBySession(sessionId);

    const exportData = {
        session,
        messages,
        toolCalls,
        artifacts
    };

    if (format === 'json') {
        return JSON.stringify(exportData, null, 2);
    }

    if (format === 'markdown') {
        let md = `# ${session.title}\n\n`;
        for (const m of messages) {
            md += `**${m.role}**: ${m.content}\n\n`;
        }
        return md;
    }

    if (format === 'archive') {
      if (typeof process !== 'undefined' && process.versions && process.versions.node) {
        const fs = await import('fs');
        const tar = await import('tar');
        const crypto = await import('crypto');

        const tempDir = `./temp_export_${sessionId}`;
        fs.mkdirSync(tempDir, { recursive: true });

        const jsonData = JSON.stringify(exportData);
        if (passphrase) {
            const iter = 100000;
            const keylen = 32;
            const digest = 'sha256';
            const salt = crypto.randomBytes(16);
            const iv = crypto.randomBytes(12);
            const key = crypto.pbkdf2Sync(passphrase, salt, iter, keylen, digest);
            const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
            let encrypted = cipher.update(jsonData, 'utf8', 'hex');
            encrypted += cipher.final('hex');
            const authTag = cipher.getAuthTag().toString('hex');

            const payload = {
                salt: salt.toString('hex'),
                iv: iv.toString('hex'),
                authTag,
                data: encrypted
            };
            fs.writeFileSync(`${tempDir}/data.enc.json`, JSON.stringify(payload));
        } else {
            fs.writeFileSync(`${tempDir}/data.json`, jsonData);
        }

        await tar.c({ gzip: true, file: outputPath, cwd: tempDir }, fs.readdirSync(tempDir));
        fs.rmSync(tempDir, { recursive: true, force: true });
      } else {
        throw new Error("Archive export requires Node.js environment.");
      }
    }
}

export async function importSession(filePath: string, passphrase?: string) {
    if (typeof process !== 'undefined' && process.versions && process.versions.node) {
      const fs = await import('fs');
      const tar = await import('tar');
      const crypto = await import('crypto');
      const path = await import('path');

      let jsonData = "";

      if (filePath.endsWith('.json')) {
          jsonData = fs.readFileSync(filePath, 'utf-8');
      } else if (filePath.endsWith('.tar.gz')) {
          const tempDir = `./temp_import_${Date.now()}`;
          fs.mkdirSync(tempDir, { recursive: true });
          await tar.x({ file: filePath, cwd: tempDir });

          if (fs.existsSync(path.join(tempDir, 'data.enc.json')) && passphrase) {
              const payload = JSON.parse(fs.readFileSync(path.join(tempDir, 'data.enc.json'), 'utf-8'));
              const salt = Buffer.from(payload.salt, 'hex');
              const iv = Buffer.from(payload.iv, 'hex');
              const authTag = Buffer.from(payload.authTag, 'hex');
              const key = crypto.pbkdf2Sync(passphrase, salt, 100000, 32, 'sha256');
              const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
              decipher.setAuthTag(authTag);
              let decrypted = decipher.update(payload.data, 'hex', 'utf8');
              decrypted += decipher.final('utf8');
              jsonData = decrypted;
          } else {
              jsonData = fs.readFileSync(path.join(tempDir, 'data.json'), 'utf-8');
          }
          fs.rmSync(tempDir, { recursive: true, force: true });
      }

      const rawData = JSON.parse(jsonData);

      const newSessionId = uuidv4();
      database.transaction(() => {
          const sessionRepo = new SessionRepository();
          const msgRepo = new MessageRepository();
          const toolRepo = new ToolCallRepository();
          const artifactRepo = new ArtifactRepository(database);

          sessionRepo.create({ ...rawData.session, id: newSessionId });

          const msgMap: Record<string, string> = {};
          rawData.messages.forEach((m: any) => {
              const newMsgId = uuidv4();
              msgMap[m.id] = newMsgId;
              msgRepo.create({ ...m, id: newMsgId, session_id: newSessionId });
          });

          rawData.toolCalls.forEach((t: any) => {
              const newToolId = uuidv4();
              toolRepo.create({ ...t, id: newToolId, session_id: newSessionId, message_id: msgMap[t.message_id] || t.message_id });
          });

          rawData.artifacts.forEach((a: any) => {
              const newArtId = uuidv4();
              artifactRepo.create({ ...a, id: newArtId, session_id: newSessionId });
          });
      });
      return newSessionId;
    }
}
