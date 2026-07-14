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
 */

const http = require('http');
const { WebSocketServer } = require('ws');

const PORT = process.env.PORT || 8080;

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
  // Plain HTTP health check — Koyeb (and anyone else) can hit this to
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
