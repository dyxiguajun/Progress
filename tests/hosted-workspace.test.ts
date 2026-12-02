import { afterEach, expect, test, vi } from 'vitest';
import { emptyWorkspace } from '../src/core/components';
import { restoreHostedGrants, saveHostedGrants, strongWorkspaceRevision, workspaceRevision } from '../src/core/hostedWorkspace';
import { portableWorkspace } from '../src/core/packages';

afterEach(() => vi.unstubAllGlobals());

test('uses the application revision and recovers weak tags from old proxies and drafts', () => {
  const current = `"${'1'.repeat(64)}"`;
  const old = new Headers({ ETag: 'W/"empty"' });
  expect(workspaceRevision(old)).toBe('"empty"');
  old.set('X-Progress-Revision', current);
  expect(workspaceRevision(old)).toBe(current);
  expect(strongWorkspaceRevision(`W/${current}`)).toBe(current);
  for (const value of ['*', 'W/"any"', '"empty", "empty"', 'empty']) expect(strongWorkspaceRevision(value)).toBeUndefined();
  expect(() => workspaceRevision(new Headers())).toThrow('Missing workspace revision');
});

test('hosted HTTP grants stay local to the account and exact endpoint', async () => {
  const storage = new Map<string, string>();
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => storage.get(key) ?? null,
    setItem: (key: string, value: string) => storage.set(key, value),
    removeItem: (key: string) => storage.delete(key),
  });
  const workspace = emptyWorkspace();
  const component = workspace.components.find(value => value.manifest.runtime.type === 'http')!;
  const instance = {
    id: 'source', componentId: component.manifest.id, name: 'Service', createdAt: new Date().toISOString(),
    config: { endpoint: 'https://service.example.test/progress' }, networkConsent: true, backgroundCollection: true,
  };
  workspace.instances = [instance];
  await saveHostedGrants('one', workspace);
  const portable = portableWorkspace(workspace);
  expect(portable.instances[0].networkConsent).toBeUndefined();
  expect(storage.values().next().value).not.toContain('service.example.test');
  expect((await restoreHostedGrants('one', portable)).instances[0]).toMatchObject({ networkConsent: true, backgroundCollection: true });
  expect((await restoreHostedGrants('another', workspace)).instances[0].networkConsent).toBeUndefined();
  portable.instances[0].config = { endpoint: 'https://service.example.test/other' };
  expect((await restoreHostedGrants('one', portable)).instances[0].networkConsent).toBeUndefined();
  await saveHostedGrants('one', portable);
  expect((await restoreHostedGrants('one', workspace)).instances[0].networkConsent).toBeUndefined();
});
