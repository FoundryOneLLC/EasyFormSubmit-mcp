import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { chmod, mkdir, readFile, writeFile } from 'node:fs/promises';
import http from 'node:http';
import { homedir } from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';

export const DEFAULT_MCP_URL = 'https://easyformsubmit.com/mcp';
export const DEFAULT_OAUTH_TIMEOUT_MS = 120_000;
export const DEFAULT_HTTP_TIMEOUT_MS = 30_000;

export interface StoredOAuthTokens {
  access_token: string;
  token_type: string;
  expires_at: number;
  refresh_token?: string;
  refresh_expires_at?: number;
  scope?: string;
  resource: string;
  client_id: string;
  token_endpoint: string;
  authorization_server?: string;
}

export interface ProtectedResourceMetadata {
  resource?: string;
  authorization_servers?: string[];
  scopes_supported?: string[];
}

export interface AuthorizationServerMetadata {
  issuer?: string;
  authorization_endpoint: string;
  token_endpoint: string;
  registration_endpoint?: string;
  scopes_supported?: string[];
  code_challenge_methods_supported?: string[];
}

export interface LoopbackOAuthOptions {
  mcpUrl?: string;
  wwwAuthenticate?: string | null;
  tokenPath?: string;
  timeoutMs?: number;
  httpTimeoutMs?: number;
  fetchImpl?: typeof fetch;
  stderr?: NodeJS.WritableStream;
  openBrowser?: boolean;
  onAuthorizeUrl?: (url: string) => void | Promise<void>;
}

export function getDefaultTokenPath(): string {
  return path.join(homedir(), '.easyformsubmit', 'tokens.json');
}

export function base64UrlEncode(input: Buffer | Uint8Array): string {
  return Buffer.from(input)
    .toString('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/g, '');
}

export function createPkcePair(): { codeVerifier: string; codeChallenge: string } {
  const codeVerifier = base64UrlEncode(randomBytes(32));
  const digest = createHash('sha256').update(codeVerifier, 'ascii').digest();
  const codeChallenge = base64UrlEncode(digest);
  return { codeVerifier, codeChallenge };
}

export function constantTimeStringEqual(a: string, b: string): boolean {
  const aBuf = Buffer.from(a, 'utf8');
  const bBuf = Buffer.from(b, 'utf8');
  if (aBuf.length !== bBuf.length) {
    return false;
  }
  return timingSafeEqual(aBuf, bBuf);
}

export function parseWwwAuthenticate(header: string | null | undefined): {
  resourceMetadata?: string;
  scope?: string;
} {
  if (!header) return {};
  const resourceMetadataMatch = header.match(/resource_metadata="([^"]+)"/i);
  const scopeMatch = header.match(/scope="([^"]+)"/i);
  return {
    resourceMetadata: resourceMetadataMatch?.[1],
    scope: scopeMatch?.[1],
  };
}

export async function loadStoredTokens(
  tokenPath: string = getDefaultTokenPath(),
): Promise<StoredOAuthTokens | null> {
  try {
    const raw = await readFile(tokenPath, 'utf8');
    const parsed = JSON.parse(raw) as Partial<StoredOAuthTokens>;
    if (!parsed || typeof parsed.access_token !== 'string' || !parsed.access_token) {
      return null;
    }
    return {
      access_token: parsed.access_token,
      token_type: parsed.token_type || 'Bearer',
      expires_at: typeof parsed.expires_at === 'number' ? parsed.expires_at : 0,
      refresh_token: typeof parsed.refresh_token === 'string' ? parsed.refresh_token : undefined,
      refresh_expires_at:
        typeof parsed.refresh_expires_at === 'number' ? parsed.refresh_expires_at : undefined,
      scope: typeof parsed.scope === 'string' ? parsed.scope : undefined,
      resource: typeof parsed.resource === 'string' ? parsed.resource : DEFAULT_MCP_URL,
      client_id: typeof parsed.client_id === 'string' ? parsed.client_id : '',
      token_endpoint: typeof parsed.token_endpoint === 'string' ? parsed.token_endpoint : '',
      authorization_server:
        typeof parsed.authorization_server === 'string' ? parsed.authorization_server : undefined,
    };
  } catch {
    return null;
  }
}

export async function saveStoredTokens(
  tokens: StoredOAuthTokens,
  tokenPath: string = getDefaultTokenPath(),
): Promise<void> {
  const dir = path.dirname(tokenPath);
  await mkdir(dir, { recursive: true, mode: 0o700 });
  try {
    await chmod(dir, 0o700);
  } catch {
    // Best-effort permission tightening on non-POSIX filesystems
  }
  await writeFile(tokenPath, `${JSON.stringify(tokens, null, 2)}\n`, {
    encoding: 'utf8',
    mode: 0o600,
  });
  await chmod(tokenPath, 0o600);
}

function tryOpenBrowser(url: string): void {
  try {
    let child;
    if (process.platform === 'darwin') {
      child = spawn('open', [url], { detached: true, stdio: 'ignore' });
    } else if (process.platform === 'win32') {
      child = spawn('cmd', ['/c', 'start', '', url], { detached: true, stdio: 'ignore' });
    } else {
      child = spawn('xdg-open', [url], { detached: true, stdio: 'ignore' });
    }
    child.on('error', () => {
      // Non-fatal in headless containers without xdg-open; URL is printed to stderr.
    });
    child.unref();
  } catch {
    // Non-fatal: the URL is always printed to stderr
  }
}

export async function discoverOAuthMetadata(opts: {
  mcpUrl: string;
  wwwAuthenticate?: string | null;
  fetchImpl: typeof fetch;
  httpTimeoutMs: number;
}): Promise<{
  resource: string;
  authorizationServer: string;
  asMetadata: AuthorizationServerMetadata;
  defaultScope: string;
}> {
  const mcpOrigin = new URL(opts.mcpUrl).origin;
  const challenge = parseWwwAuthenticate(opts.wwwAuthenticate);
  const prmUrl =
    challenge.resourceMetadata || `${mcpOrigin}/.well-known/oauth-protected-resource`;

  let prm: ProtectedResourceMetadata = {};
  try {
    const prmRes = await opts.fetchImpl(prmUrl, {
      method: 'GET',
      headers: { Accept: 'application/json' },
      signal: AbortSignal.timeout(opts.httpTimeoutMs),
    });
    if (prmRes.ok) {
      prm = (await prmRes.json()) as ProtectedResourceMetadata;
    }
  } catch {
    // Fall back to MCP origin metadata
  }

  const resource = prm.resource || opts.mcpUrl;
  const authorizationServer =
    (Array.isArray(prm.authorization_servers) && prm.authorization_servers[0]) || mcpOrigin;
  const asOrigin = authorizationServer.replace(/\/$/, '');
  const asUrl = `${asOrigin}/.well-known/oauth-authorization-server`;

  const asRes = await opts.fetchImpl(asUrl, {
    method: 'GET',
    headers: { Accept: 'application/json' },
    signal: AbortSignal.timeout(opts.httpTimeoutMs),
  });
  if (!asRes.ok) {
    throw new Error(`OAuth authorization server metadata failed (${asRes.status}) at ${asUrl}`);
  }
  let asMetadata: AuthorizationServerMetadata;
  try {
    asMetadata = (await asRes.json()) as AuthorizationServerMetadata;
  } catch {
    throw new Error(`OAuth authorization server metadata returned invalid JSON at ${asUrl}`);
  }
  if (!asMetadata.authorization_endpoint || !asMetadata.token_endpoint) {
    throw new Error('OAuth authorization server metadata missing required endpoints');
  }

  const defaultScope =
    challenge.scope ||
    (Array.isArray(prm.scopes_supported) && prm.scopes_supported.includes('read')
      ? prm.scopes_supported.filter((s) => s === 'read' || s === 'write').join(' ') || 'read write'
      : 'read write');

  return { resource, authorizationServer: asOrigin, asMetadata, defaultScope };
}

export async function refreshOAuthToken(opts: {
  stored: StoredOAuthTokens;
  tokenPath?: string;
  fetchImpl?: typeof fetch;
  httpTimeoutMs?: number;
}): Promise<StoredOAuthTokens | null> {
  const { stored } = opts;
  if (!stored.refresh_token || !stored.token_endpoint || !stored.client_id) {
    return null;
  }

  const fetchImpl = opts.fetchImpl ?? fetch;
  const httpTimeoutMs = opts.httpTimeoutMs ?? DEFAULT_HTTP_TIMEOUT_MS;
  const body = new URLSearchParams({
    grant_type: 'refresh_token',
    refresh_token: stored.refresh_token,
    client_id: stored.client_id,
    resource: stored.resource || DEFAULT_MCP_URL,
  });

  const res = await fetchImpl(stored.token_endpoint, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/x-www-form-urlencoded',
      Accept: 'application/json',
    },
    body: body.toString(),
    signal: AbortSignal.timeout(httpTimeoutMs),
  });

  if (!res.ok) {
    return null;
  }

  let payload: {
    access_token?: string;
    token_type?: string;
    expires_in?: number;
    refresh_token?: string;
    scope?: string;
  };
  try {
    payload = (await res.json()) as typeof payload;
  } catch {
    return null;
  }
  if (!payload.access_token) {
    return null;
  }

  const now = Date.now();
  const expiresInSec = typeof payload.expires_in === 'number' ? payload.expires_in : 3600;
  const next: StoredOAuthTokens = {
    access_token: payload.access_token,
    token_type: payload.token_type || 'Bearer',
    expires_at: now + expiresInSec * 1000,
    refresh_token: payload.refresh_token || stored.refresh_token,
    refresh_expires_at: stored.refresh_expires_at,
    scope: payload.scope || stored.scope,
    resource: stored.resource || DEFAULT_MCP_URL,
    client_id: stored.client_id,
    token_endpoint: stored.token_endpoint,
    authorization_server: stored.authorization_server,
  };

  await saveStoredTokens(next, opts.tokenPath);
  return next;
}

function callbackHtml(title: string, message: string): string {
  return `<!doctype html>
<html lang="en">
<head><meta charset="utf-8"><title>${title}</title></head>
<body style="font-family:system-ui,-apple-system,sans-serif;max-width:460px;margin:64px auto;padding:24px;line-height:1.5">
  <h1 style="font-size:20px;margin:0 0 8px">${title}</h1>
  <p style="margin:0;color:#334155">${message}</p>
</body>
</html>`;
}

export async function runLoopbackOAuth(
  options: LoopbackOAuthOptions = {},
): Promise<StoredOAuthTokens> {
  const mcpUrl = options.mcpUrl || DEFAULT_MCP_URL;
  const fetchImpl = options.fetchImpl ?? fetch;
  const stderr = options.stderr ?? process.stderr;
  const timeoutMs = options.timeoutMs ?? DEFAULT_OAUTH_TIMEOUT_MS;
  const httpTimeoutMs = options.httpTimeoutMs ?? DEFAULT_HTTP_TIMEOUT_MS;
  const tokenPath = options.tokenPath ?? getDefaultTokenPath();

  const expectedState = base64UrlEncode(randomBytes(24));
  const { codeVerifier, codeChallenge } = createPkcePair();

  let settled = false;
  let resolveCallback!: (value: { code: string }) => void;
  let rejectCallback!: (reason: Error) => void;
  const callbackPromise = new Promise<{ code: string }>((resolve, reject) => {
    resolveCallback = resolve;
    rejectCallback = reject;
  });
  // Prevent transient unhandledRejection if callback arrives before await callbackPromise
  callbackPromise.catch(() => {});

  const settleResolve = (value: { code: string }) => {
    if (!settled) {
      settled = true;
      resolveCallback(value);
    }
  };
  const settleReject = (err: Error) => {
    if (!settled) {
      settled = true;
      rejectCallback(err);
    }
  };

  const server = http.createServer((req, res) => {
    let reqUrl: URL;
    try {
      reqUrl = new URL(req.url || '/', 'http://127.0.0.1');
    } catch {
      res.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Bad Request');
      return;
    }
    if (reqUrl.pathname !== '/callback') {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Not found');
      return;
    }

    const oauthError = reqUrl.searchParams.get('error');
    const oauthErrorDesc = reqUrl.searchParams.get('error_description');
    if (oauthError) {
      res.writeHead(400, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(
        callbackHtml(
          'Authorization Denied',
          'EasyFormSubmit authorization was declined or failed. Return to your terminal for details.',
        ),
      );
      settleReject(
        new Error(
          `OAuth authorization failed: ${oauthError}${oauthErrorDesc ? ` (${oauthErrorDesc})` : ''}`,
        ),
      );
      return;
    }

    const returnedState = reqUrl.searchParams.get('state') || '';
    if (!returnedState || !constantTimeStringEqual(returnedState, expectedState)) {
      res.writeHead(400, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(
        callbackHtml(
          'Invalid OAuth State',
          'The OAuth state parameter did not match. Please restart authentication.',
        ),
      );
      settleReject(new Error('OAuth callback state mismatch'));
      return;
    }

    const code = reqUrl.searchParams.get('code') || '';
    if (!code) {
      res.writeHead(400, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(
        callbackHtml('Missing Authorization Code', 'No authorization code was returned.'),
      );
      settleReject(new Error('OAuth callback missing authorization code'));
      return;
    }

    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(
      callbackHtml(
        'EasyFormSubmit Connected',
        'Authorization complete. You may close this browser tab and return to your AI client.',
      ),
    );
    settleResolve({ code });
  });

  let timeoutHandle: ReturnType<typeof setTimeout> | undefined;

  try {
    await new Promise<void>((resolve, reject) => {
      server.once('error', reject);
      server.listen(0, '127.0.0.1', () => {
        server.removeListener('error', reject);
        resolve();
      });
    });

    const address = server.address();
    if (!address || typeof address === 'string') {
      throw new Error('Failed to bind ephemeral loopback port on 127.0.0.1');
    }
    const redirectUri = `http://127.0.0.1:${address.port}/callback`;

    const { resource, authorizationServer, asMetadata, defaultScope } =
      await discoverOAuthMetadata({
        mcpUrl,
        wwwAuthenticate: options.wwwAuthenticate,
        fetchImpl,
        httpTimeoutMs,
      });

    if (!asMetadata.registration_endpoint) {
      throw new Error('OAuth authorization server does not expose a registration_endpoint');
    }

    const dcrRes = await fetchImpl(asMetadata.registration_endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: JSON.stringify({
        client_name: 'easyformsubmit-mcp CLI',
        redirect_uris: [redirectUri],
        grant_types: ['authorization_code', 'refresh_token'],
        response_types: ['code'],
        token_endpoint_auth_method: 'none',
        scope: defaultScope,
      }),
      signal: AbortSignal.timeout(httpTimeoutMs),
    });

    if (!dcrRes.ok) {
      throw new Error(`Dynamic client registration failed (${dcrRes.status})`);
    }
    let dcrData: { client_id?: string };
    try {
      dcrData = (await dcrRes.json()) as { client_id?: string };
    } catch {
      throw new Error('Dynamic client registration returned invalid JSON');
    }
    if (!dcrData.client_id) {
      throw new Error('Dynamic client registration response missing client_id');
    }
    const clientId = dcrData.client_id;

    const authUrl = new URL(asMetadata.authorization_endpoint);
    authUrl.searchParams.set('response_type', 'code');
    authUrl.searchParams.set('client_id', clientId);
    authUrl.searchParams.set('redirect_uri', redirectUri);
    authUrl.searchParams.set('code_challenge', codeChallenge);
    authUrl.searchParams.set('code_challenge_method', 'S256');
    authUrl.searchParams.set('state', expectedState);
    authUrl.searchParams.set('scope', defaultScope);
    authUrl.searchParams.set('resource', resource);

    const authUrlString = authUrl.toString();
    stderr.write(
      `[easyformsubmit-mcp] Authorization required. Open this URL in your browser:\n${authUrlString}\n`,
    );

    if (options.onAuthorizeUrl) {
      await options.onAuthorizeUrl(authUrlString);
    }
    if (options.openBrowser !== false) {
      tryOpenBrowser(authUrlString);
    }

    timeoutHandle = setTimeout(() => {
      settleReject(new Error(`OAuth loopback callback timed out after ${timeoutMs}ms`));
    }, timeoutMs);
    timeoutHandle.unref?.();

    const { code } = await callbackPromise;

    const tokenBody = new URLSearchParams({
      grant_type: 'authorization_code',
      code,
      redirect_uri: redirectUri,
      client_id: clientId,
      code_verifier: codeVerifier,
      resource,
    });

    const tokenRes = await fetchImpl(asMetadata.token_endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        Accept: 'application/json',
      },
      body: tokenBody.toString(),
      signal: AbortSignal.timeout(httpTimeoutMs),
    });

    if (!tokenRes.ok) {
      throw new Error(`OAuth token exchange failed (${tokenRes.status})`);
    }

    let tokenPayload: {
      access_token?: string;
      token_type?: string;
      expires_in?: number;
      refresh_token?: string;
      scope?: string;
    };
    try {
      tokenPayload = (await tokenRes.json()) as typeof tokenPayload;
    } catch {
      throw new Error('OAuth token response returned invalid JSON');
    }
    if (!tokenPayload.access_token) {
      throw new Error('OAuth token response missing access_token');
    }

    const now = Date.now();
    const expiresInSec =
      typeof tokenPayload.expires_in === 'number' ? tokenPayload.expires_in : 3600;
    const stored: StoredOAuthTokens = {
      access_token: tokenPayload.access_token,
      token_type: tokenPayload.token_type || 'Bearer',
      expires_at: now + expiresInSec * 1000,
      refresh_token: tokenPayload.refresh_token,
      refresh_expires_at: tokenPayload.refresh_token ? now + 30 * 86_400_000 : undefined,
      scope: tokenPayload.scope || defaultScope,
      resource,
      client_id: clientId,
      token_endpoint: asMetadata.token_endpoint,
      authorization_server: authorizationServer,
    };

    await saveStoredTokens(stored, tokenPath);
    stderr.write(`[easyformsubmit-mcp] OAuth tokens saved to ${tokenPath}\n`);
    return stored;
  } finally {
    if (timeoutHandle) {
      clearTimeout(timeoutHandle);
    }
    server.closeAllConnections?.();
    await new Promise<void>((resolve) => {
      if (!server.listening) {
        resolve();
        return;
      }
      server.close(() => resolve());
    });
  }
}
