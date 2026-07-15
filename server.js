'use strict';

/**
 * Minimal WebSocket signaling relay for Chapaev's peer-to-peer online
 * play. It knows nothing about WebRTC, SDP, or the game itself — it just
 * hands out short room codes and forwards opaque JSON messages between
 * exactly two sockets in the same room. No game data or move history
 * ever passes through here; once the two clients' WebRTC data channel
 * opens, they disconnect from this relay entirely and talk directly to
 * each other.
 *
 * Wire protocol (JSON text frames):
 *   client -> server  {"type":"host"}
 *   server -> client  {"type":"room-created","code":"AB12CD"}
 *   client -> server  {"type":"join","code":"AB12CD"}
 *   server -> client  {"type":"joined"}                (to the guest)
 *   server -> client  {"type":"error","message":"room-not-found"}
 *   server -> client  {"type":"peer-joined"}            (to the host)
 *   client -> server  {"type":"signal","payload":{...}} (SDP or ICE candidate)
 *   server -> client  {"type":"signal","payload":{...}} (relayed verbatim
 *                                                         to the other peer)
 *   server -> client  {"type":"peer-left"}               (on disconnect)
 *
 * It also exposes one plain HTTP endpoint, GET /turn-credentials, which
 * proxies the Open Relay Project's (Metered.ca) TURN credentials API. STUN
 * alone can't get two players connected when either of them is behind a
 * symmetric NAT or carrier-grade NAT (common on mobile networks) — that
 * needs a TURN server to relay the actual WebRTC traffic. The API key for
 * that service lives only in this server's environment (METERED_API_KEY /
 * METERED_APP_NAME below), never in the client bundle, since the client is
 * a public, unauthenticated GitHub Pages / APK build.
 */

const http = require('http');
const https = require('https');
const { WebSocketServer } = require('ws');

const PORT = process.env.PORT || 8080;

// Free TURN credentials via the Open Relay Project (metered.ca). Sign up
// for a free account, create an app, and set these two as environment
// variables on your host (e.g. Render's dashboard) — see README.md. If
// they're unset, /turn-credentials just reports itself as unconfigured and
// clients fall back to STUN-only (direct P2P still works for most NATs).
//
// METERED_APP_NAME is normalized defensively (strip an accidental
// "https://" prefix, a trailing ".metered.live" or slash) because it's
// easy to paste the whole URL Metered shows you instead of just the
// subdomain, and that would silently build a broken URL below.
function normalizeAppName(raw) {
  return raw
    .trim()
    .replace(/^https?:\/\//, '')
    .replace(/\.metered\.live.*$/, '')
    .replace(/\/+$/, '');
}

const METERED_API_KEY = (process.env.METERED_API_KEY || '').trim();
const METERED_APP_NAME = normalizeAppName(process.env.METERED_APP_NAME || '');
const TURN_CACHE_TTL_MS = 60 * 60 * 1000; // Metered's credentials are valid for hours; avoid refetching every request.

let turnCache = null; // { servers, expiresAt }

function fetchTurnCredentials() {
  return new Promise((resolve, reject) => {
    const url =
      `https://${METERED_APP_NAME}.metered.live/api/v1/turn/credentials` +
      `?apiKey=${encodeURIComponent(METERED_API_KEY)}`;
    https
      .get(url, (res) => {
        let body = '';
        res.on('data', (chunk) => { body += chunk; });
        res.on('end', () => {
          if (res.statusCode !== 200) {
            // Include Metered's own response body (usually a short JSON
            // error like {"error":"Invalid API Key"}) so this is
            // diagnosable just by hitting /turn-credentials in a browser,
            // without needing server log access.
            reject(new Error(`metered API returned ${res.statusCode}: ${body.slice(0, 200)}`));
            return;
          }
          try {
            resolve(JSON.parse(body));
          } catch (err) {
            reject(new Error(`metered API returned non-JSON: ${body.slice(0, 200)}`));
          }
        });
      })
      .on('error', (err) => reject(new Error(`request to metered API failed: ${err.message}`)));
  });
}

async function getIceServers() {
  if (!METERED_API_KEY || !METERED_APP_NAME) return null;
  if (turnCache && turnCache.expiresAt > Date.now()) return turnCache.servers;
  const servers = await fetchTurnCredentials();
  turnCache = { servers, expiresAt: Date.now() + TURN_CACHE_TTL_MS };
  return servers;
}

// Avoids visually ambiguous characters (0/O, 1/I/L) so a code read aloud
// or handwritten is less likely to be mistyped.
const ROOM_CODE_CHARS = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
const ROOM_CODE_LENGTH = 6;

// A room whose host never gets a guest is swept after this long, so a
// player who opens "Host" and then abandons the app doesn't leak memory.
const ROOM_TTL_MS = 5 * 60 * 1000;
const SWEEP_INTERVAL_MS = 60 * 1000;

/** @type {Map<string, {host: import('ws').WebSocket, guest: import('ws').WebSocket|null, createdAt: number}>} */
const rooms = new Map();

function randomRoomCode() {
  let code;
  do {
    code = Array.from(
      { length: ROOM_CODE_LENGTH },
      () => ROOM_CODE_CHARS[Math.floor(Math.random() * ROOM_CODE_CHARS.length)],
    ).join('');
  } while (rooms.has(code));
  return code;
}

function send(ws, message) {
  if (ws && ws.readyState === ws.OPEN) {
    ws.send(JSON.stringify(message));
  }
}

function otherPeer(room, ws) {
  return room.host === ws ? room.guest : room.host;
}

function handleMessage(ws, raw) {
  let msg;
  try {
    msg = JSON.parse(raw);
  } catch {
    return; // Ignore anything that isn't valid JSON.
  }

  switch (msg && msg.type) {
    case 'host': {
      const code = randomRoomCode();
      rooms.set(code, { host: ws, guest: null, createdAt: Date.now() });
      ws.roomCode = code;
      ws.role = 'host';
      send(ws, { type: 'room-created', code });
      break;
    }

    case 'join': {
      const code = String(msg.code || '').trim().toUpperCase();
      const room = rooms.get(code);
      if (!room || room.guest) {
        send(ws, { type: 'error', message: 'room-not-found' });
        return;
      }
      room.guest = ws;
      ws.roomCode = code;
      ws.role = 'guest';
      send(ws, { type: 'joined' });
      send(room.host, { type: 'peer-joined' });
      break;
    }

    case 'signal': {
      const room = rooms.get(ws.roomCode);
      if (!room) return;
      send(otherPeer(room, ws), { type: 'signal', payload: msg.payload });
      break;
    }

    default:
      break;
  }
}

function handleClose(ws) {
  if (!ws.roomCode) return;
  const room = rooms.get(ws.roomCode);
  if (!room) return;
  send(otherPeer(room, ws), { type: 'peer-left' });
  rooms.delete(ws.roomCode);
}

const server = http.createServer((req, res) => {
  const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);

  if (url.pathname === '/turn-credentials') {
    // The app runs on GitHub Pages / as a native build with no server of
    // its own, so this needs to be reachable cross-origin from anywhere.
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Content-Type', 'application/json');
    getIceServers()
      .then((servers) => {
        if (!servers) {
          res.writeHead(503);
          res.end(JSON.stringify({ error: 'turn-not-configured' }));
          return;
        }
        res.writeHead(200);
        res.end(JSON.stringify(servers));
      })
      .catch((err) => {
        console.error('turn-credentials fetch failed:', err.message);
        res.writeHead(502);
        // `detail` is Metered's own error text or a network error message —
        // not a secret, safe to expose, and the fastest way to diagnose a
        // misconfigured METERED_API_KEY/METERED_APP_NAME without server
        // log access: just open /turn-credentials in a browser.
        res.end(JSON.stringify({ error: 'turn-fetch-failed', detail: err.message }));
      });
    return;
  }

  // Plain HTTP health check — Render (and anyone else) can hit this to
  // confirm the service is up without opening a WebSocket.
  res.writeHead(200, { 'Content-Type': 'text/plain' });
  res.end('chapaev relay ok\n');
});

const wss = new WebSocketServer({ server });

wss.on('connection', (ws) => {
  ws.roomCode = null;
  ws.role = null;
  ws.on('message', (raw) => handleMessage(ws, raw));
  ws.on('close', () => handleClose(ws));
});

setInterval(() => {
  const now = Date.now();
  for (const [code, room] of rooms) {
    if (!room.guest && now - room.createdAt > ROOM_TTL_MS) {
      rooms.delete(code);
    }
  }
}, SWEEP_INTERVAL_MS).unref();

server.listen(PORT, () => {
  console.log(`chapaev relay listening on :${PORT}`);
});
