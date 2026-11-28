import { Capacitor, CapacitorHttp } from '@capacitor/core';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { parseProgressOrigin, probeProgressServer, progressRequest } from '../src/core/progressServer';

vi.mock('@capacitor/core', async importOriginal => ({
  ...await importOriginal<typeof import('@capacitor/core')>(),
  CapacitorHttp: { request: vi.fn() },
}));

afterEach(() => { vi.mocked(CapacitorHttp.request).mockReset(); vi.restoreAllMocks(); });

describe('Android Progress server transport', () => {
  const origin = 'https://progress.example.test:9443';

  it('accepts a bare HTTPS origin and rejects addresses with credentials or paths', () => {
    expect(parseProgressOrigin(` ${origin}/ `)).toBe(origin);
    for (const address of [
      'http://progress.example.test',
      'https://user:pass@progress.example.test',
      origin + '/app',
      origin + '?mode=debug',
      origin + '#link',
    ]) {
      expect(() => parseProgressOrigin(address)).toThrow();
    }
  });

  it('detects capability through the native bridge and preserves response status and headers', async () => {
    vi.spyOn(Capacitor, 'isNativePlatform').mockReturnValue(true);
    const send = vi.mocked(CapacitorHttp.request).mockResolvedValue({
      url: origin + '/api/v1/health',
      status: 200,
      headers: { 'Content-Type': 'application/json' },
      data: { service: 'progress', api: 1, codex: true, codexAccess: 'tailnet' },
    });
    expect(await probeProgressServer(origin)).toEqual({ codex: true, tailnet: true });
    expect(send).toHaveBeenCalledWith(expect.objectContaining({
      url: origin + '/api/v1/health', disableRedirects: true,
    }));

    send.mockResolvedValue({ url: origin + '/api/v1/workspace', status: 204, headers: { etag: '"revision"' }, data: '' });
    const saved = await progressRequest('/api/v1/workspace', {
      method: 'PUT', headers: { Authorization: 'Bearer test', 'Content-Type': 'application/json' }, body: '{}',
    }, origin);
    expect(saved.status).toBe(204);
    expect(saved.headers.get('etag')).toBe('"revision"');
    expect(send).toHaveBeenLastCalledWith(expect.objectContaining({
      url: origin + '/api/v1/workspace',
      disableRedirects: true,
      data: '{}',
      headers: expect.objectContaining({ authorization: 'Bearer test' }),
    }));
  });

  it('rejects redirects and routes outside the server API', async () => {
    vi.spyOn(Capacitor, 'isNativePlatform').mockReturnValue(true);
    const send = vi.mocked(CapacitorHttp.request).mockResolvedValue({
      url: origin + '/api/v1/health', status: 302, headers: { location: 'https://other.example.test' }, data: '',
    });
    await expect(progressRequest('/api/v1/../../other', {}, origin)).rejects.toThrow('服务器路径无效');
    expect(send).not.toHaveBeenCalled();
    await expect(progressRequest('/api/v1/health', {}, origin)).rejects.toThrow('重定向');
    expect(send).toHaveBeenCalledOnce();
  });
});
