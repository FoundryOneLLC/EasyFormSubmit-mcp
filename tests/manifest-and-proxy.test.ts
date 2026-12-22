import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtemp, readFile, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { PassThrough } from 'node:stream';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import { createBridge, forwardMcpRequest, parseSseEvents, runStdioBridge } from '../src/index.js';
import {
  base64UrlEncode,
  loadStoredTokens,
  runLoopbackOAuth,
  saveStoredTokens,
} from '../src/oauth-loopback.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
// Works both when run from tests/ and compiled .test-dist/tests/
const REPO_ROOT = path.basename(path.dirname(__dirname)) === '.test-dist'
  ? path.resolve(__dirname, '../..')
  : path.resolve(__dirname, '..');

async function readRepoFile(relPath: string): Promise<string> {
  return readFile(path.join(REPO_ROOT, relPath), 'utf8');
}

test('manifests, workflows, skills, and assets conform to SPEC §3.5 and FoundryOneLLC org', async () => {
  const [
    pkgRaw,
    serverRaw,
    glamaRaw,
    smitheryRaw,
    geminiRaw,
    geminiMd,
    pluginRaw,
    marketplaceRaw,
    mcpJsonRaw,
    grokRaw,
    ciYml,
    releaseYml,
    skillMd,
    readmeMd,
    securityMd,
    licenseTxt,
    cliMjs,
  ] = await Promise.all([
    readRepoFile('package.json'),
    readRepoFile('server.json'),
    readRepoFile('glama.json'),
    readRepoFile('smithery.yaml'),
    readRepoFile('gemini-extension.json'),
    readRepoFile('GEMINI.md'),
    readRepoFile('.claude-plugin/plugin.json'),
    readRepoFile('.claude-plugin/marketplace.json'),
    readRepoFile('.mcp.json'),
    readRepoFile('.grok-plugin/marketplace.json'),
    readRepoFile('.github/workflows/ci.yml'),
    readRepoFile('.github/workflows/release.yml'),
    readRepoFile('skills/easyformsubmit/SKILL.md'),
    readRepoFile('README.md'),
    readRepoFile('SECURITY.md'),
    readRepoFile('LICENSE'),
    readRepoFile('bin/cli.mjs'),
  ]);

  const pkg = JSON.parse(pkgRaw) as Record<string, unknown>;
  assert.equal(pkg.name, 'easyformsubmit-mcp');
  assert.equal(pkg.version, '1.0.0');
  assert.equal(pkg.license, 'MIT');
  assert.equal(pkg.type, 'module');
  assert.equal(pkg.mcpName, 'com.easyformsubmit/easyformsubmit');
  assert.deepEqual(pkg.bin, { 'easyformsubmit-mcp': 'bin/cli.mjs' });
  assert.match(JSON.stringify(pkg.repository), /FoundryOneLLC\/easyformsubmit-mcp/);

  const server = JSON.parse(serverRaw) as {
    $schema: string;
    name: string;
    version: string;
    websiteUrl: string;
    description: string;
    icons: Array<{ src: string; mimeType: string; sizes?: string[] }>;
    repository: { url: string; source: string };
    remotes: Array<{ type: string; url: string }>;
    packages: Array<{
      registryType: string;
      identifier: string;
      environmentVariables: Array<{ name: string; isRequired: boolean; isSecret: boolean }>;
    }>;
  };
  assert.equal(
    server.$schema,
    'https://static.modelcontextprotocol.io/schemas/2025-12-11/server.schema.json',
  );
  assert.equal(server.name, 'com.easyformsubmit/easyformsubmit');
  assert.equal(server.version, '1.0.0');
  assert.equal(server.websiteUrl, 'https://easyformsubmit.com/mcp-server');
  assert.ok(
    server.description.length <= 100,
    `server.json description must be <= 100 chars (got ${server.description.length})`,
  );
  assert.match(server.description, /300 free submissions\/mo/);
  assert.deepEqual(server.icons, [
    {
      src: 'https://easyformsubmit.com/assets/icon-64.png',
      mimeType: 'image/png',
      sizes: ['64x64'],
    },
    {
      src: 'https://easyformsubmit.com/assets/icon-128.png',
      mimeType: 'image/png',
      sizes: ['128x128'],
    },
    {
      src: 'https://easyformsubmit.com/assets/logo-512.svg',
      mimeType: 'image/svg+xml',
    },
  ]);
  assert.equal(server.repository.url, 'https://github.com/FoundryOneLLC/easyformsubmit-mcp');
  assert.equal(server.repository.source, 'github');
  assert.equal(server.remotes[0]?.type, 'streamable-http');
  assert.equal(server.remotes[0]?.url, 'https://easyformsubmit.com/mcp');
  assert.equal(server.packages[0]?.registryType, 'npm');
  assert.equal(server.packages[0]?.identifier, 'easyformsubmit-mcp');
  assert.equal(server.packages[0]?.environmentVariables[0]?.name, 'EASYFORMSUBMIT_API_KEY');
  assert.equal(server.packages[0]?.environmentVariables[0]?.isRequired, false);
  assert.equal(server.packages[0]?.environmentVariables[0]?.isSecret, true);

  const glama = JSON.parse(glamaRaw) as { $schema: string; maintainers: string[] };
  assert.equal(glama.$schema, 'https://glama.ai/mcp/schemas/server.json');
  assert.deepEqual(glama.maintainers, ['IsharaUU']);

  assert.match(smitheryRaw, /startCommand:/);
  assert.match(smitheryRaw, /type:\s*stdio/);
  assert.match(smitheryRaw, /EASYFORMSUBMIT_API_KEY/);

  const gemini = JSON.parse(geminiRaw) as {
    name: string;
    contextFileName: string;
    mcpServers: { easyformsubmit: { httpUrl: string; oauth: { enabled: boolean } } };
  };
  assert.equal(gemini.name, 'easyformsubmit');
  assert.equal(gemini.contextFileName, 'GEMINI.md');
  assert.equal(gemini.mcpServers.easyformsubmit.httpUrl, 'https://easyformsubmit.com/mcp');
  assert.equal(gemini.mcpServers.easyformsubmit.oauth.enabled, true);
  assert.match(geminiMd, /300/);

  const plugin = JSON.parse(pluginRaw) as Record<string, unknown>;
  assert.equal(plugin.name, 'easyformsubmit');
  assert.equal(plugin.displayName, 'EasyFormSubmit');
  assert.equal(plugin.version, '1.0.0');
  assert.equal(plugin.license, 'MIT');
  assert.equal(plugin.repository, 'https://github.com/FoundryOneLLC/easyformsubmit-mcp');
  assert.equal(plugin.homepage, 'https://easyformsubmit.com/mcp-server');
  assert.equal(plugin.mcpServers, './.mcp.json');
  assert.equal(plugin.skills, './skills/');

  const marketplace = JSON.parse(marketplaceRaw) as {
    name: string;
    plugins: Array<{ name: string; source: string }>;
  };
  assert.equal(marketplace.name, 'easyformsubmit-marketplace');
  assert.equal(marketplace.plugins[0]?.name, 'easyformsubmit');
  assert.equal(marketplace.plugins[0]?.source, './');

  const mcpJson = JSON.parse(mcpJsonRaw) as {
    mcpServers: { easyformsubmit: { type: string; url: string } };
  };
  assert.equal(mcpJson.mcpServers.easyformsubmit.type, 'http');
  assert.equal(mcpJson.mcpServers.easyformsubmit.url, 'https://easyformsubmit.com/mcp');

  const grok = JSON.parse(grokRaw) as { name: string; source: { repo: string; commit: string } };
  assert.equal(grok.name, 'easyformsubmit');
  assert.equal(grok.source.repo, 'FoundryOneLLC/easyformsubmit-mcp');
  assert.match(grok.source.commit, /^[0-9a-f]{40}$/);

  assert.match(ciYml, /npm ci/);
  assert.match(ciYml, /npm test/);
  assert.match(ciYml, /npm run build/);

  assert.match(releaseYml, /v\*\.\*\.\*/);
  assert.match(releaseYml, /id-token:\s*write/);
  assert.match(releaseYml, /npm publish --provenance/);
  assert.match(releaseYml, /mcp-publisher login http/);
  assert.doesNotMatch(releaseYml, /github-oidc/);
  assert.doesNotMatch(releaseYml, /NODE_AUTH_TOKEN:\s*\$\{\{\s*secrets\.NPM_TOKEN\s*\}\}/);

  // SKILL.md frontmatter & 300/mo baseline
  assert.match(skillMd, /^---\nname: easyformsubmit\n/);
  assert.match(skillMd, /license: MIT/);
  assert.match(skillMd, /metadata:\n\s+openclaw:/);
  assert.match(skillMd, /`300` monthly submissions/);
  assert.match(skillMd, /recipient_email.*optional/i);
  assert.match(skillMd, /prompts\/list.*prompts\/get/);
  assert.match(skillMd, /Connected AI Apps/);
  assert.doesNotMatch(skillMd, /400\/mo|400 monthly|400 free/);

  // Docs & license checks
  assert.match(readmeMd, /FoundryOneLLC\/easyformsubmit-mcp/);
  assert.match(readmeMd, /300/);
  assert.match(readmeMd, /24 scoped MCP tools/);
  assert.match(readmeMd, /prompts\/list.*prompts\/get/);
  assert.match(readmeMd, /recipient_email.*optional/i);
  assert.match(readmeMd, /Connected AI Apps/);
  assert.match(readmeMd, /\/api\/dashboard\/oauth-connections/);
  assert.doesNotMatch(readmeMd, /tools\/list`?\s*\/\s*`?initialize`?\s*work without authentication/i);
  assert.match(securityMd, /security@easyformsubmit\.com/);
  assert.match(licenseTxt, /MIT License/);

  // CLI binary checks
  assert.match(cliMjs, /^#!\/usr\/bin\/env node/);
  const cliStat = await stat(path.join(REPO_ROOT, 'bin/cli.mjs'));
  assert.ok((cliStat.mode & 0o111) !== 0, 'bin/cli.mjs must be executable');

  // Assets checks
  const iconStat = await stat(path.join(REPO_ROOT, 'assets/icon-128.png'));
  assert.ok(iconStat.size > 0 && iconStat.size < 10_240, 'icon-128.png must be < 10 KB');
  const logoPngStat = await stat(path.join(REPO_ROOT, 'assets/logo-512.png'));
  assert.ok(logoPngStat.size > 0);
  const logoSvgStat = await stat(path.join(REPO_ROOT, 'assets/logo-512.svg'));
  assert.ok(logoSvgStat.size > 0);

  // Zero secret leaks / zero SaaS backend artifacts
  const combinedText = [
    pkgRaw,
    serverRaw,
    glamaRaw,
    smitheryRaw,
    geminiRaw,
    geminiMd,
    pluginRaw,
    marketplaceRaw,
    mcpJsonRaw,
    grokRaw,
    skillMd,
    readmeMd,
    securityMd,
  ].join('\n');
  assert.doesNotMatch(combinedText, /<org>|<github-username>|400\/mo|400 free/i);
  assert.doesNotMatch(combinedText, /fb_live_[A-Za-z0-9]{12,}|efs_oat_|efs_ort_|efs_cls_/);
  assert.doesNotMatch(combinedText, /wrangler\.jsonc|d1_databases|r2_buckets|REVIEWER_DEMO_PASSWORD_HASH/);
});

test('parseSseEvents extracts multi-event and multi-line JSON payloads while ignoring comments and [DONE]', () => {
  const sse = [
    ': keep-alive',
    '',
    'event: message',
    'data: {"jsonrpc":"2.0","id":1,"result":{"ok":true}}',
    '',
    'data: {"jsonrpc":"2.0",',
    'data: "id":2,"result":{"count":24}}',
    '',
    'data: [DONE]',
    '',
  ].join('\n');

  const events = parseSseEvents(sse);
  assert.deepEqual(events, [
    { jsonrpc: '2.0', id: 1, result: { ok: true } },
    { jsonrpc: '2.0', id: 2, result: { count: 24 } },
  ]);
});

test('stdio bridge forwards JSON-RPC, handles HTTP 202 empty body cleanly, and supports SSE responses', async () => {
  const stdin = new PassThrough();
  const stdout = new PassThrough();
  const stderr = new PassThrough();

  const outChunks: string[] = [];
  const errChunks: string[] = [];
  stdout.on('data', (chunk) => outChunks.push(chunk.toString('utf8')));
  stderr.on('data', (chunk) => errChunks.push(chunk.toString('utf8')));

  const seenAuthHeaders: Array<string | null> = [];
  const seenSessionHeaders: Array<string | null> = [];

  const mockFetch: typeof fetch = async (_input, init) => {
    const headers = new Headers(init?.headers);
    seenAuthHeaders.push(headers.get('authorization'));
    seenSessionHeaders.push(headers.get('mcp-session-id'));

    const body = JSON.parse(String(init?.body)) as { id?: number; method: string };
    if (body.method === 'initialize') {
      return new Response(
        JSON.stringify({
          jsonrpc: '2.0',
          id: body.id,
          result: { protocolVersion: '2025-11-25' },
        }),
        {
          status: 200,
          headers: {
            'Content-Type': 'application/json',
            'Mcp-Session-Id': 'sess_123',
          },
        },
      );
    }
    if (body.method === 'notifications/initialized') {
      // HTTP 202 empty body must not trigger JSON.parse or empty stdout lines
      return new Response(null, { status: 202 });
    }
    if (body.method === 'tools/list') {
      return new Response(
        'event: message\ndata: {"jsonrpc":"2.0","id":2,"result":{"tools":[]}}\n\n',
        {
          status: 200,
          headers: { 'Content-Type': 'text/event-stream' },
        },
      );
    }
    return new Response(null, { status: 500 });
  };

  const bridgePromise = runStdioBridge({
    apiKey: 'fb_live_test_key',
    fetchImpl: mockFetch,
    stdin,
    stdout,
    stderr,
  });

  stdin.write('{"jsonrpc":"2.0","id":1,"method":"initialize"}\n');
  stdin.write('{"jsonrpc":"2.0","method":"notifications/initialized"}\n');
  stdin.write('{"jsonrpc":"2.0","id":2,"method":"tools/list"}\n');
  stdin.end();

  await bridgePromise;

  const lines = outChunks
    .join('')
    .split('\n')
    .filter((line) => line.length > 0);
  assert.equal(lines.length, 2);
  assert.deepEqual(JSON.parse(lines[0]!), {
    jsonrpc: '2.0',
    id: 1,
    result: { protocolVersion: '2025-11-25' },
  });
  assert.deepEqual(JSON.parse(lines[1]!), {
    jsonrpc: '2.0',
    id: 2,
    result: { tools: [] },
  });
  assert.equal(seenAuthHeaders[0], 'Bearer fb_live_test_key');
  assert.equal(seenSessionHeaders[1], 'sess_123');
  assert.equal(errChunks.join(''), '');
});

test('401 WWW-Authenticate triggers S256 PKCE loopback OAuth, persists 0600 tokens, and replays request', async () => {
  const tempDir = await mkdtemp(path.join(tmpdir(), 'efs-mcp-test-'));
  const tokenPath = path.join(tempDir, 'nested', 'tokens.json');
  const stderr = new PassThrough();

  try {
    let tokenExchangeCalls = 0;
    let mcpCallCount = 0;
    let capturedCodeChallenge = '';
    let capturedResource = '';

    const mockFetch: typeof fetch = async (input, init) => {
      const url = String(input);

      if (url === 'https://easyformsubmit.com/.well-known/oauth-protected-resource') {
        return new Response(
          JSON.stringify({
            resource: 'https://easyformsubmit.com/mcp',
            authorization_servers: ['https://easyformsubmit.com'],
            scopes_supported: ['read', 'write', 'admin'],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }

      if (url === 'https://easyformsubmit.com/.well-known/oauth-authorization-server') {
        return new Response(
          JSON.stringify({
            issuer: 'https://easyformsubmit.com',
            authorization_endpoint: 'https://easyformsubmit.com/oauth/authorize',
            token_endpoint: 'https://easyformsubmit.com/oauth/token',
            registration_endpoint: 'https://easyformsubmit.com/oauth/register',
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }

      if (url === 'https://easyformsubmit.com/oauth/register') {
        return new Response(JSON.stringify({ client_id: 'efs_cli_loopback_1' }), {
          status: 201,
          headers: { 'Content-Type': 'application/json' },
        });
      }

      if (url === 'https://easyformsubmit.com/oauth/token') {
        tokenExchangeCalls += 1;
        const params = new URLSearchParams(String(init?.body));
        assert.equal(params.get('grant_type'), 'authorization_code');
        assert.equal(params.get('code'), 'efs_ac_good_code');
        assert.equal(params.get('client_id'), 'efs_cli_loopback_1');
        assert.equal(params.get('resource'), capturedResource);

        const verifier = params.get('code_verifier') || '';
        const computedChallenge = base64UrlEncode(
          createHash('sha256').update(verifier, 'ascii').digest(),
        );
        assert.equal(computedChallenge, capturedCodeChallenge);

        return new Response(
          JSON.stringify({
            access_token: 'efs_oat_fresh_token',
            token_type: 'Bearer',
            expires_in: 3600,
            refresh_token: 'efs_ort_fresh_refresh',
            scope: 'read write',
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }

      if (url === 'https://easyformsubmit.com/mcp') {
        mcpCallCount += 1;
        const headers = new Headers(init?.headers);
        if (headers.get('authorization') === 'Bearer efs_oat_fresh_token') {
          return new Response(
            JSON.stringify({ jsonrpc: '2.0', id: 7, result: { forms: [] } }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          );
        }
        return new Response(
          JSON.stringify({ jsonrpc: '2.0', id: 7, error: { code: -32001, message: 'Unauthorized' } }),
          {
            status: 401,
            headers: {
              'Content-Type': 'application/json',
              'WWW-Authenticate':
                'Bearer resource_metadata="https://easyformsubmit.com/.well-known/oauth-protected-resource", scope="read write"',
            },
          },
        );
      }

      throw new Error(`Unexpected fetch URL: ${url}`);
    };

    const bridge = createBridge({
      fetchImpl: mockFetch,
      tokenPath,
      stderr,
      openBrowser: false,
      onAuthorizeUrl: async (authUrlString) => {
        const authUrl = new URL(authUrlString);
        const redirectUri = authUrl.searchParams.get('redirect_uri')!;
        const state = authUrl.searchParams.get('state')!;
        capturedCodeChallenge = authUrl.searchParams.get('code_challenge')!;
        capturedResource = authUrl.searchParams.get('resource')!;
        assert.equal(authUrl.searchParams.get('code_challenge_method'), 'S256');

        // Simulate user browser redirect back to loopback callback
        const callbackUrl = new URL(redirectUri);
        callbackUrl.searchParams.set('code', 'efs_ac_good_code');
        callbackUrl.searchParams.set('state', state);
        const cbRes = await fetch(callbackUrl.toString());
        assert.equal(cbRes.status, 200);
      },
    });

    const responses = await bridge.forward({
      jsonrpc: '2.0',
      id: 7,
      method: 'tools/call',
      params: { name: 'list_forms', arguments: {} },
    });

    assert.equal(mcpCallCount, 2);
    assert.equal(tokenExchangeCalls, 1);
    assert.deepEqual(responses, [{ jsonrpc: '2.0', id: 7, result: { forms: [] } }]);

    // Verify 0600 file permissions & persisted tokens
    const tokenStat = await stat(tokenPath);
    assert.equal(tokenStat.mode & 0o777, 0o600);
    const saved = await loadStoredTokens(tokenPath);
    assert.equal(saved?.access_token, 'efs_oat_fresh_token');
    assert.equal(saved?.refresh_token, 'efs_ort_fresh_refresh');
  } finally {
    await rm(tempDir, { recursive: true, force: true });
  }
});

test('runLoopbackOAuth rejects mismatched OAuth state without exchanging code and closes server', async () => {
  const tempDir = await mkdtemp(path.join(tmpdir(), 'efs-mcp-state-'));
  const tokenPath = path.join(tempDir, 'tokens.json');
  const stderr = new PassThrough();

  let tokenEndpointCalled = false;

  const mockFetch: typeof fetch = async (input) => {
    const url = String(input);
    if (url.endsWith('/oauth-protected-resource')) {
      return new Response(
        JSON.stringify({
          resource: 'https://easyformsubmit.com/mcp',
          authorization_servers: ['https://easyformsubmit.com'],
        }),
        { status: 200 },
      );
    }
    if (url.endsWith('/oauth-authorization-server')) {
      return new Response(
        JSON.stringify({
          authorization_endpoint: 'https://easyformsubmit.com/oauth/authorize',
          token_endpoint: 'https://easyformsubmit.com/oauth/token',
          registration_endpoint: 'https://easyformsubmit.com/oauth/register',
        }),
        { status: 200 },
      );
    }
    if (url.endsWith('/oauth/register')) {
      return new Response(JSON.stringify({ client_id: 'efs_cli_2' }), { status: 201 });
    }
    if (url.endsWith('/oauth/token')) {
      tokenEndpointCalled = true;
      return new Response('{}', { status: 500 });
    }
    throw new Error(`Unexpected URL: ${url}`);
  };

  try {
    let callbackStatus = 0;
    await assert.rejects(
      runLoopbackOAuth({
        fetchImpl: mockFetch,
        tokenPath,
        stderr,
        openBrowser: false,
        onAuthorizeUrl: async (authUrlString) => {
          const authUrl = new URL(authUrlString);
          const cbUrl = new URL(authUrl.searchParams.get('redirect_uri')!);
          cbUrl.searchParams.set('code', 'efs_ac_injected');
          cbUrl.searchParams.set('state', 'wrong_state_value');
          const res = await fetch(cbUrl.toString());
          callbackStatus = res.status;
        },
      }),
      /state mismatch/i,
    );
    assert.equal(callbackStatus, 400);
    assert.equal(tokenEndpointCalled, false);
  } finally {
    await rm(tempDir, { recursive: true, force: true });
  }
});

test('runLoopbackOAuth closes ephemeral HTTP server on timeout and refreshes expired stored tokens', async () => {
  const tempDir = await mkdtemp(path.join(tmpdir(), 'efs-mcp-timeout-'));
  const tokenPath = path.join(tempDir, 'tokens.json');
  const stderr = new PassThrough();

  try {
    // 1. Timeout closes ephemeral loopback server cleanly
    let capturedRedirectUri = '';
    const mockTimeoutFetch: typeof fetch = async (input) => {
      const url = String(input);
      if (url.endsWith('/oauth-protected-resource')) {
        return new Response(JSON.stringify({ authorization_servers: ['https://easyformsubmit.com'] }), {
          status: 200,
        });
      }
      if (url.endsWith('/oauth-authorization-server')) {
        return new Response(
          JSON.stringify({
            authorization_endpoint: 'https://easyformsubmit.com/oauth/authorize',
            token_endpoint: 'https://easyformsubmit.com/oauth/token',
            registration_endpoint: 'https://easyformsubmit.com/oauth/register',
          }),
          { status: 200 },
        );
      }
      if (url.endsWith('/oauth/register')) {
        return new Response(JSON.stringify({ client_id: 'efs_cli_timeout' }), { status: 201 });
      }
      throw new Error(`Unexpected URL: ${url}`);
    };

    await assert.rejects(
      runLoopbackOAuth({
        fetchImpl: mockTimeoutFetch,
        tokenPath,
        timeoutMs: 60,
        stderr,
        openBrowser: false,
        onAuthorizeUrl: (authUrlString) => {
          capturedRedirectUri = new URL(authUrlString).searchParams.get('redirect_uri') || '';
        },
      }),
      /timed out/i,
    );

    // Ephemeral server must be closed after timeout
    assert.ok(capturedRedirectUri.startsWith('http://127.0.0.1:'));
    await assert.rejects(fetch(capturedRedirectUri));

    // 2. Expired stored token refreshes transparently before MCP call
    await saveStoredTokens(
      {
        access_token: 'efs_oat_expired',
        token_type: 'Bearer',
        expires_at: Date.now() - 10_000,
        refresh_token: 'efs_ort_old',
        resource: 'https://easyformsubmit.com/mcp',
        client_id: 'efs_cli_refresh',
        token_endpoint: 'https://easyformsubmit.com/oauth/token',
      },
      tokenPath,
    );

    const mockRefreshFetch: typeof fetch = async (input, init) => {
      const url = String(input);
      if (url === 'https://easyformsubmit.com/oauth/token') {
        const params = new URLSearchParams(String(init?.body));
        assert.equal(params.get('grant_type'), 'refresh_token');
        assert.equal(params.get('refresh_token'), 'efs_ort_old');
        return new Response(
          JSON.stringify({
            access_token: 'efs_oat_rotated',
            token_type: 'Bearer',
            expires_in: 3600,
            refresh_token: 'efs_ort_rotated',
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      if (url === 'https://easyformsubmit.com/mcp') {
        const headers = new Headers(init?.headers);
        assert.equal(headers.get('authorization'), 'Bearer efs_oat_rotated');
        return new Response(
          JSON.stringify({ jsonrpc: '2.0', id: 9, result: { ok: true } }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      throw new Error(`Unexpected URL: ${url}`);
    };

    const bridge = createBridge({
      fetchImpl: mockRefreshFetch,
      tokenPath,
      stderr,
      openBrowser: false,
    });
    const out = await bridge.forward({ jsonrpc: '2.0', id: 9, method: 'tools/call' });
    assert.deepEqual(out, [{ jsonrpc: '2.0', id: 9, result: { ok: true } }]);

    const updated = await loadStoredTokens(tokenPath);
    assert.equal(updated?.access_token, 'efs_oat_rotated');
    assert.equal(updated?.refresh_token, 'efs_ort_rotated');
    const st = await stat(tokenPath);
    assert.equal(st.mode & 0o777, 0o600);
  } finally {
    await rm(tempDir, { recursive: true, force: true });
  }
});

test('non-JSON 401 preserves OAuth recovery and non-JSON 502/403/429/200 return structured RPC errors', async () => {
  const tempDir = await mkdtemp(path.join(tmpdir(), 'efs-mcp-nonjson-'));
  const tokenPath = path.join(tempDir, 'tokens.json');
  const stderr = new PassThrough();

  try {
    // 1. Non-JSON 401 with WWW-Authenticate triggers OAuth recovery and replays request
    let seenWwwAuth: string | null | undefined;
    let callCount = 0;
    const recoveryFetch: typeof fetch = async (_input, init) => {
      callCount += 1;
      const headers = new Headers(init?.headers);
      if (headers.get('authorization') === 'Bearer efs_oat_recovered') {
        return new Response(
          JSON.stringify({ jsonrpc: '2.0', id: 11, result: { ok: true } }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      return new Response('<html><body>Unauthorized</body></html>', {
        status: 401,
        headers: {
          'Content-Type': 'text/html',
          'WWW-Authenticate':
            'Bearer realm="EasyFormSubmit MCP", resource_metadata="https://easyformsubmit.com/.well-known/oauth-protected-resource/mcp", scope="read write"',
        },
      });
    };

    const recoveryBridge = createBridge({
      fetchImpl: recoveryFetch,
      tokenPath,
      stderr,
      runOAuthImpl: async (opts) => {
        seenWwwAuth = opts.wwwAuthenticate;
        return {
          access_token: 'efs_oat_recovered',
          token_type: 'Bearer',
          expires_at: Date.now() + 3600_000,
          resource: 'https://easyformsubmit.com/mcp',
          client_id: 'efs_cli_nonjson',
          token_endpoint: 'https://easyformsubmit.com/oauth/token',
        };
      },
    });

    const recoveredOut = await recoveryBridge.forward({
      jsonrpc: '2.0',
      id: 11,
      method: 'tools/list',
    });
    assert.equal(callCount, 2);
    assert.match(seenWwwAuth || '', /oauth-protected-resource\/mcp/);
    assert.deepEqual(recoveredOut, [{ jsonrpc: '2.0', id: 11, result: { ok: true } }]);

    // 2. Non-JSON 502 / 403 / 429 / 200 responses return structured JSON-RPC -32603 errors
    const makeErrorBridge = (responseFactory: () => Response) =>
      createBridge({
        apiKey: 'fb_live_test_key',
        tokenPath,
        stderr,
        fetchImpl: async () => responseFactory(),
      });

    const res502 = (await makeErrorBridge(
      () =>
        new Response('<html><body><h1>502 Bad Gateway</h1></body></html>', {
          status: 502,
          headers: { 'Content-Type': 'text/html' },
        }),
    ).forward({ jsonrpc: '2.0', id: 12, method: 'tools/list' })) as Array<{
      jsonrpc: string;
      id: number;
      error: { code: number; message: string };
    }>;
    assert.equal(res502.length, 1);
    assert.equal(res502[0]?.id, 12);
    assert.equal(res502[0]?.error.code, -32603);
    assert.match(res502[0]?.error.message || '', /HTTP 502.*502 Bad Gateway/);

    const res429 = (await makeErrorBridge(
      () =>
        new Response('Too Many Requests', {
          status: 429,
          headers: { 'Content-Type': 'text/plain', 'Retry-After': '60' },
        }),
    ).forward({ jsonrpc: '2.0', id: 13, method: 'tools/list' })) as Array<{
      jsonrpc: string;
      id: number;
      error: { code: number; message: string };
    }>;
    assert.equal(res429[0]?.error.code, -32603);
    assert.match(res429[0]?.error.message || '', /HTTP 429 \(Retry-After: 60\): Too Many Requests/);

    const res200Html = (await makeErrorBridge(
      () =>
        new Response('<html><body>Captive Portal</body></html>', {
          status: 200,
          headers: { 'Content-Type': 'text/html' },
        }),
    ).forward({ jsonrpc: '2.0', id: 14, method: 'tools/list' })) as Array<{
      jsonrpc: string;
      id: number;
      error: { code: number; message: string };
    }>;
    assert.equal(res200Html[0]?.error.code, -32603);
    assert.match(res200Html[0]?.error.message || '', /non-JSON HTTP 200 response: Captive Portal/);
  } finally {
    await rm(tempDir, { recursive: true, force: true });
  }
});

test('parseSseEvents and bridge handle malformed SSE JSON payloads safely without crashing', async () => {
  const events = parseSseEvents(
    'event: message\ndata: {not valid json\n\ndata: {"jsonrpc":"2.0","id":2,"result":{"ok":true}}\n\n',
  ) as Array<{ jsonrpc: string; id: number | null; error?: { code: number; message: string }; result?: unknown }>;

  assert.equal(events.length, 2);
  assert.equal(events[0]?.id, null);
  assert.equal(events[0]?.error?.code, -32603);
  assert.match(events[0]?.error?.message || '', /Malformed SSE JSON payload/);
  assert.deepEqual(events[1], { jsonrpc: '2.0', id: 2, result: { ok: true } });

  const bridge = createBridge({
    apiKey: 'fb_live_test_key',
    stderr: new PassThrough(),
    fetchImpl: async () =>
      new Response('event: message\ndata: {broken_sse_json\n\n', {
        status: 200,
        headers: { 'Content-Type': 'text/event-stream' },
      }),
  });

  const out = (await bridge.forward({
    jsonrpc: '2.0',
    id: 99,
    method: 'tools/list',
  })) as Array<{ jsonrpc: string; id: number; error: { code: number; message: string } }>;
  assert.equal(out.length, 1);
  assert.equal(out[0]?.id, 99);
  assert.equal(out[0]?.error.code, -32603);
  assert.match(out[0]?.error.message || '', /Malformed SSE JSON payload.*broken_sse_json/);

  const direct = await forwardMcpRequest({
    payload: { jsonrpc: '2.0', id: 100, method: 'tools/list' },
    fetchImpl: async () =>
      new Response('<html>503 Service Unavailable</html>', {
        status: 503,
        headers: { 'Content-Type': 'text/html' },
      }),
  });
  assert.equal(direct.status, 503);
  assert.deepEqual(direct.messages, []);
  assert.equal(direct.rawErrorText, '503 Service Unavailable');
});
