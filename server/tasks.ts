import { createHash, timingSafeEqual } from 'node:crypto';
import { mkdirSync, readFileSync } from 'node:fs';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { normalizeMetrics } from '../src/core/metrics';
import { error, json, readBody } from './http';

const tokenPattern = /^[a-f0-9]{64}$/;
const taskIdPattern = /^[a-z0-9][a-z0-9_-]{0,63}$/;
const runIdPattern = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/;
const reportLimit = 128 * 1024;

function object(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function hash(value: string) {
  return createHash('sha256').update(value).digest();
}

function bearer(value: unknown): Buffer {
  if (typeof value !== 'string' || !tokenPattern.test(value)) throw new Error('Invalid task token');
  return hash('Bearer ' + value);
}

function readConfig(path: string, workspaceToken: string) {
  try {
    const value: unknown = JSON.parse(readFileSync(path, 'utf8'));
    if (!object(value) || !Array.isArray(value.tasks) || value.tasks.length < 1 || value.tasks.length > 100) throw new Error();
    const reader = bearer(value.read_token);
    const tokens = new Set([bearer(workspaceToken).toString('hex'), reader.toString('hex')]);
    if (tokens.size !== 2) throw new Error();
    const tasks = new Map<string, { name: string; writer: Buffer; staleAfter: number }>();
    for (const task of value.tasks as unknown[]) {
      if (!object(task) || typeof task.id !== 'string' || !taskIdPattern.test(task.id) || tasks.has(task.id) ||
          typeof task.name !== 'string' || !task.name.trim() || task.name.length > 200) throw new Error();
      const writer = bearer(task.write_token);
      const tokenKey = writer.toString('hex');
      if (tokens.has(tokenKey)) throw new Error();
      tokens.add(tokenKey);
      const staleAfter = task.stale_after ?? 45;
      if (typeof staleAfter !== 'number' || !Number.isInteger(staleAfter) || staleAfter < 1 || staleAfter > 86400) throw new Error();
      tasks.set(task.id, { name: task.name.trim(), writer, staleAfter });
    }
    return { reader, tasks };
  } catch {
    throw new Error('Invalid or unreadable Progress tasks configuration. Check its format, distinct tokens and file permissions.');
  }
}

function parseReport(text: string) {
  const report: unknown = JSON.parse(text);
  if (!object(report) || typeof report.run_id !== 'string' || !runIdPattern.test(report.run_id) ||
      typeof report.sequence !== 'number' || !Number.isSafeInteger(report.sequence) || report.sequence < 1 ||
      !Array.isArray(report.metrics)) throw new Error();
  const previous = report.previous_run_id;
  if (previous !== undefined && (report.sequence !== 1 ||
      (previous !== null && (typeof previous !== 'string' || !runIdPattern.test(previous) || previous === report.run_id)))) throw new Error();

  const metrics = normalizeMetrics(report.metrics);
  const digest = hash(JSON.stringify(metrics)).toString('hex');
  return { runId: report.run_id, sequence: report.sequence, previous, metrics, digest };
}

type Row = {
  run_id: string;
  sequence: number;
  received_at: string;
  digest: string;
  metrics: string;
};

export function createHostedTasks(configFile: string, dataDir: string, workspaceToken: string) {
  const { reader, tasks } = readConfig(configFile, workspaceToken);
  const directory = join(dataDir, 'tasks');
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  const db = new DatabaseSync(join(directory, 'snapshots.sqlite'));
  db.exec(`
    PRAGMA busy_timeout = 1500;
    PRAGMA synchronous = FULL;
    CREATE TABLE IF NOT EXISTS snapshots (
      task_id TEXT PRIMARY KEY,
      run_id TEXT NOT NULL,
      sequence INTEGER NOT NULL,
      received_at TEXT NOT NULL,
      digest TEXT NOT NULL,
      metrics TEXT NOT NULL
    ) STRICT;
  `);
  const get = db.prepare('SELECT run_id, sequence, received_at, digest, metrics FROM snapshots WHERE task_id = ?');
  const upsert = db.prepare(`
    INSERT INTO snapshots (task_id, run_id, sequence, received_at, digest, metrics) VALUES (?, ?, ?, ?, ?, ?)
    ON CONFLICT (task_id) DO UPDATE SET
      run_id = excluded.run_id, sequence = excluded.sequence, received_at = excluded.received_at,
      digest = excluded.digest, metrics = excluded.metrics
  `);
  const lookup = (id: string) => get.get(id) as Row | undefined;

  function store(id: string, report: ReturnType<typeof parseReport>, staleAfter: number) {
    db.exec('BEGIN IMMEDIATE');
    try {
      const current = lookup(id);
      let result = 204;
      if (current?.run_id === report.runId) {
        if (report.sequence < current.sequence || (report.sequence === current.sequence && report.digest !== current.digest)) {
          result = 409;
        }
      } else if (report.sequence !== 1 || report.previous !== (current?.run_id ?? null)) {
        result = 409;
      }
      if (result === 204 && (current?.run_id !== report.runId || current.sequence !== report.sequence)) {
        const receivedAt = new Date().toISOString();
        const metrics = report.metrics.map(metric => ({
          ...metric,
          observed_at: metric.observed_at ?? receivedAt,
          stale_after: metric.stale_after ?? staleAfter
        }));
        upsert.run(id, report.runId, report.sequence, receivedAt, report.digest, JSON.stringify(metrics));
      }
      db.exec('COMMIT');
      return result;
    } catch (cause) {
      db.exec('ROLLBACK');
      throw cause;
    }
  }

  return {
    close: () => db.close(),
    async handle(req: IncomingMessage, res: ServerResponse, path: string) {
      const authorization = hash(req.headers.authorization ?? '');
      if (path === '') {
        if (!timingSafeEqual(reader, authorization)) return error(res, 401, 'unauthorized');
        if (req.method !== 'GET') {
          res.setHeader('Allow', 'GET');
          return error(res, 405, 'method_not_allowed');
        }
        return json(res, 200, { tasks: Array.from(tasks, ([id, task]) => ({ id, name: task.name })) });
      }

      const match = /^\/([a-z0-9][a-z0-9_-]{0,63})(\/report)?$/.exec(path);
      const task = match && tasks.get(match[1]);
      if (!match || !task) return error(res, 404, 'not_found');
      const [, id, reportPath] = match;
      if (!timingSafeEqual(reportPath ? task.writer : reader, authorization)) return error(res, 401, 'unauthorized');
      if (req.method === 'GET') {
        const current = lookup(id);
        const cursor = { run_id: current?.run_id ?? null, sequence: current?.sequence ?? null };
        return json(res, 200, reportPath ? cursor : {
          id, name: task.name, ...cursor, received_at: current?.received_at ?? null,
          metrics: current ? JSON.parse(current.metrics) : []
        });
      }
      if (!reportPath || req.method !== 'PUT') {
        res.setHeader('Allow', reportPath ? 'GET, PUT' : 'GET');
        return error(res, 405, 'method_not_allowed');
      }
      if (req.headers['content-type']?.split(';')[0].trim() !== 'application/json') return error(res, 415, 'unsupported_media_type');
      const text = await readBody(req, reportLimit);
      if (text === undefined) {
        res.setHeader('Connection', 'close');
        return error(res, 413, 'report_too_large');
      }
      let report: ReturnType<typeof parseReport>;
      try { report = parseReport(text); }
      catch { return error(res, 422, 'invalid_report'); }
      const status = store(id, report, task.staleAfter);
      if (status === 409) return error(res, status, 'report_conflict');
      res.writeHead(status).end();
    }
  };
}
