# Security Policy

## Reporting a Vulnerability

If you discover a security issue in `easyformsubmit-mcp` or the EasyFormSubmit MCP service (`https://easyformsubmit.com/mcp`), please report it privately to:

- **Email:** `security@easyformsubmit.com`

Please include steps to reproduce, the affected component/version, and any relevant logs (with tokens redacted). We aim to acknowledge reports within 48 hours.

## Repository Scope & Secret Isolation

This repository (`FoundryOneLLC/easyformsubmit-mcp`) contains **only** the public MIT-licensed stdio-to-Streamable-HTTP MCP proxy, OAuth 2.1 `S256` PKCE loopback helper, portable agent skill (`SKILL.md`), and open-source registry manifests.

- Zero SaaS backend code, D1/R2/Wrangler configs, or service secrets reside in this repository.
- OAuth 2.1 tokens obtained locally via `oauth-loopback.ts` are stored strictly on the user's machine at `~/.easyformsubmit/tokens.json` with `0600` file permissions inside a `0700` directory.
- Optional API key authentication reads `EASYFORMSUBMIT_API_KEY` from the local environment and never logs credentials to `stdout` or `stderr`.
