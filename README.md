# chapaev-relay

A minimal WebSocket signaling relay for Chapaev's peer-to-peer online
play. It has no idea what WebRTC, SDP, or a checker is — it just hands
out short room codes and forwards opaque JSON messages between exactly
two connected sockets. See the comment at the top of `server.js` for the
full wire protocol.

No accounts, no database, no game data. Once the two players' WebRTC
data channel connects, they stop using this relay entirely and talk
directly, peer-to-peer.

## Deploying to Render (free tier)

Render is the recommended free host for this relay. (Koyeb was the
original pick, but Mistral AI acquired Koyeb in February 2026 and closed
free-tier signups to new accounts afterward — if you already had a Koyeb
account before that, its instructions are kept below as an alternative.)

1. Push this `relay-server/` folder to its own GitHub repository. It can
   be a small standalone repo — it doesn't need to live next to the
   Flutter app's source.

2. In the [Render dashboard](https://dashboard.render.com), click **New
   → Web Service**, choose **Build and deploy from a Git repository**,
   and connect/select the repo you just pushed.

3. In the service creation form:
   - **Language**: set to **Docker** (Render auto-detects the
     `Dockerfile` at the repo root once you do).
   - **Instance type**: **Free**.
   - Everything else can stay at its default. Render injects its own
     `PORT` env var (usually `10000`), and the server already reads it
     (`process.env.PORT`), so no manual port configuration is needed.
   - Click **Create Web Service**.

4. Once the build finishes, Render gives you a public URL like:

   ```
   https://chapaev-relay.onrender.com
   ```

   The WebSocket endpoint is the same host, just `wss://` instead of
   `https://`:

   ```
   wss://chapaev-relay.onrender.com
   ```

5. If you're running the official app build, it's already pointed at
   `wss://chapaev-relay.onrender.com` by default (see
   `defaultRelayServerUrl` in `lib/network/network_settings_store.dart`)
   — there's no in-app settings screen for this anymore. If you're
   running your own fork/build, update that constant to your own
   `wss://...` URL before building.

## TURN (needed for reliable connections)

STUN alone (the default: Google's public STUN server) is enough to get
two players connected when both are behind an ordinary home NAT, but it
fails whenever either player is behind a **symmetric NAT or carrier-grade
NAT** — very common on mobile networks and some corporate/public Wi-Fi.
In that case WebRTC needs a **TURN** server to relay the actual game
traffic (not just the signaling this relay already handles).

This server can proxy free TURN credentials from the
[Open Relay Project](https://www.metered.ca/tools/openrelay/) (Metered.ca,
20 GB/month free) via its own `/turn-credentials` endpoint, so the API
key never has to be embedded in the public client bundle (the Flutter web
build is served straight from GitHub Pages with no server of its own —
anything in it is public).

1. Sign up for a free account at [metered.ca](https://www.metered.ca/) →
   create an app (e.g. `chapaev`) → grab its **API key** from the
   dashboard. Your app's TURN endpoint will be
   `https://<your-app-name>.metered.live`.
2. On Render, open your relay service → **Environment** tab → add two
   environment variables:
   - `METERED_API_KEY` — the API key from step 1.
   - `METERED_APP_NAME` — the app name from step 1 (the `<your-app-name>`
     part of `https://<your-app-name>.metered.live`).
3. Save — Render redeploys the service automatically. Once it's back up,
   `GET https://chapaev-relay.onrender.com/turn-credentials` should
   return a JSON array of ICE servers instead of
   `{"error":"turn-not-configured"}`.

The app fetches this automatically on every connection attempt (with a
5-second timeout and an in-memory 1-hour cache on the server side, so it
doesn't hit Metered's API on every single game) and falls back to
STUN-only if it's unset or unreachable — nothing breaks if you skip this
section, connections are just less reliable on strict networks.

### Alternative: Koyeb (only if you already have a pre-acquisition free-tier account)

Same idea, different dashboard:

1. Push `relay-server/` to its own GitHub repo (as above).
2. In the [Koyeb dashboard](https://app.koyeb.com), create a new
   service: Source **GitHub** → pick the repo → Koyeb auto-detects the
   `Dockerfile` → Instance type **Free** → Region Frankfurt or
   Washington, D.C. → Deploy.
3. You'll get a URL like `https://chapaev-relay-<org>.koyeb.app`; use
   `wss://` for the app's Relay server field, same as above.

## Notes

- **Cold starts.** Free instances scale/spin down after a period of no
  traffic and wake on the next request (Render: ~15 minutes idle, ~1
  minute to wake up; Koyeb: ~1 hour idle, wakes in a few seconds). The
  first "Host" or "Join" after a quiet period may take a bit longer —
  once warm, connections are fast.
- **TURN is optional but recommended.** See the "TURN" section above —
  without it, connections between players on strict/mobile NATs will
  fail with "The connection could not be established."
- **Running it locally** for testing: `npm install && npm start`, then
  point `defaultRelayServerUrl` (see step 5 above) at
  `ws://localhost:8080` (only reachable from the same machine/network,
  obviously).
