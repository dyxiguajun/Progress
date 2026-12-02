import type { Workspace } from './model';
import { assertWorkspace, templateUrl } from './validation';

type Grant = { endpoint: string; background: boolean };
export type HostedDraft = { revision: string; workspace: Workspace };
const inMemoryDrafts = new Map<string, HostedDraft>();
const draftKey = (accountId: string) => `progress.hosted.draft.${accountId}`;
const grantsKey = (accountId: string) => `progress.hosted.network.${accountId}`;

export function strongWorkspaceRevision(value: string | null | undefined): string | undefined {
  const revision = value?.replace(/^W\//, '');
  return revision && /^"(?:empty|[a-f0-9]{64})"$/.test(revision) ? revision : undefined;
}

export function workspaceRevision(headers: Headers): string {
  const revision = strongWorkspaceRevision(headers.get('X-Progress-Revision')) ?? strongWorkspaceRevision(headers.get('ETag'));
  if (!revision) throw new Error('Missing workspace revision');
  return revision;
}

export function readHostedDraft(accountId: string): HostedDraft | undefined {
  const draft = inMemoryDrafts.get(accountId);
  if (draft) return draft;
  try {
    const value = JSON.parse(sessionStorage.getItem(draftKey(accountId)) ?? 'null');
    if (!value || typeof value.revision !== 'string') return;
    assertWorkspace(value.workspace);
    return value;
  } catch { return undefined; }
}

export function writeHostedDraft(accountId: string, draft?: HostedDraft) {
  if (draft) inMemoryDrafts.set(accountId, draft);
  else inMemoryDrafts.delete(accountId);
  try {
    if (draft) sessionStorage.setItem(draftKey(accountId), JSON.stringify(draft));
    else sessionStorage.removeItem(draftKey(accountId));
  } catch { /* Retain the draft in this page if browser storage is unavailable. */ }
}

async function endpoints(workspace: Workspace) {
  const components = new Map(workspace.components.map(component => [component.manifest.id, component]));
  return Promise.all(workspace.instances.map(async instance => {
    const runtime = components.get(instance.componentId)?.manifest.runtime;
    if (runtime?.type !== 'http') return { instance };
    try {
      const url = new URL(templateUrl(runtime.url, instance.config));
      if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) return { instance };
      url.hash = '';
      const bytes = new TextEncoder().encode(JSON.stringify([instance.componentId, url.href]));
      const digest = await crypto.subtle.digest('SHA-256', bytes);
      const endpoint = Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('');
      return { instance, endpoint };
    } catch { return { instance }; }
  }));
}

export async function restoreHostedGrants(accountId: string, workspace: Workspace): Promise<Workspace> {
  let grants: Record<string, Grant> = {};
  try { grants = JSON.parse(localStorage.getItem(grantsKey(accountId)) ?? '{}') ?? {}; }
  catch { /* Browsers may restrict storage. */ }
  const instances = (await endpoints(workspace)).map(({ instance, endpoint }) => {
    const { networkConsent: _consent, backgroundCollection: _background, ...portable } = instance;
    const grant = Object.hasOwn(grants, instance.id) ? grants[instance.id] : undefined;
    if (!endpoint || grant?.endpoint !== endpoint) return portable;
    return { ...portable, networkConsent: true, backgroundCollection: grant.background === true };
  });
  return { ...workspace, instances };
}

export async function saveHostedGrants(accountId: string, workspace: Workspace) {
  const grants = Object.create(null) as Record<string, Grant>;
  for (const { instance, endpoint } of await endpoints(workspace)) {
    if (instance.networkConsent && endpoint) grants[instance.id] = { endpoint, background: !!instance.backgroundCollection };
  }
  try {
    if (Object.keys(grants).length) localStorage.setItem(grantsKey(accountId), JSON.stringify(grants));
    else localStorage.removeItem(grantsKey(accountId));
  } catch { /* Collection remains enabled in the open workspace. */ }
}
