import { randomBytes, randomInt } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { fileURLToPath } from 'node:url';

const MiB = 1024 ** 2;
const lifetime = 6 * 60 * 60 * 1000;
const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const assets = new Map([
  ['/', ['index.html', 'text/html']],
  ['/app.js', ['app.js', 'text/javascript']],
  ['/style.css', ['style.css', 'text/css']],
]);

function fail(status, message) {
  throw Object.assign(new Error(message), { status });
}

async function body(req) {
  if (req.headers['content-type']?.split(';')[0].trim().toLowerCase() !== 'application/json')
    fail(415, 'Send JSON with Content-Type application/json.');
  const chunks = [];
  let bytes = 0;
  for await (const chunk of req.iterator({ destroyOnReturn: false })) {
    bytes += chunk.length;
    if (bytes > 2 * MiB) fail(413, 'Request exceeds 2 MiB. Try a smaller image.');
    chunks.push(chunk);
  }
  let value;
  try { value = JSON.parse(Buffer.concat(chunks).toString()); }
  catch { fail(400, 'Invalid JSON.'); }
  if (!value || Array.isArray(value) || typeof value !== 'object')
    fail(400, 'Expected a JSON object.');
  return value;
}

function makeSlide(id, { image = null, caption = '' }, previous) {
  if (image !== null && (typeof image !== 'string' ||
      !/^data:image\/(png|jpeg);base64,[A-Za-z0-9+/]+={0,2}$/.test(image)))
    fail(400, 'Expected a PNG or JPEG data URL.');
  if (typeof caption !== 'string' || caption.length > 16000)
    fail(400, 'Caption must be text of up to 16,000 characters.');
  return { id, image, caption, lost: previous?.lost ?? 0 };
}

function applyAction(rooms, room, data, authorization) {
  const { state, token, votes } = room;
  const { action, visitor, id } = data;
  if (action !== 'lost' && authorization !== 'Bearer ' + token)
    fail(403, 'Teacher access required.');
  if (state.ended) fail(409, 'This class has ended.');
  if (action === 'end') {
    state.ended = true;
    votes.clear();
  } else if (action === 'lost') {
    if (!Number.isInteger(id) || id < 1 || id > state.slides.length)
      fail(400, 'Invalid slide number.');
    if (typeof visitor !== 'string' || !visitor.trim() || visitor.length > 128)
      fail(400, 'Invalid visitor ID.');
    const key = id + ':' + visitor;
    if (!votes.has(key)) {
      if (votes.size >= 10000) fail(429, 'Class feedback limit reached.');
      votes.add(key);
      state.slides[id - 1].lost++;
    }
  } else if (action === 'update' || action === 'slide') {
    const slides = state.slides;
    const old = action === 'update' ? slides.at(-1) : undefined;
    if (!old && slides.length >= 100) fail(409, 'Class limit of 100 slides reached.');
    const next = makeSlide(old?.id ?? slides.length + 1, { ...old, ...data }, old);
    const delta = Buffer.byteLength(JSON.stringify(next)) -
      (old ? Buffer.byteLength(JSON.stringify(old)) : 0);
    const total = [...rooms.values()].reduce((sum, item) => sum + item.bytes, 0);
    if (room.bytes + delta > 8 * MiB || total + delta > 64 * MiB)
      fail(413, 'Slide storage full. Use smaller images or start again later.');
    room.bytes += delta;
    slides[next.id - 1] = next;
  } else {
    fail(400, 'Unknown action.');
  }
}

export function createApp(now = Date.now) {
  const rooms = new Map();
  function expire() {
    const time = now();
    for (const [code, room] of rooms)
      if (room.expires <= time) rooms.delete(code);
  }
  const server = createServer(async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');
    function json(status, data) {
      res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify(data));
    }
    try {
      const path = req.url.split('?')[0];
      const asset = assets.get(path);
      if (asset && req.method === 'GET') {
        const content = await readFile(new URL(asset[0], import.meta.url));
        res.writeHead(200, { 'Content-Type': asset[1] + '; charset=utf-8' });
        return res.end(content);
      }
      const route = /^\/api\/rooms(?:\/([A-Z0-9]{6}))?$/.exec(path);
      if (!route) fail(404, 'Not found.');
      const post = req.method === 'POST';
      if (!post && (req.method !== 'GET' || !route[1])) fail(405, 'Method not allowed.');
      const data = post ? await body(req) : null;
      expire();
      if (!route[1]) {
        const title = typeof data.title === 'string' ? data.title.trim() : '';
        if (!title || title.length > 120) fail(400, 'Enter a class title of 1–120 characters.');
        if (rooms.size >= 64) fail(503, 'All rooms are occupied. Try again later.');
        let code;
        do {
          code = Array.from({ length: 6 }, () => alphabet[randomInt(alphabet.length)]).join('');
        } while (rooms.has(code));
        const token = randomBytes(32).toString('base64url');
        const state = { title, code, slides: [makeSlide(1, {})], ended: false };
        rooms.set(code, { token, state, version: 1, votes: new Set(), bytes: Buffer.byteLength(JSON.stringify(state)), expires: now() + lifetime });
        return json(201, { code, token });
      }
      const room = rooms.get(route[1]);
      if (!room) fail(404, 'Class not found or expired.');
      if (post) {
        applyAction(rooms, room, data, req.headers.authorization);
        room.version++;
      }
      const version = '"' + room.version + '"';
      res.setHeader('ETag', version);
      if (!post && req.headers['if-none-match'] === version) {
        res.writeHead(304);
        return res.end();
      }
      json(200, room.state);
    } catch (error) {
      if (error.status === 413) res.setHeader('Connection', 'close');
      json(error.status || 500, { error: error.status ? error.message : 'Server error.' });
    }
  });
  const sweep = setInterval(expire, 60_000).unref();
  server.on('close', () => clearInterval(sweep));
  return server;
}

if (fileURLToPath(import.meta.url) === process.argv[1]) {
  const host = process.env.HOST || '127.0.0.1';
  const server = createApp();
  server.listen(Number(process.env.PORT ?? 3000), host, () => {
    console.log('Lecture Relay listening at http://' + host + ':' + server.address().port);
  });
}
