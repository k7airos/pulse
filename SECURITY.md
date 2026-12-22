# Security policy

## Reporting a vulnerability

Please **do not open a public issue** for security problems. Use GitHub's private reporting:
**Security → Report a vulnerability** on this repository. Include the affected version, steps to reproduce and the impact you see.

You can expect an acknowledgement within a few days. Fixes are released as patch versions and noted in the [changelog](./CHANGELOG.md).

## Supported versions

Only the latest release receives fixes.

## Hardening checklist for operators

- Run behind HTTPS and set `PULSE_TRUST_PROXY=1` only when your reverse proxy overwrites `X-Forwarded-For` / `X-Forwarded-Proto`.
- Use a strong password (`>= 12` characters) for the admin account; browser sessions use `HttpOnly; SameSite=Lax` cookies (`Secure` over HTTPS) paired with per-session CSRF tokens.
- Keep root admin API keys out of version control; for scripts and AI agents (`MCP` or REST), mint site-scoped keys with the smallest scope that works (`collect`, `read`, or `admin`).
- Set `PULSE_WEBHOOK_ENC_KEY` (`>= 16` characters) if you store external channel webhook secrets and want encryption keys managed outside the data volume.
- Register each website's domain so browser collection is checked against its `Origin` (`Origin: null` is rejected).
- Pulse copies its database to `backups/` in the data directory every day and before an upgrade changes existing data. Keep copies on another machine too, and protect them like the database itself: they hold the same password and key hashes.
