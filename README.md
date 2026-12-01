# Bankapp

A private, Swedish-language web app (installable as a PWA) for viewing bank and credit card transactions fetched through [Enable Banking](https://enablebanking.com). See [`CONTEXT.md`](CONTEXT.md) for the domain language and [`docs/adr/`](docs/adr/) for key decisions.

The app is called **Bankapp** everywhere, including the Swedish UI (not "Bankappen").

## Layout

A pnpm workspace with three packages:

- `frontend`: Angular app (Tailwind CSS, Vitest)
- `backend`: NestJS API under `/api`, which also serves the built frontend in production (Vitest)
- `shared`: API types used by both, plus the category palette and icons the frontend uses. The backend may only `import type` from it, as it is not in the production image ([ADR 0016](docs/adr/0016-the-shared-package-stays-types-only.md))

## Development

Requires Node 22.22.3+ (see `.nvmrc`) and pnpm 12.

```bash
pnpm install
pnpm dev          # backend on :3000, frontend on https://localhost:4200 (proxies /api to the backend)
```

| Command          | What it does                                      |
| ---------------- | ------------------------------------------------- |
| `pnpm check`     | Lint, format check, type-check and all tests      |
| `pnpm test`      | Vitest in both apps                               |
| `pnpm typecheck` | TypeScript (including Angular templates)          |
| `pnpm lint`      | ESLint                                            |
| `pnpm format`    | Prettier                                          |
| `pnpm build`     | Production build of frontend and backend          |
| `pnpm start`     | Run the built backend, serving the built frontend |

## Configuration

The backend refuses to start unless all of these are set and valid. Locally, copy [`backend/.env.example`](backend/.env.example) to `backend/.env` and fill it in; the backend reads it on startup (it is git-ignored), and variables already set in the shell take precedence. Relative paths in it are resolved from `backend/`.

| Variable                          | Meaning                                                      |
| --------------------------------- | ------------------------------------------------------------ |
| `ENABLE_BANKING_APPLICATION_ID`   | Enable Banking application id (used as the JWT `kid`)        |
| `ENABLE_BANKING_PRIVATE_KEY_PATH` | Path of the application's RSA private key (PEM), readable    |
| `REDIRECT_URL`                    | Where Enable Banking sends the owner back after BankID       |
| `DATA_DIR`                        | Directory for the SQLite database (`bankapp.db`)             |
| `REPORTS_DIR`                     | Optional: where settlement reports (Excel) are saved         |
| `TIMEZONE`                        | IANA time zone for scheduled jobs, e.g. `Europe/Stockholm`   |
| `BANKAPP_USERNAME`                | The owner's username for logging in                          |
| `BANKAPP_PASSWORD_HASH`           | scrypt hash of the owner's password (see below)              |
| `OWNER_NAME`                      | Optional: what the app calls the owner (default _Jag_)       |
| `PARTNER_NAME`                    | Optional: what the app calls the partner (default _Partner_) |

**Settlement reports.** After every scheduled sync the app rewrites the previous calendar month's Excel report as `<REPORTS_DIR>/<yyyy>/<yyyy-MM> Avräkning <månad> <yyyy>.xlsx`, one file per month; an older month's report is downloaded on demand with _Ladda ner rapport_ on the Delat page, built fresh and not saved (ADR 0020). `REPORTS_DIR` defaults to `DATA_DIR/reports`, and the app refuses to start if it cannot be created or written. In Docker, mount a host folder there (the example compose file maps `./reports` to `/reports`): it must be writable by uid 1000 and should be kept private, as the reports hold personal data (ADR 0002).

**Login.** There is no registration: the one login comes from `BANKAPP_USERNAME` and `BANKAPP_PASSWORD_HASH`, and the app refuses to start without them. Make the hash with `pnpm hash-password`, which asks for the password without echoing it and prints a line like `scrypt:32768:8:1:…` to paste into the environment. Never put the password itself there. A login lasts 400 days, the longest a browser keeps a cookie; see [ADR 0012](docs/adr/0012-the-owner-logs-in-with-a-long-lived-session.md).

**Production must set `SCHEDULED_SYNCS=true`.** It defaults to off, and without it no account is ever synced automatically. It syncs every account at the times in `SYNC_TIMES` (comma-separated `HH:MM` in `TIMEZONE`, default `06:00,11:00,16:00,21:00`). At most four are allowed: banks refuse more than about four syncs a day made without the owner present, while a manual sync from the app is made on the owner's behalf and does not count. Leave scheduled syncs off in development, which shares the banks' daily request limit with production (ADR 0003).

`REDIRECT_URL` must point at the backend callback, `<public address>/api/connections/callback`, and be registered with the Enable Banking application.

For local development, use the frontend's address, `REDIRECT_URL=https://localhost:4200/api/connections/callback`, and register that URL in Enable Banking too (it only accepts https). The dev server uses HTTPS with a self-signed certificate, so the browser warns once; accept it to continue. The Angular dev server proxies `/api` to the backend, so the callback reaches the backend and the redirect to the result page stays on port 4200. Pointing it at `localhost:3000` would end on a 404, because the backend serves no frontend under `pnpm dev`.

Migrations in `backend/src/db/migrations` run automatically on startup. After changing `backend/src/db/schema.ts`, run `pnpm --filter @bankapp/backend exec drizzle-kit generate`. The bank list is fetched on first start and refreshed nightly at 04:00 in `TIMEZONE`.

Never commit `.env` files, `*.pem` keys or database files: the repository is public.

## Deployment

CI (`.github/workflows/ci.yml`) runs lint, format check, type-check and tests on every pull request. Pushes to `main` run the same checks and then publish a linux/amd64 image to `ghcr.io/jingfee/bankapp`, tagged `latest` and the commit SHA.

To run it in Komodo, start from [`deploy/compose.example.yaml`](deploy/compose.example.yaml) and [`deploy/.env.example`](deploy/.env.example): a volume at `/data` for the database and backups, the Enable Banking private key mounted read-only, and configuration through environment variables. The image runs as a non-root user and has a Docker health check on `/api/health`. Build it locally with `docker build -t bankapp .`.
