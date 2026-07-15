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

5. In the Chapaev app, open **Settings → Networking** and paste that
   `wss://...` URL into the **Relay server** field. That's it — "Play
   online" now routes its connection setup through your relay.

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
- **No TURN.** This relay only handles signaling (finding the peer and
  exchanging the handshake); the actual game connection still relies on
  the STUN server configured in Settings for NAT traversal. If two
  players are behind especially strict NATs (e.g. some mobile carriers
  or corporate networks), the connection may still fail — that would
  need a TURN relay, which is a separate piece of infrastructure.
- **Running it locally** for testing: `npm install && npm start`, then
  point the app's relay server setting at `ws://localhost:8080` (only
  reachable from the same machine/network, obviously).
