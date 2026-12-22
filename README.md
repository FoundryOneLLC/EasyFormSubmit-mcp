# EasyFormSubmit MCP (`easyformsubmit-mcp`)

[![Glama MCP Server](https://glama.ai/mcp/servers/FoundryOneLLC/EasyFormSubmit-mcp/badge)](https://glama.ai/mcp/servers/FoundryOneLLC/EasyFormSubmit-mcp)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)

> **Inspect & Verify on Glama:** View our [Glama MCP Server listing](https://glama.ai/mcp/servers/FoundryOneLLC/EasyFormSubmit-mcp) or [Glama Connector](https://glama.ai/mcp/connectors/com.easyformsubmit/easyformsubmit) to browse all 24 tools, check the quality score, and test live with [Glama MCP Inspector](https://glama.ai/mcp/inspector).

Official MIT-licensed companion repository, stdio-to-Streamable-HTTP MCP proxy, and portable agent skill for **[EasyFormSubmit](https://easyformsubmit.com/mcp-server)** (`https://easyformsubmit.com/mcp`).

- **Free Tier:** `300` submissions/month, unlimited forms, 1 recipient/form, 1 integration/form, 30-day inbox, free Cloudflare Turnstile / hCaptcha / reCAPTCHA, **24 scoped MCP tools**, and **3 MCP workflow prompts**.
- **Canonical Endpoint:** `https://easyformsubmit.com/mcp` (Streamable HTTP `POST`; `GET /mcp` returns `405 Allow: POST, DELETE, OPTIONS`)
- **Authentication:** OAuth 2.1 (`S256` PKCE + CIMD + DCR + passwordless Email-OTP, supporting `none`, `client_secret_post`, and `client_secret_basic`) out of the box, or optional `EASYFORMSUBMIT_API_KEY` (`Bearer fb_live_...`).

---

## Quick Install

### Remote Streamable HTTP (Recommended)

- **Claude Web / Desktop:** Add Custom Connector `https://easyformsubmit.com/mcp`
- **Claude Code:**
  ```bash
  claude mcp add --transport http easyformsubmit https://easyformsubmit.com/mcp
  ```
  Or install as a Claude Plugin from this marketplace:
  ```text
  /plugin marketplace add FoundryOneLLC/easyformsubmit-mcp
  /plugin install easyformsubmit@easyformsubmit-marketplace
  ```
- **Codex:**
  ```bash
  codex mcp add easyformsubmit --url https://easyformsubmit.com/mcp
  ```
- **Gemini CLI Extension:**
  ```bash
  gemini extensions install https://github.com/FoundryOneLLC/easyformsubmit-mcp
  ```
- **Skills (`skills.sh`):**
  ```bash
  npx skills add FoundryOneLLC/easyformsubmit-mcp
  ```

### Local Stdio Bridge (`npx -y easyformsubmit-mcp`)

For MCP clients that require a local `stdio` command:

```json
{
  "mcpServers": {
    "easyformsubmit": {
      "command": "npx",
      "args": ["-y", "easyformsubmit-mcp"]
    }
  }
}
```

#### Authentication Options

1. **Interactive OAuth 2.1 (Default when `EASYFORMSUBMIT_API_KEY` is unset):**
   On the first `POST /mcp` call (`initialize`, `tools/list`, `prompts/list`, or `tools/call` — which return `401 WWW-Authenticate` pointing to `/.well-known/oauth-protected-resource/mcp` when unauthenticated), `easyformsubmit-mcp` discovers the protected resource metadata, registers an ephemeral loopback client (`POST /oauth/register`), runs an `S256` PKCE browser flow on `http://127.0.0.1:<port>/callback`, and saves tokens with `0600` permissions to `~/.easyformsubmit/tokens.json` with automatic refresh-token rotation. Connected OAuth clients can be inspected and revoked anytime under **Connected AI Apps** in the EasyFormSubmit dashboard (`GET` / `DELETE /api/dashboard/oauth-connections`).
2. **Headless / CI API Key (`EASYFORMSUBMIT_API_KEY`):**
   Pass an optional scoped `fb_live_...` key from `https://easyformsubmit.com/app/mcp`:
   ```json
   {
     "mcpServers": {
       "easyformsubmit": {
         "command": "npx",
         "args": ["-y", "easyformsubmit-mcp"],
         "env": {
           "EASYFORMSUBMIT_API_KEY": "fb_live_your_key_here"
         }
       }
     }
   }
   ```

---

## 24 Scoped MCP Tools

All 24 tools declare MCP `title`, `annotations` (`readOnlyHint`, `destructiveHint`, `idempotentHint`, `openWorldHint`), and structured `outputSchema`:

| Scope | Tools |
| :--- | :--- |
| **`read` (12 tools)** | `list_forms`, `get_form`, `get_form_analytics`, `list_submissions`, `get_submission`, `search_submissions`, `export_submissions`, `list_integrations`, `list_delivery_logs`, `list_workflows`, `generate_form_snippet`, `get_account_usage` |
| **`write` (10 tools)** | `create_form`, `update_form`, `update_form_schema`, `update_submission_status`, `mark_submission_spam`, `bulk_update_submissions`, `configure_integration`, `test_integration`, `replay_webhook`, `test_submission` |
| **`admin` (2 tools)** | `delete_form`, `delete_submission` |

### What Actions This Plugin Can Send, Modify, or Permanently Delete

- **Send external requests and messages:** `test_integration` sends live HTTP test payloads to your configured webhooks, Slack, Discord, Telegram, or third-party endpoints; `replay_webhook` re-sends previously logged webhook deliveries; `test_submission` defaults to `dry_run: true` (no sends or writes) but can send live submissions, notification emails, and webhooks when `dry_run: false`.
- **Modify forms, integrations, and submissions:** `create_form`, `update_form`, `update_form_schema`, `configure_integration` (enable, update, or disconnect integrations), `update_submission_status`, `mark_submission_spam`, and `bulk_update_submissions`.
- **Permanently delete data (requires `admin` OAuth scope):** `delete_form` permanently deletes a form and all its submissions, attachments, delivery logs, and integrations; `delete_submission` permanently deletes a submission and its attachments.

- **Optional `recipient_email` on `create_form`:** `create_form` requires only `name`; `recipient_email` is optional and defaults to the authenticated account email.
- **MCP Prompts (`prompts/list`, `prompts/get`):** Includes 3 built-in workflow prompts (`create-contact-form`, `triage-unread-leads`, `migrate-form-backend`) alongside the exact 24 tools.
- **Auth & Discovery:** `initialize`, `tools/list`, `resources/list`, `prompts/list`, `prompts/get`, `tools/call`, and `easyformsubmit://forms` require OAuth 2.1 (`Bearer` access token) or API key (`Bearer fb_live_...`) authentication (`401` with `WWW-Authenticate` to `/.well-known/oauth-protected-resource/mcp` when unauthenticated). Unauthenticated public discovery is served at `GET /.well-known/mcp/server-card.json` and `GET /.well-known/mcp.json` (and static documentation resources `easyformsubmit://docs/quickstart`, `easyformsubmit://docs/options`).
- **Connected AI Apps Revocation:** Inspect active OAuth grants and revoke access anytime in the dashboard under **Account Settings -> Connected AI Apps** (`GET` / `DELETE /api/dashboard/oauth-connections`).

---

## Repository Structure

- `.claude-plugin/` — Claude Plugin (`plugin.json`) & self-hosted marketplace (`marketplace.json`)
- `.grok-plugin/` — xAI Grok Build plugin catalog metadata
- `.mcp.json` — Remote Streamable HTTP server definition
- `bin/cli.mjs` & `src/` — Stdio-to-Streamable-HTTP MCP proxy & OAuth 2.1 `S256` PKCE loopback helper
- `skills/easyformsubmit/SKILL.md` — Portable skill for Claude, Codex, Cursor, Gemini CLI, and OpenClaw
- `server.json` — Official MCP Registry manifest (`com.easyformsubmit/easyformsubmit`)
- `glama.json` — Glama server ownership verification
- `smithery.yaml` — Smithery manifest
- `gemini-extension.json` & `GEMINI.md` — Gemini CLI Extension manifest & context

## Security & License

MIT Licensed (`LICENSE`). See `SECURITY.md` for vulnerability reporting (`security@easyformsubmit.com`) and secret isolation guarantees.
