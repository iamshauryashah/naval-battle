# Bluewater Fleet Command (Naval Battle)

Hosted at https://seas.shauryaswebsites.com/.

## Shared Shaurya's Websites capabilities

The game loads the existing platform widgets without copying their implementation:

- Login: `https://auth.shauryaswebsites.com/widget.js`
- Navigation: `https://navigation.shauryaswebsites.com/launcher.js`
- Feedback: `https://feedback.shauryaswebsites.com/widget.js`

The widget accent is configured in `index.html` to match the game's teal/naval theme.

## Server-side Page Access

The central User Management policy key is **`naval-battle`**. The `_worker.js` entrypoint calls `pageAccess` before serving the page or assets. Guests, Standard, Premium, and Admin are governed by the central Admin Console's Page Access matrix. When the service is unavailable, access fails closed instead of serving the game.

To enable this in production, deploy the repository as a Cloudflare Worker using `wrangler.jsonc`, with the existing `seas.shauryaswebsites.com` custom domain attached to the resulting Worker. The configuration requires a service binding `AUTH_SERVICE` pointing to the `user-management` Worker and uses `run_worker_first: true` so direct asset URLs cannot bypass permissions.

If the production site currently uses Cloudflare Pages, configure the advanced-mode `_worker.js` to run on every route and create the same `AUTH_SERVICE` service binding in the Pages project. Verify the active production deployment has switched from static-only to Worker-backed access; merely adding this file to GitHub does not guarantee the Cloudflare Pages deployment applies the service binding.

**Verification:** Test guest access and a role temporarily denied in the Admin Console by loading the page directly. Verify those requests are denied and a role allowed by the matrix loads and plays normally. Also check that the Login and Navigation icons appear together and don't block the HUD.
