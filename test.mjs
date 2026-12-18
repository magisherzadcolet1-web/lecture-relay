import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createApp } from './server.mjs';

async function setup(t) {
  let time = Date.now();
  const server = createApp(() => time);
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => server.close());
  const origin = 'http://127.0.0.1:' + server.address().port;
  async function request(path, data, token, status = 200) {
    const response = await fetch(origin + path, {
      method: data === undefined ? 'GET' : 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(token ? { Authorization: 'Bearer ' + token } : {}),
      },
      body: JSON.stringify(data),
    });
    const json = await response.json();
    assert.equal(response.status, status);
    if (status >= 400) assert.equal(typeof json.error, 'string');
    return json;
  }
  const create = () => request('/api/rooms', { title: 'Optics' }, null, 201);
  const { code, token } = await create();
  const room = (...args) => request('/api/rooms/' + code, ...args);
  return { origin, request, create, room, code, token, expire() { time += 6 * 3600000; } };
}

test('room state, teacher authorization and slide updates', async t => {
  const { room, token, code, create } = await setup(t);
  assert.match(code, /^[A-HJ-NP-Z2-9]{6}$/);
  assert.deepEqual(await room(), {
    title: 'Optics', code, ended: false,
    slides: [{ id: 1, image: null, caption: '', lost: 0 }],
  });
  const other = await create();
  await room({ action: 'end' }, other.token, 403);
  await room({ action: 'slide' }, null, 403);
  const image = 'data:image/jpeg;base64,/9j/2Q==';
  await room({ action: 'update', caption: 'Color', image }, token);
  const next = await room({ action: 'slide', caption: 'Light' }, token);
  assert.deepEqual(next.slides, [
    { id: 1, image, caption: 'Color', lost: 0 },
    { id: 2, image: null, caption: 'Light', lost: 0 },
  ]);
  const changed = await room({ action: 'update', image }, token);
  assert.equal(changed.slides[1].caption, 'Light');
  assert.equal(changed.slides[1].image, image);
});

test('anonymous feedback counts only once per visitor per slide', async t => {
  const { room, token } = await setup(t);
  const lost = { action: 'lost', visitor: 'my-visitor-1', id: 1 };
  await Promise.all([room(lost), room(lost), room(lost)]);
  await room({ ...lost, visitor: 'my-visitor-2' });
  await room({ action: 'update', caption: 'Updated', lost: 99 }, token);
  await room({ action: 'slide' }, token);
  const state = await room({ ...lost, id: 2 });
  assert.deepEqual(state.slides.map(s => s.lost), [2, 1]);
  assert.ok(!JSON.stringify(state).includes('my-visitor'));
  assert.ok(!JSON.stringify(state).includes(token));
});

test('ended rooms are read-only and expire after six hours', async t => {
  const { room, token, expire } = await setup(t);
  await room({ action: 'end' }, token);
  assert.equal((await room()).ended, true);
  await room({ action: 'update' }, token, 409);
  await room({ action: 'lost', visitor: 'a', id: 1 }, null, 409);
  expire();
  await room(undefined, null, 404);
});

test('malformed inputs and oversized uploads leave state unchanged', async t => {
  const { room, request, token } = await setup(t);
  const before = await room();
  await request('/server.mjs', undefined, null, 404);
  await request('/api/rooms', { title: '  ' }, null, 400);
  await room({ action: 'lost', visitor: 'abc', id: 0 }, null, 400);
  await room({ action: 'update', image: 'data:text/html,Hello' }, token, 400);
  await room({ action: 'slide', caption: 'x'.repeat(16001) }, token, 400);
  await room({ action: 'update', image: 'x'.repeat(2 ** 21) }, token, 413);
  assert.deepEqual(await room(), before);
});

test('polling identifies new room revisions without retransmitting unchanged slides', async t => {
  const {origin, room, request, token, code} = await setup(t);
  const initial = await request('/api/rooms/' + code, undefined, undefined);
  assert.equal(initial.ended, false);
  await room({action:'update', caption:'First note'}, token);
  const response = await fetch(origin + '/api/rooms/' + code);
  const url = response.url;
  const tag = response.headers.get('etag');
  assert.ok(tag);
  const poll = () => fetch(url, {headers:{'If-None-Match': tag}});
  assert.equal((await poll()).status, 304);
  await room({action:'lost', id:1, visitor:'reader'});
  const changed = await poll();
  assert.equal(changed.status, 200);
  assert.notEqual(changed.headers.get('etag'), tag);
  assert.equal((await changed.json()).slides[0].lost, 1);
});
