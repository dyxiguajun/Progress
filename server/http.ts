import type { IncomingMessage, ServerResponse } from 'node:http';

export function json(res: ServerResponse, status: number, value: unknown) {
  res.writeHead(status, { 'Content-Type': 'application/json' }).end(JSON.stringify(value));
}

export function error(res: ServerResponse, status: number, code: string) {
  json(res, status, { error: code });
}

export async function readBody(req: IncomingMessage, limit: number) {
  if (Number(req.headers['content-length']) > limit) return undefined;
  const chunks: Buffer[] = [];
  let length = 0;
  // Preserve the response stream when an oversized chunk is rejected.
  for await (const chunk of req.iterator({ destroyOnReturn: false })) {
    length += chunk.length;
    if (length > limit) return undefined;
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString('utf8');
}
