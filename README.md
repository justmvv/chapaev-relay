# chapaev-relay

A minimal WebSocket signaling relay for Chapaev's peer-to-peer online
play. It has no idea what WebRTC, SDP, or a checker is — it just hands
out short room codes and forwards opaque JSON messages between exactly
two connected sockets. See the comment at the top of `server.js` for the
full wire protocol.

No accounts, no database, no game data. Once the two players' WebRTC
data channel connects, they stop using this relay entirely and talk
directly, peer-to-peer.

## Deploying to Koyeb (free tier)

1. Push this `relay-server/` folder to its own GitHub repository (Koyeb
   deploys from a repo). It can be a small standalone repo — it doesn't
   need to live next to the Flutter app's source.

2. In the [Koyeb dashboard](https://app.koyeb.com), create a new
   service:
   - Source: **GitHub**, pick the repo you just pushed.
   - Koyeb auto-detects the `Dockerfile` — leave the build method as
     Docker.
   - Instance type: **Free**.
   - Region: Frankfurt or Washington, D.C. (the two the free instance
     supports).
   - Port: Koyeb injects a `PORT` env var automatically and the server
     already reads it (`process.env.PORT`), so you don't need to set
     anything — just confirm the exposed port matches (8080 by default).
   - Deploy.

3. Once it's live, Koyeb gives you a public URL like:

   ```
   https://chapaev-relay-<your-org>.koyeb.app
   ```

   The WebSocket endpoint is the same host, just `wss://` instead of
   `https://`:

   ```
   wss://chapaev-relay-<your-org>.koyeb.app
   ```

4. In the Chapaev app, open **Settings → Networking** and paste that
   `wss://...` URL into the **Relay server** field. That's it — "Play
   online" now routes its connection setup through your relay.

## Notes

- **Cold starts.** Koyeb's free instance scales to zero after an hour
  with no traffic and wakes on the next request — the first "Host" or
  "Join" after a quiet period may take a few extra seconds while it
  spins back up. Once warm, connections are fast.
- **No TURN.** This relay only handles signaling (finding the peer and
  exchanging the handshake); the actual game connection still relies on
  the STUN server configured in Settings for NAT traversal. If two
  players are behind especially strict NATs (e.g. some mobile carriers
  or corporate networks), the connection may still fail — that would
  need a TURN relay, which is a separate piece of infrastructure.
- **Running it locally** for testing: `npm install && npm start`, then
  point the app's relay server setting at `ws://localhost:8080` (only
  reachable from the same machine/network, obviously).
