import type { IncomingMessage, ServerResponse } from 'node:http';
export function createCodexMiddleware(): { handler: (req: IncomingMessage, res: ServerResponse, next?: () => void) => Promise<void>; close: () => void; agent: unknown };

export class AgentError extends Error { constructor(code: string, message: string); code: string; }
export class CodexAgent {
  loginId?: string;
  listeners: Set<(type: string) => void>;
  status(): Promise<{ state: string; account?: {maskedEmail: string; plan: string}; version?: string }>;
  usage(): Promise<{ account: {key: string; maskedEmail: string; plan: string}; limits: unknown; observedAt: string; version?: string }>;
  login(device?: boolean): Promise<{authUrl: string; userCode?: string}>;
  cancelLogin(): Promise<void>;
  logout(): Promise<void>;
  stop(): void;
}
