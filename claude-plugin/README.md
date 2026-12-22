# EasyFormSubmit

EasyFormSubmit is a free serverless form backend and contact form API built for websites, apps, and AI agents. Connect Claude to your EasyFormSubmit account over OAuth 2.1 to create and manage HTML, React, Next.js, Astro, and Vue contact forms, block spam, triage inbox leads, and configure outbound integrations.

- **Remote MCP Endpoint:** `https://easyformsubmit.com/mcp` (Streamable HTTP)
- **Authentication:** OAuth 2.1 (`S256` PKCE with passwordless email sign-in). Manage or revoke access anytime under **Account Settings -> Connected AI Apps** in the EasyFormSubmit dashboard.
- **Free Tier:** `300` monthly submissions, unlimited forms, 1 recipient per form, 1 integration per form, 30-day inbox history, and free Cloudflare Turnstile, hCaptcha, and reCAPTCHA support. Blocked spam never counts against your monthly quota.
- **Privacy & Cookies:** Zero tracking or advertising cookies on visitor forms, hosted forms, and embed widgets. Zero AI training on form submissions.

## What You Can Do

- **Build forms fast:** Create contact, waitlist, feedback, and lead capture form endpoints and generate ready-to-paste HTML, React, Next.js, Astro, Vue, or Tailwind snippets with spam protection.
- **Triage submissions:** Search, filter, star, tag, archive, and review inbox submissions, mark or restore spam, view form analytics, and export CSV or JSON reports.
- **Connect integrations:** Configure webhooks, Slack, Discord, Telegram, Resend, HubSpot, Notion, Google Sheets, and more (83 integrations), inspect delivery logs, and migrate from Formspree, Web3Forms, FormBold, Formcarry, or Netlify Forms.
- **Use guided workflows:** Includes 3 built-in MCP workflow prompts (`create-contact-form`, `triage-unread-leads`, `migrate-form-backend`) and the portable `easyformsubmit` implementation skill.

## 24 Scoped MCP Tools

All 24 tools declare MCP annotations (`readOnlyHint`, `destructiveHint`, `idempotentHint`, `openWorldHint`) and scoped OAuth 2.1 permissions:

| Scope | Tools |
| :--- | :--- |
| **`read` (12 tools)** | `list_forms`, `get_form`, `get_form_analytics`, `list_submissions`, `get_submission`, `search_submissions`, `export_submissions`, `list_integrations`, `list_delivery_logs`, `list_workflows`, `generate_form_snippet`, `get_account_usage` |
| **`write` (10 tools)** | `create_form`, `update_form`, `update_form_schema`, `update_submission_status`, `mark_submission_spam`, `bulk_update_submissions`, `configure_integration`, `test_integration`, `replay_webhook`, `test_submission` |
| **`admin` (2 tools)** | `delete_form`, `delete_submission` |

## What Actions This Plugin Can Send, Modify, or Permanently Delete

- **Send external requests and messages:** `test_integration` sends live HTTP test payloads to your configured webhooks, Slack, Discord, Telegram, or third-party endpoints; `replay_webhook` re-sends previously logged webhook deliveries; `test_submission` defaults to `dry_run: true` (no sends or writes) but can send live submissions, notification emails, and webhooks when `dry_run: false`.
- **Modify forms, integrations, and submissions:** `create_form`, `update_form`, `update_form_schema`, `configure_integration` (enable, update, or disconnect integrations), `update_submission_status`, `mark_submission_spam`, and `bulk_update_submissions`.
- **Permanently delete data (requires `admin` OAuth scope):** `delete_form` permanently deletes a form and all its submissions, attachments, delivery logs, and integrations; `delete_submission` permanently deletes a submission and its attachments.

## Links & Support

- **Documentation:** [https://easyformsubmit.com/mcp-server](https://easyformsubmit.com/mcp-server)
- **Privacy Policy:** [https://easyformsubmit.com/privacy](https://easyformsubmit.com/privacy)
- **Support:** `support@easyformsubmit.com`
- **Source Repository:** [https://github.com/FoundryOneLLC/EasyFormSubmit-mcp](https://github.com/FoundryOneLLC/EasyFormSubmit-mcp)
- **License:** MIT (`LICENSE`)
