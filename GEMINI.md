# EasyFormSubmit Gemini CLI Extension

Use the `easyformsubmit` MCP server (`https://easyformsubmit.com/mcp`) to provision form endpoints, generate HTML/React/Next.js/Astro snippets, inspect submissions, configure webhooks/integrations, and run dry-run test submissions.

## Verified Product Baseline

- **Free tier:** `300` monthly submissions, unlimited forms, 1 recipient per form, 1 integration/form, 30-day inbox, free Cloudflare Turnstile/hCaptcha/reCAPTCHA, and 24 scoped MCP tools.
- **Canonical URL:** `https://easyformsubmit.com` (never `www.easyformsubmit.com`).
- **Authentication:** OAuth 2.1 (`S256` PKCE + CIMD + DCR) out of the box, or optional `Bearer fb_live_...` API key.

## Recommended Workflow

1. **When authenticated via MCP:** Call `create_form` (`name`, optional `recipient_email` defaulting to your account email), then `generate_form_snippet`, then `test_submission` (`dry_run: true` by default), or invoke MCP Prompts (`prompts/list`, `prompts/get`: `create-contact-form`, `triage-unread-leads`, `migrate-form-backend`).
2. **Without MCP auth:** Direct the user to `https://easyformsubmit.com/claim?form=Contact%20Form&email=user@example.com` or `POST https://easyformsubmit.com/api/onboarding/quick-key` to create a sandboxed endpoint immediately.
3. **Form integration hygiene:**
   - Include a hidden `botcheck` honeypot checkbox (`style="display:none"`).
   - Add `Accept: application/json` for `fetch` AJAX forms.
   - Call `window.turnstile?.reset()` after SPA submissions when Turnstile is enabled.
   - Smoke-test JSON delivery safely against `https://easyformsubmit.com/s/fb_democont` before swapping in the user's `short_id`.
