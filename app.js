'use strict';
const $ = id => document.getElementById(id);
let room, token, active = 1, follow = true, timer, pollTimer, entering = false;
const visitor = sessionStorage.relayVisitor || (sessionStorage.relayVisitor =
  Array.from(crypto.getRandomValues(new Uint32Array(4))).join('-'));
function notify(message) {
  $('message').textContent = message;
  clearTimeout(timer);
  timer = setTimeout(() => $('message').textContent = '', 5500);
}
function on(id, fn, event = 'click') {
  $(id).addEventListener(event, async e => {
    e.preventDefault();
    try { await fn(e); } catch (error) { notify(error.message); }
  });
}
let version = 0;
async function request(code, data, secret, poll = false) {
  if (location.protocol === 'file:') throw Error('Run node server.mjs for live rooms. Try the demo works offline.');
  const headers = {};
  if (poll && version) headers['If-None-Match'] = '"' + version + '"';
  if (data) headers['Content-Type'] = 'application/json';
  if (secret) headers.Authorization = 'Bearer ' + secret;
  const response = await fetch('/api/rooms' + (code ? '/' + code : ''), {
    method: data ? 'POST' : 'GET', headers, body: JSON.stringify(data)
  });
  if (response.status === 304) return null;
  const result = await response.json();
  if (!response.ok) throw new Error(result.error);
  if (!code) return result;
  return {state:result, revision:Number(JSON.parse(response.headers.get('etag')))};
}
function accept(update) {
  if (!update || update.revision <= version) return false;
  version = update.revision;
  room = update.state;
  return true;
}
function choose(id) {
  active = id;
  follow = active === room.slides.length;
  render();
}
function listSlides() {
  const query = $('find').value.trim().toLowerCase();
  const matches = room.slides.filter(s => s.caption.toLowerCase().includes(query));
  $('results').replaceChildren();
  if (!matches.length) $('results').textContent = 'No notes match this search.';
  for (const slide of matches) {
    const button = document.createElement('button');
    const words = slide.caption || 'Slide ' + slide.id;
    button.textContent = slide.id + ' · ' + words.slice(0, 76) +
      (words.length > 76 ? '…' : '') + (slide.lost ? ' · ' + slide.lost + ' flagged' : '');
    if (slide.id === active) button.className = 'selected';
    button.onclick = () => choose(slide.id);
    $('results').append(button);
  }
}
function render() {
  if (follow) active = room.slides.length;
  const slide = room.slides[active - 1];
  $('home').hidden = true;
  $('room').hidden = false;
  $('roomTitle').textContent = room.title;
  $('status').textContent = room.ended ? 'Class ended' : room.demo ? 'Sample lesson' : 'Connected';
  $('roomCode').textContent = room.demo ? '' : room.code;
  $('copy').hidden = Boolean(room.demo);
  $('role').textContent = token ? 'Presenter' : 'Student';
  $('studio').hidden = !token || room.ended;
  $('position').textContent = active + ' / ' + room.slides.length;
  $('prev').disabled = active === 1;
  $('next').disabled = $('latest').disabled = active === room.slides.length;
  $('picture').hidden = !slide.image;
  $('blank').hidden = Boolean(slide.image);
  if (slide.image && $('picture').src !== slide.image) $('picture').src = slide.image;
  $('caption').textContent = slide.caption || 'No notes yet.';
  $('count').textContent = slide.lost + (slide.lost === 1 ? ' flag' : ' flags') + ' on this slide';
  const sent = room.demo ? slide.lost : sessionStorage['flag-' + room.code + '-' + active];
  $('flag').textContent = sent ? 'Flag sent ✓' : "I'm lost";
  $('flag').hidden = Boolean(token) || room.ended;
  $('flag').disabled = Boolean(sent);
  listSlides();
}
async function enter(code, key) {
  if (!/^[A-Z0-9]{6}$/.test(code)) throw Error('Enter a six-character class code.');
  if (room || entering) return;
  entering = true;
  try { accept(await request(code)); }
  finally { entering = false; }
  token = key || sessionStorage['teach-' + code];
  if (key) sessionStorage['teach-' + code] = key;
  history.replaceState(null, '', '?room=' + code);
  $('notes').value = room.slides.at(-1).caption;
  render();
  clearTimeout(pollTimer);
  pollTimer = setTimeout(refresh, 1500);
}
async function refresh() {
  if (room.ended || room.demo) return;
  try {
    const update = await request(room.code, undefined, undefined, true);
    if (accept(update)) render();
    else if (!room.ended) $('status').textContent = 'Connected';
  } catch {
    $('status').textContent = 'Offline or expired';
  }
  if (!room.ended) pollTimer = setTimeout(refresh, 1500);
}
async function change(data) {
  const update = await request(room.code, data, token);
  accept(update);
  if (data.action === 'slide' || data.image) follow = true;
  render();
}
on('teach', () => {
  $('create').hidden = !$('create').hidden;
  if (!$('create').hidden) $('title').focus();
});
on('join', () => enter($('code').value.trim().toUpperCase()), 'submit');
on('create', async () => {
  const submit = $('create').querySelector('button');
  submit.disabled = true;
  try {
    const result = await request('', {title: $('title').value});
    await enter(result.code, result.token);
  } finally { submit.disabled = false; }
}, 'submit');
on('prev', () => choose(active - 1));
on('next', () => choose(active + 1));
on('latest', () => choose(room.slides.length));
on('find', listSlides, 'input');
on('flag', async () => {
  const id = active;
  if (room.demo) room.slides[id - 1].lost = 1;
  else {
    await change({action: 'lost', id, visitor});
    sessionStorage['flag-' + room.code + '-' + id] = 'sent';
  }
  render();
});
on('save', async () => {
  await change({action:'update', caption:$('notes').value});
  notify('Notes shared with the class.');
});
on('end', async () => {
  if (confirm('End class? Slides stay readable until this room expires.')) {
    recognition?.abort();
    await change({action:'end'});
    sessionStorage.removeItem('teach-' + room.code);
  }
});
on('copy', async () => {
  try {
    await navigator.clipboard.writeText(location.origin + '/?room=' + room.code);
    notify('Student link copied. Only share it with your class.');
  } catch { notify('Share the six-character code shown above.'); }
});

function jpeg(source, w, h) {
  if (!(w && h)) throw Error('No image available.');
  const scale = Math.min(1, 1400 / w, 960 / h);
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(w * scale));
  canvas.height = Math.max(1, Math.round(h * scale));
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = 'white';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(source, 0, 0, canvas.width, canvas.height);
  return canvas.toDataURL('image/jpeg', 0.84);
}
async function addImage(image) {
  recognition?.abort();
  const last = room.slides.at(-1);
  const first = !last.image && !last.caption;
  await change({action:first ? 'update' : 'slide', image,
    caption:first ? $('notes').value : ''});
  $('notes').value = room.slides.at(-1).caption;
  $('file').value = '';
}
on('add', async () => {
  const file = $('file').files[0];
  if (!file) throw Error('Choose a slide image first.');
  if (file.size > 12 * 1024 * 1024) throw Error('Choose an image under 12 MiB.');
  const bitmap = await createImageBitmap(file);
  const image = jpeg(bitmap, bitmap.width, bitmap.height);
  bitmap.close();
  await addImage(image);
});
on('capture', async () => {
  if (!navigator.mediaDevices?.getDisplayMedia)
    throw Error('Screen capture needs HTTPS or localhost. You can upload an image instead.');
  if (!confirm('Share one screenshot with this class? Select only the lecture tab.')) return;
  const stream = await navigator.mediaDevices.getDisplayMedia({video:true, audio:false});
  const video = document.createElement('video');
  let image;
  try {
    video.srcObject = stream;
    video.muted = true;
    await video.play();
    image = jpeg(video, video.videoWidth, video.videoHeight);
  } finally { stream.getTracks().forEach(track => track.stop()); }
  await addImage(image);
});
function exampleSlide(title, caption, cycles, id) {
  const canvas = document.createElement('canvas');
  canvas.width = 960; canvas.height = 540;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#113f3d'; ctx.fillRect(0, 0, 960, 540);
  ctx.fillStyle = '#e7fa9d'; ctx.font = 'bold 22px system-ui';
  ctx.fillText('PHYSICS     /     10' + id, 55, 75);
  ctx.fillStyle = '#ffffff'; ctx.font = 'bold 60px system-ui';
  ctx.fillText(title, 55, 162);
  for (const frequency of [1, cycles]) {
    ctx.strokeStyle = frequency === 1 ? '#f6b590' : '#e7fa9d';
    ctx.lineWidth = 6; ctx.beginPath();
    for (let x = 0; x <= 850; x++)
      ctx.lineTo(55 + x, 350 + Math.sin(x / 850 * 2 * Math.PI * frequency) * (frequency === 1 ? 60 : 110));
    ctx.stroke();
  }
  return {id, image:canvas.toDataURL(), caption, lost:0};
}
on('demo', () => {
  room = {demo:true, title:'The physics of sound', slides:[
    exampleSlide('A repeating pattern', 'A cycle is one complete repetition of the wave.', 2, 1),
    exampleSlide('Frequency and pitch', 'Higher frequency means more cycles per second. We hear that as a higher pitch.', 3, 2),
    exampleSlide('Count the cycles', 'The green wave completes four cycles while the orange wave completes one.', 4, 3)
  ]};
  choose(2);
});
const Speech = window.SpeechRecognition || window.webkitSpeechRecognition;
let recognition;
let dictationQueue = Promise.resolve();
$('speech').hidden = !Speech;
on('mic', () => {
  if (recognition) { recognition.stop(); return; }
  const speech = new Speech();
  speech.continuous = true;
  speech.lang = $('lang').value;
  const id = room.slides.at(-1).id;
  speech.onresult = e => {
    for (let i = e.resultIndex; i < e.results.length; i++) {
      if (!e.results[i].isFinal || room.ended || room.slides.at(-1).id !== id) continue;
      const caption = ($('notes').value + ' ' + e.results[i][0].transcript).trim();
      if (caption.length > 1500) { speech.stop(); notify('Add another slide for more notes.'); return; }
      $('notes').value = caption;
      dictationQueue = dictationQueue.then(() => {
        if (!room.ended && room.slides.at(-1).id === id)
          return change({action:'update', caption});
      }).catch(error => notify(error.message));
    }
  };
  speech.onerror = event => {
    if (event.error !== 'aborted') notify('Dictation unavailable. You can still type notes.');
  };
  speech.onend = () => {
    recognition = null;
    $('mic').textContent = 'Start dictation';
  };
  speech.start();
  recognition = speech;
  $('mic').textContent = 'Stop dictation';
});
const initial = new URLSearchParams(location.search).get('room');
if (initial) enter(initial.toUpperCase()).catch(error => notify(error.message));
