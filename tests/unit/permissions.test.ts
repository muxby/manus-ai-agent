import { describe, expect, it } from 'vitest';
import { PermissionManager, type PermissionResponse } from '../../src/agent-core/security/permissions';

const category = 'test:workspace';
const check = (manager: PermissionManager) =>
  manager.checkPermission('testRead', category, 'Read a workspace note');

describe('PermissionManager', () => {
  it('denies promptly if there is no prompt handler', async () => {
    const manager = new PermissionManager();
    await expect(check(manager)).resolves.toBe(false);
  });

  it('accepts an asynchronous one-time approval without saving it', async () => {
    const manager = new PermissionManager();
    let respond!: (response: PermissionResponse) => void;
    const handler = (_request: unknown, callback: typeof respond) => { respond = callback; };
    manager.on('request', handler);

    const pending = check(manager);
    respond({ granted: true, scope: 'once' });
    await expect(pending).resolves.toBe(true);

    manager.off('request', handler);
    await expect(check(manager)).resolves.toBe(false);
  });

  it.each(['always', 'session'] as const)('preserves explicit %s approvals and revocation', async (scope) => {
    const manager = new PermissionManager();
    const handler = (_request: unknown, respond: (response: PermissionResponse) => void) => {
      respond({ granted: true, scope });
    };
    manager.on('request', handler);
    await expect(check(manager)).resolves.toBe(true);
    manager.off('request', handler);
    await expect(check(manager)).resolves.toBe(true);

    const permission = manager.getPermissions().find((entry) => entry.tool_category === category);
    expect(permission?.scope).toBe(scope);
    manager.revokePermission(permission!.id);
    await expect(check(manager)).resolves.toBe(false);
  });

  it('does not let a duplicate grant overwrite the first denial', async () => {
    const manager = new PermissionManager();
    let respond!: (response: PermissionResponse) => void;
    const handler = (_request: unknown, callback: typeof respond) => {
      respond = callback;
      respond({ granted: false, scope: 'once' });
      respond({ granted: true, scope: 'always' });
    };
    manager.on('request', handler);
    await expect(check(manager)).resolves.toBe(false);

    manager.off('request', handler);
    respond({ granted: true, scope: 'session' });
    await expect(check(manager)).resolves.toBe(false);
    expect(manager.getPermissions().find((entry) => entry.tool_category === category)).toBeUndefined();
  });

  it('does not let a duplicate response upgrade a one-time approval', async () => {
    const manager = new PermissionManager();
    manager.once('request', (_request: unknown, respond: (response: PermissionResponse) => void) => {
      respond({ granted: true, scope: 'once' });
      respond({ granted: true, scope: 'always' });
    });
    await expect(check(manager)).resolves.toBe(true);
    await expect(check(manager)).resolves.toBe(false);
  });

  it('denies when prompt dispatch throws and ignores its later response', async () => {
    const manager = new PermissionManager();
    let respond!: (response: PermissionResponse) => void;
    manager.once('request', (_request: unknown, callback: typeof respond) => {
      respond = callback;
      respond({ granted: true, scope: 'always' });
      throw new Error('Could not display the prompt');
    });

    await expect(check(manager)).resolves.toBe(false);
    respond({ granted: true, scope: 'always' });
    await expect(check(manager)).resolves.toBe(false);
  });

  it('denies and forgets an approval if processing it throws', async () => {
    const manager = new PermissionManager();
    manager.once('updated', () => { throw new Error('Permission update failed'); });
    manager.once('request', (_request: unknown, respond: (response: PermissionResponse) => void) => {
      respond({ granted: true, scope: 'session' });
    });

    await expect(check(manager)).resolves.toBe(false);
    expect(manager.getPermissions().find((entry) => entry.tool_category === category)).toBeUndefined();
    await expect(check(manager)).resolves.toBe(false);
  });

  it('rejects malformed responses without saving an approval', async () => {
    const manager = new PermissionManager();
    manager.once('request', (_request: unknown, respond: (response: unknown) => void) => {
      respond({ granted: 'true', scope: 'always' });
    });
    await expect(check(manager)).resolves.toBe(false);
    await expect(check(manager)).resolves.toBe(false);
  });
});

describe('cancelled permission requests', () => {
  it('denies an already cancelled request without opening a prompt', async () => {
    const manager = new PermissionManager();
    const controller = new AbortController();
    let requested = false;
    manager.on('request', () => { requested = true; });
    controller.abort();

    await expect(manager.checkPermission('testRead', category, 'Read a note', controller.signal)).resolves.toBe(false);
    expect(requested).toBe(false);
  });

  it('denies a pending request and ignores a late grant', async () => {
    const manager = new PermissionManager();
    const controller = new AbortController();
    let respond!: (response: PermissionResponse) => void;
    manager.once('request', (_request: unknown, callback: typeof respond) => { respond = callback; });

    const result = manager.checkPermission('testRead', category, 'Read a note', controller.signal);
    controller.abort();
    await expect(result).resolves.toBe(false);
    respond({ granted: true, scope: 'always' });
    expect(manager.getPermissions().find((entry) => entry.tool_category === category)).toBeUndefined();
  });

  it('denies an already cancelled request even when a saved grant exists', async () => {
    const manager = new PermissionManager();
    manager.once('request', (_request: unknown, respond: (response: PermissionResponse) => void) => {
      respond({ granted: true, scope: 'always' });
    });
    await expect(check(manager)).resolves.toBe(true);
    const controller = new AbortController();
    controller.abort();
    await expect(manager.checkPermission('testRead', category, 'Read a note', controller.signal)).resolves.toBe(false);
  });
});
