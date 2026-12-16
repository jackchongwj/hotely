# Hotely client

React 18 + TypeScript + Vite single-page app for [Hotely](../README.md). It talks to the Express API in
[`../server`](../server) through the typed client in `src/services/api.ts`.

```bash
npm install
npm run dev            # http://localhost:5173, proxies /api, /auth and /socket.io to localhost:5001
npm run build          # production build in dist/
npm run start:demo     # whole UI against an in-browser mock API, no server needed
```

## Layout

- `src/components/` pages and UI by area (booking, rooms, guests, billing, reports, staff, chat)
- `src/services/api.ts` every request the app makes, with the response types
- `src/context/` auth, socket and theme providers
- `src/demo/` the mock API used by demo mode

## Demo mode

`npm run start:demo` (or `npm run build:demo`) replaces `fetch` for `/api` and `/auth` and the Socket.IO connection
with an in-browser mock, so the UI runs on StackBlitz or any static host.

- `src/demo/routes.ts` mirrors the endpoints in `server/controllers`.
- `src/demo/store.ts` holds the data, seeded from `src/demo/fixtures.json` with every date shifted to be centred on today.
- Changes live in memory and reset on reload. Chat replies are canned, and invoice PDFs and emails are not available.
- Sign in with `admin@hotely.com` / `Admin@123` (prefilled), or `jack@hotely.com` / `Staff@123`.
- Re-capture the fixtures from a seeded local server with `npm run capture:demo`.

The demo code is only included when built with `--mode demo`.
