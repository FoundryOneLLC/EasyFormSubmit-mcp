import readline from 'node:readline';
import { pathToFileURL } from 'node:url';
import {
  DEFAULT_HTTP_TIMEOUT_MS,
  DEFAULT_MCP_URL,
  getDefaultTokenPath,
  loadStoredTokens,
  refreshOAuthToken,
  runLoopbackOAuth,
  type LoopbackOAuthOptions,
  type StoredOAuthTokens,
} from './oauth-loopback.js';

export interface BridgeOptions {
  mcpUrl?: string;
  apiKey?: string;
  tokenPath?: string;
  timeoutMs?: number;
  oauthTimeoutMs?: number;
  fetchImpl?: typeof fetch;
  stdin?: NodeJS.ReadableStream;
  stdout?: NodeJS.WritableStream;
  stderr?: NodeJS.WritableStream;
  openBrowser?: boolean;
  onAuthorizeUrl?: (url: string) => void | Promise<void>;
  runOAuthImpl?: (opts: LoopbackOAuthOptions) => Promise<StoredOAuthTokens>;
}

const SSE_PARSE_ERROR_PREFIX = 'Malformed SSE JSON payload';

function summarizeTextSnippet(rawText: string, maxLen = 200): string {
  const stripped = rawText.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();
  const collapsed = stripped || rawText.replace(/\s+/g, ' ').trim();
  if (!collapsed) return '';
  return collapsed.length > maxLen ? `${collapsed.slice(0, maxLen)}...` : collapsed;
}

function makeRpcError(
  id: string | number | null,
  code: number,
  message: string,
): Record<string, unknown> {
  return {
    jsonrpc: '2.0',
    id,
    error: { code, message },
  };
}

export function parseSseEvents(rawSse: string): unknown[] {
  const results: unknown[] = [];
  const blocks = rawSse.split(/\r?\n\r?\n/);

  for (const block of blocks) {
    if (!block.trim()) continue;
    const lines = block.split(/\r?\n/);
    const dataLines: string[] = [];

    for (const line of lines) {
      if (line.startsWith(':')) continue;
      if (line.startsWith('data:')) {
        const value = line.startsWith('data: ') ? line.slice(6) : line.slice(5);
        dataLines.push(value);
      }
    }

    if (dataLines.length === 0) continue;
    const payload = dataLines.join('\n').trim();
    if (!payload || payload === '[DONE]') continue;
    try {
      results.push(JSON.parse(payload));
    } catch (err) {
      const reason = err instanceof Error ? err.message : 'Invalid JSON';
      const snippet = summarizeTextSnippet(payload);
      results.push(
        makeRpcError(
          null,
          -32603,
          `${SSE_PARSE_ERROR_PREFIX} (${reason})${snippet ? `: ${snippet}` : ''}`,
        ),
      );
    }
  }

  return results;
}

function extractRpcId(payload: unknown): string | number | null | undefined {
  if (payload && typeof payload === 'object' && !Array.isArray(payload) && 'id' in payload) {
    const id = (payload as { id?: unknown }).id;
    if (typeof id === 'string' || typeof id === 'number' || id === null) {
      return id;
    }
  }
  return undefined;
}

export async function forwardMcpRequest(opts: {
  payload: unknown;
  mcpUrl?: string;
  bearerToken?: string;
  sessionId?: string;
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
}): Promise<{
  status: number;
  headers: Headers;
  messages: unknown[];
  rawErrorText?: string;
  sessionId?: string;
}> {
  const mcpUrl = opts.mcpUrl || DEFAULT_MCP_URL;
  const fetchImpl = opts.fetchImpl ?? fetch;
  const timeoutMs = opts.timeoutMs ?? DEFAULT_HTTP_TIMEOUT_MS;

  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    Accept: 'application/json, text/event-stream',
  };
  if (opts.bearerToken) {
    headers.Authorization = `Bearer ${opts.bearerToken}`;
  }
  if (opts.sessionId) {
    headers['Mcp-Session-Id'] = opts.sessionId;
  }

  const res = await fetchImpl(mcpUrl, {
    method: 'POST',
    headers,
    body: JSON.stringify(opts.payload),
    signal: AbortSignal.timeout(timeoutMs),
  });

  const nextSessionId = res.headers.get('mcp-session-id') || opts.sessionId;

  if (res.status === 202 || res.status === 204) {
    return { status: res.status, headers: res.headers, messages: [], sessionId: nextSessionId };
  }

  const rawText = await res.text();
  if (!rawText || !rawText.trim()) {
    return { status: res.status, headers: res.headers, messages: [], sessionId: nextSessionId };
  }

  const contentType = (res.headers.get('content-type') || '').toLowerCase();
  if (contentType.includes('text/event-stream')) {
    const events = parseSseEvents(rawText);
    const hasOnlyParseErrors =
      events.length > 0 &&
      events.every(
        (ev) =>
          typeof ev === 'object' &&
          ev !== null &&
          'error' in ev &&
          typeof (ev as { error?: { message?: unknown } }).error?.message === 'string' &&
          (ev as { error: { message: string } }).error.message.startsWith(SSE_PARSE_ERROR_PREFIX),
      );
    if (res.status >= 400 && (events.length === 0 || hasOnlyParseErrors)) {
      return {
        status: res.status,
        headers: res.headers,
        messages: [],
        rawErrorText: summarizeTextSnippet(rawText),
        sessionId: nextSessionId,
      };
    }
    return {
      status: res.status,
      headers: res.headers,
      messages: events,
      sessionId: nextSessionId,
    };
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(rawText);
  } catch {
    return {
      status: res.status,
      headers: res.headers,
      messages: [],
      rawErrorText: summarizeTextSnippet(rawText),
      sessionId: nextSessionId,
    };
  }

  const messages = Array.isArray(parsed) ? parsed : [parsed];
  return { status: res.status, headers: res.headers, messages, sessionId: nextSessionId };
}

export function createBridge(options: BridgeOptions = {}) {
  const mcpUrl = options.mcpUrl || process.env.EASYFORMSUBMIT_MCP_URL || DEFAULT_MCP_URL;
  const apiKey = (options.apiKey ?? process.env.EASYFORMSUBMIT_API_KEY ?? '').trim();
  const tokenPath = options.tokenPath ?? getDefaultTokenPath();
  const timeoutMs = options.timeoutMs ?? DEFAULT_HTTP_TIMEOUT_MS;
  const fetchImpl = options.fetchImpl ?? fetch;
  const stdout = options.stdout ?? process.stdout;
  const stderr = options.stderr ?? process.stderr;
  const runOAuthImpl = options.runOAuthImpl ?? runLoopbackOAuth;

  let sessionId: string | undefined;
  let cachedTokens: StoredOAuthTokens | null | undefined;
  let inFlightOAuth: Promise<StoredOAuthTokens> | null = null;

  async function resolveToken(): Promise<{ token?: string; refreshed: boolean }> {
    if (apiKey) {
      return { token: apiKey, refreshed: false };
    }

    if (cachedTokens === undefined) {
      cachedTokens = await loadStoredTokens(tokenPath);
    }

    if (!cachedTokens) {
      return { token: undefined, refreshed: false };
    }

    if (cachedTokens.expires_at > 0 && cachedTokens.expires_at <= Date.now() + 60_000) {
      if (cachedTokens.refresh_token) {
        const refreshed = await refreshOAuthToken({
          stored: cachedTokens,
          tokenPath,
          fetchImpl,
          httpTimeoutMs: timeoutMs,
        });
        if (refreshed) {
          cachedTokens = refreshed;
          return { token: refreshed.access_token, refreshed: true };
        }
      }
      cachedTokens = null;
      return { token: undefined, refreshed: false };
    }

    return { token: cachedTokens.access_token, refreshed: false };
  }

  async function authenticateInteractive(wwwAuthenticate: string | null): Promise<StoredOAuthTokens> {
    if (!inFlightOAuth) {
      inFlightOAuth = runOAuthImpl({
        mcpUrl,
        wwwAuthenticate,
        tokenPath,
        timeoutMs: options.oauthTimeoutMs,
        httpTimeoutMs: timeoutMs,
        fetchImpl,
        stderr,
        openBrowser: options.openBrowser,
        onAuthorizeUrl: options.onAuthorizeUrl,
      }).finally(() => {
        inFlightOAuth = null;
      });
    }
    const tokens = await inFlightOAuth;
    cachedTokens = tokens;
    return tokens;
  }

  async function forward(payload: unknown): Promise<unknown[]> {
    const rpcId = extractRpcId(payload);
    const { token, refreshed } = await resolveToken();

    let result = await forwardMcpRequest({
      payload,
      mcpUrl,
      bearerToken: token,
      sessionId,
      timeoutMs,
      fetchImpl,
    });
    sessionId = result.sessionId ?? sessionId;

    if (result.status === 401 && !apiKey) {
      if (!refreshed && cachedTokens?.refresh_token) {
        const rotated = await refreshOAuthToken({
          stored: cachedTokens,
          tokenPath,
          fetchImpl,
          httpTimeoutMs: timeoutMs,
        });
        if (rotated) {
          cachedTokens = rotated;
          result = await forwardMcpRequest({
            payload,
            mcpUrl,
            bearerToken: rotated.access_token,
            sessionId,
            timeoutMs,
            fetchImpl,
          });
          sessionId = result.sessionId ?? sessionId;
        }
      }

      if (result.status === 401) {
        const wwwAuth = result.headers.get('www-authenticate');
        const interactiveTokens = await authenticateInteractive(wwwAuth);
        result = await forwardMcpRequest({
          payload,
          mcpUrl,
          bearerToken: interactiveTokens.access_token,
          sessionId,
          timeoutMs,
          fetchImpl,
        });
        sessionId = result.sessionId ?? sessionId;
      }
    }

    if ((result.status >= 400 || result.rawErrorText !== undefined) && result.messages.length === 0 && rpcId !== undefined) {
      const retryAfter = result.headers.get('retry-after');
      const retrySuffix = retryAfter ? ` (Retry-After: ${retryAfter})` : '';
      const detail = result.rawErrorText ? `: ${result.rawErrorText}` : '';
      const prefix =
        result.status >= 400
          ? `Upstream MCP server returned HTTP ${result.status}`
          : `Upstream MCP server returned non-JSON HTTP ${result.status} response`;
      return [
        makeRpcError(
          rpcId,
          result.status === 401 ? -32001 : -32603,
          `${prefix}${retrySuffix}${detail}`,
        ),
      ];
    }

    if (rpcId !== undefined) {
      return result.messages.map((msg) => {
        if (
          typeof msg === 'object' &&
          msg !== null &&
          (msg as { id?: unknown }).id === null &&
          'error' in msg &&
          typeof (msg as { error?: { message?: unknown } }).error?.message === 'string' &&
          (msg as { error: { message: string } }).error.message.startsWith(SSE_PARSE_ERROR_PREFIX)
        ) {
          return { ...(msg as Record<string, unknown>), id: rpcId };
        }
        return msg;
      });
    }

    return result.messages;
  }

  async function handleLine(line: string): Promise<void> {
    const trimmed = line.trim();
    if (!trimmed) {
      return;
    }

    let payload: unknown;
    try {
      payload = JSON.parse(trimmed);
    } catch (err) {
      stderr.write(
        `[easyformsubmit-mcp] Ignoring invalid JSON line from stdin: ${(err as Error).message}\n`,
      );
      stdout.write(`${JSON.stringify(makeRpcError(null, -32700, 'Parse error'))}\n`);
      return;
    }

    const rpcId = extractRpcId(payload);

    try {
      const messages = await forward(payload);
      for (const msg of messages) {
        stdout.write(`${JSON.stringify(msg)}\n`);
      }
    } catch (err) {
      const message = (err as Error).message || 'Request forwarding failed';
      stderr.write(`[easyformsubmit-mcp] ${message}\n`);
      if (rpcId !== undefined) {
        stdout.write(`${JSON.stringify(makeRpcError(rpcId, -32603, message))}\n`);
      }
    }
  }

  return { forward, handleLine };
}

export async function runStdioBridge(options: BridgeOptions = {}): Promise<void> {
  const stdin = options.stdin ?? process.stdin;
  const stderr = options.stderr ?? process.stderr;
  const bridge = createBridge(options);

  const rl = readline.createInterface({
    input: stdin,
    crlfDelay: Infinity,
  });

  let queue = Promise.resolve();

  await new Promise<void>((resolve) => {
    rl.on('line', (line) => {
      queue = queue
        .then(() => bridge.handleLine(line))
        .catch((err) => {
          stderr.write(`[easyformsubmit-mcp] Unexpected error: ${(err as Error).message}\n`);
        });
    });

    rl.once('close', () => {
      void queue.then(() => resolve());
    });
  });
}

export async function main(): Promise<void> {
  await runStdioBridge();
}

const isEntrypoint =
  typeof process.argv[1] === 'string' &&
  import.meta.url === pathToFileURL(process.argv[1]).href;

if (isEntrypoint) {
  main().catch((err) => {
    process.stderr.write(`[easyformsubmit-mcp] Fatal: ${(err as Error).message}\n`);
    process.exitCode = 1;
  });
}
