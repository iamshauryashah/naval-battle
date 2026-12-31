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

## Hybrid multiplayer networking

The browser prefers native WebSockets through the authenticated
`/api/rooms/socket` endpoint. It switches to the existing HTTPS room API when
the handshake fails or the connection stops responding, and probes WebSockets
again every 20 seconds while HTTPS is working. The first authenticated state
frame is required before switching back; stale frames and old polling requests
cannot overwrite newer state. WebSocket health is checked with heartbeats every
2 seconds, with an 8-second client timeout and a 10-second server lease.
HTTPS polls every 350 ms during battle (800 ms in a lobby).

Both transports share one authoritative Durable Object simulation, central
Page Access policy, origin validation and per-room seat tokens. Commands are
acknowledged and have bounded duplicate detection; unconfirmed commands are
not automatically replayed. Screens interpolate positions/angles only for
display, never combat or collision authority. The compact snapshot deduplicates
ship-class data, removes simulation-only ship fields and rounds display
coordinates. Older clients and the legacy socket route remain supported.
No new production dependencies or Durable Object migration are required.

### Local checks

With Node.js 22+ (Node.js 24 used for review):

```sh
node --test tests/*.test.mjs
```

Tests cover both network modes, failover and recovery, heartbeat expiry,
stale frames, acknowledgements, command validation, auth/origin checks,
room restoration, rematches, all map/combat combinations, and the inline game
UI logic over a real local HTTP/WebSocket connection. The test harness
simulates Cloudflare bindings and does not access production.

The optional real-browser test runs when Playwright and Chromium are already
installed; set `CHROMIUM_PATH` if needed. It intentionally blocks the guest
WebSocket, verifies fallback, then enables it and verifies live recovery.
Before release, test the real deployed Cloudflare Worker with a signed-in host
and an anonymous guest on the previously affected device. Confirm that lobby,
orders, disconnection/reconnection, the transport label, and Grand Strategy
performance all work. Verify these checks again after each production release.


### Pausing and squadron colors

Either player can pause a live two-player battle. While paused, the server
freezes the simulation (including reinforcements and scoring) and rejects
combat orders. Both players must press Resume before play continues.
A manual pause remains in effect through reconnection; connection-loss
pauses are separate and recover automatically when both seats return.
Solo play retains its immediate pause/resume toggle.

Divided friendly fleets have distinct color-coded hulls and numbered
squadron badges, including reinforcements. Azure squadrons use cool hues;
Ember squadrons use warm hues to avoid resembling opposing ships. Azure/Ember team colors remain
visible on health bars and stern stripes. Squadron assignments are private
to each commander; undivided fleets and enemy ships retain their usual team
colors.


### Optional private defeat encouragement

Set the Cloudflare Worker secret `DEFEAT_COMFORT_EMAIL` to the email address
of the account that should receive a gentle message after losing. Do not
put this email into Git or the public asset bundle. The Worker checks the
current signed-in session using central User Management's `/api/me` and
returns only an optional message. Guests, other accounts, victories and
draws receive no special treatment. If the secret or identity service is
unavailable, gameplay works normally without the extra message.


### Modern mine warfare

Use **Place mines** in the planning screen, click open water in your own map
half, then choose **Done placing mines** to return to the start screen.
Normal maps offer three mines per side; Grand Strategy offers twelve.
Unused initial mines expire at launch. Every 60 seconds of simulation time,
each side receives one (normal) or four (Grand Strategy) new deployable mines.
Mine counts and locations are private to each player in multiplayer; mines
are one-use and instantly sink an enemy ship on contact. Minesweepers clear
nearby enemy mines automatically and are immune to mine damage. They replace
one starting scout (three in Grand Strategy) and one regular reinforcement
every third ship wave, retaining the existing fleet sizes and squad ratios.
Solo AI deploys its own concealed mines. Ancient combat is unchanged.
Modern room rematches return to planning so both players can place mines on
the new map. Pause also freezes mine replenishment.
