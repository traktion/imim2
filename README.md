# IMIM 2.0

IMIM 2.0 is a SvelteKit application for browsing and publishing markdown content to Autonomi over the AntTP protocol.

It expects a local AntTP instance and a browser proxy configuration to route requests to Autonomi. See the notes below.

## Development

Requirements:
- Node.js 18.19.x

Install dependencies:
```bash
npm install
```

Run the dev server (Vite):
```bash
npm run dev
```

Type/svelte checks:
```bash
npm run check
```

## Build (Static Site Generation)

This project uses `@sveltejs/adapter-static` to generate a static build suitable for hosting on any static host. Client-side navigation is enabled with a fallback `index.html` for dynamic routes, allowing the application to function as a Single Page Application (SPA).

Build for production:
```bash
npm run build
```

To build for a specific subdirectory (e.g., `/blog`), use the `BASE_PATH` environment variable:
```bash
BASE_PATH=/blog npm run build
```

Preview the built app:
```bash
npm run preview
```

## AntTP proxy requirement

To resolve addresses and publish content, run a local AntTP instance and set it as the HTTP proxy of your browser (`localhost:18888` by default). chromium-anttp does this already. Without it, network operations in the app will fail.

IMIM calls AntTP's REST API at `//v1.rest.api`, a host that only exists inside AntTP. This needs an AntTP build that has the API there, rather than at `/anttp-0`.

### Allow IMIM to use the API

The API is on another origin than IMIM, and AntTP only lets the origins that you list use it from a browser. Start AntTP with the origin that you open IMIM from:

```bash
anttp --cors-allowed-origins http://localhost:5173,http://<IMIM2_HOST>
```

- `http://localhost:5173` is the Vite dev server. Browsers don't usually send `localhost` through a proxy, so the page comes from Vite and the API calls go to AntTP.
- `<IMIM2_HOST>` is the name or address that IMIM is opened with. An address changes with each release of IMIM, so the new one must be listed again.
- Use `http://`, also in chromium-anttp.
- Only list origins that you trust, as they can spend from your wallet.

Browsing blogs works without this, but writing, publishing and comments don't.

If AntTP was started with `--app-permissions`, it ignores that list for the API, and you allow IMIM when your browser asks, or with:

```bash
anttp apps allow anttp://<IMIM2_HOST>
```

IMIM tells you when it isn't allowed to write, and keeps what you wrote so that you can try again. You have to allow it again after each release of IMIM, but not after you publish an article.

### Comments

Comments are `TXT` records in signed [PNRs](https://github.com/traktion/AntTP/blob/master/docs/data_types/pnr.md#signed-zones). Each comment has a PNR of its own, numbered in the order that they were added. To write them:

- AntTP must be 0.27.34 or later, as earlier versions can't sign PNRs.
- The app key of AntTP needs an [identity](https://github.com/traktion/AntTP/blob/master/docs/data_types/identity.md#creating-an-identity).
- The blog must be opened by its name, not by its address.

Every comment is public, linked to your identity, and paid for as any other write to the network.

## About and documentation

An `About` page is available at `/about` with links to:
- Code: https://github.com/traktion/imim2
- Developer bio: https://www.linkedin.com/in/paul-s-green/
- Autonomi: https://autonomi.com/
