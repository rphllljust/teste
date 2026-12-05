# CISNE ERP — Frontend Clone (isolated)

**Source:** https://github.com/rphllljust/teste at `3e8eb34b0dbf14781ca7cde3976cb0f312849382` (PR #553 snapshot).

This directory is a **separate Next.js/React application**, not a Railway deployment. Source frontend components, shell, workspaces, CSS and route pages are copied as Git blobs, preserving their original bytes apart from `app/layout.tsx` (visual demo notice). The backend, existing API routes, authentication implementations and database configuration are deliberately **excluded**.

## Run

Use Node >=22.13 and pnpm (or npm). From this directory: `npm install`, then `npm run dev`. Open http://localhost:3000. Other commands: `npm run test`, `npm run typecheck`, `npm run build`.

**WARNING:** API routes in `app/api/[...path]/route.ts` are local **display-only fixtures**. Unsupported reads return HTTP 503. ALL mutations return HTTP 405. The clone cannot create genuine invoices, service orders, audit trails, payments or approvals and must not be presented as a production ERP. No production credentials or Railway sessions are required.

## Scope and verification

- `docs/source-inventory.json`: exact source file and SHA manifest.
- `docs/STATUS.md`: inventory, implementation approach, gaps, test verdict and acceptance status.
- `tests/source-mirror.test.mjs`: local structural inventory and read-only boundary tests.

The entire original UI source is present, but some data-driven screens need dedicated read fixtures to render their populated states. **No live visual comparison or authenticated UAT has been completed.** Do not label the clone "100% homologated" based solely on the files present.
