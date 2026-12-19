const $ = id => document.getElementById(id);
const video = $('video');
const socket = io({ autoConnect: false });
let state = { url: '', playing: false, time: 0 };
let received = 0, hls;

let joinData = null; // datos de la sala actual, para reconectar solo

// Segundo en el que debería ir mi reproductor
const expected = () => state.time + (state.playing ? (performance.now() - received) / 1000 : 0);

function sync() {
  if (ytId) return syncYT();
  if (!state.url || video.readyState < 1) return;
  const target = Math.min(expected(), video.duration || Infinity);
  if (Math.abs(video.currentTime - target) > 1) video.currentTime = target;
  if (state.playing && video.paused && !video.ended) {
    video.play().catch(e => { if (e.name === 'NotAllowedError') $('unblock').hidden = false; });
  }
  if (!state.playing && !video.paused) video.pause();
}

function load(url) {
  $('error').hidden = true;
  if (hls) { hls.destroy(); hls = null; }
  video.pause();
  video.removeAttribute('src');
  video.load();
  if (ytReady) yt.stopVideo();
  ytId = youtubeId(url);
  video.hidden = !!ytId;
  $('ytbox').hidden = !ytId;
  if (ytId) { if (ytApi) makeYT(); return loadYT(); }
  if (url.includes('.m3u8') && window.Hls && Hls.isSupported()) {
    hls = new Hls();
    hls.loadSource(url);
    hls.attachMedia(video);
  } else video.src = url;
}

socket.on('connect', () => joinData && socket.emit('join', joinData));
socket.on('joined', ({ room }) => {
  const created = joinData.create;
  joinData = { ...joinData, room, create: false };
  history.replaceState(null, '', '#' + room);
  $('chip').textContent = room;
  $('landing').hidden = true;
  $('app').hidden = false;
  if (created) setTimeout(() => boom({ particleCount: 140, spread: 100 }), 300);
});
socket.on('joinError', message => {
  joinData = null;
  socket.disconnect();
  $('app').hidden = true;
  $('landing').hidden = false;
  $('code-row').hidden = false;
  $('join-error').textContent = message;
});
socket.on('state', next => {
  const changed = next.n !== state.n;
  state = next;
  received = performance.now();
  if (changed && state.url) load(state.url);
  else sync();
});

// Solo se avisa al servidor si el cambio lo hizo la persona, no sync()
function send(playing) {
  if (myRole === 'viewer') return sync();
  const time = ytId ? yt.getCurrentTime() : video.currentTime;
  state = { ...state, playing, time };
  received = performance.now();
  socket.emit('control', { n: state.n, playing, time });
}
video.onplay = () => { if (!ytId && !state.playing) send(true); };
video.onpause = () => { if (!ytId && state.playing && video.readyState > 2) send(false); };
video.onseeked = () => { if (!ytId && Math.abs(video.currentTime - expected()) > 1) send(state.playing); };
video.onloadedmetadata = sync;
video.onended = () => { if (!ytId) socket.emit('ended', state.n); };
video.onerror = () => { if (!ytId && video.getAttribute('src')) $('error').hidden = false; };
setInterval(() => { if (ytId || (!video.seeking && video.readyState > 2)) sync(); }, 3000);

$('unblock').onclick = () => { $('unblock').hidden = true; sync(); };

// ---------- Sala: usuarios, cola, chat y reacciones ----------
let token, myRole = 'viewer', myName = '', users = [], queue = [];
try {
  token = sessionStorage.mj || (sessionStorage.mj = Math.random().toString(36).slice(2) + Date.now());
} catch { token = Math.random().toString(36).slice(2); }

const el = (tag, text, props = {}) => Object.assign(document.createElement(tag), { textContent: text, ...props });
const mention = name => { $('text').value += `@${name} `; $('text').focus(); };
const labels = { owner: '👑', admin: '⭐', viewer: '' };

socket.on('users', list => {
  users = list;
  const mine = list.find(u => u.id === socket.id);
  myRole = mine.role;
  myName = mine.name;
  $('users').replaceChildren(...list.flatMap(u => {
    const b = el('button', `${labels[u.role]} ${u.name}`, { onclick: () => mention(u.name) });
    b.style.color = u.color;
    b.style.boxShadow = `inset 0 0 0 1px ${u.color}`;
    if (myRole !== 'owner' || u.role === 'owner') return [b];
    return [b, el('button', u.role === 'admin' ? 'Quitar admin' : 'Hacer admin', { onclick: () => socket.emit('role', u.id) })];
  }));
  $('now').hidden = myRole === 'viewer';
  renderQueue();
});

socket.on('queue', list => { queue = list; renderQueue(); });
function renderQueue() {
  $('queue').replaceChildren(...queue.map(q => {
    const li = el('li', `${q.title} (de ${q.by}) `);
    if (myRole !== 'viewer') li.append(
      el('button', 'Ver', { onclick: () => socket.emit('playItem', q.id) }), ' ',
      el('button', 'Quitar', { onclick: () => socket.emit('remove', q.id) }));
    return li;
  }));
}

socket.on('chat', ({ name, color, text }) => {
  const p = el('p', '');
  if (name) {
    const who = el('strong', `${name}: `);
    who.style.color = color;
    p.append(who);
  }
  for (const part of text.split(/(@[\p{L}\p{N}_-]+)/u)) {
    const hit = users.some(u => '@' + u.name.toLowerCase() === part.toLowerCase());
    p.append(hit ? el('span', part, { className: 'mention' }) : part);
  }
  if (name && text.toLowerCase().split(/\s+/).includes('@' + myName.toLowerCase())) p.className = 'mention';
  $('messages').append(p);
  if (window.anime) anime({ targets: p, opacity: [0, 1], translateY: [8, 0], duration: 250, easing: 'easeOutQuad' });
  if (document.fullscreenElement && prefs.chatFs) {
    const toast = p.cloneNode(true);
    $('toasts').append(toast);
    while ($('toasts').children.length > 4) $('toasts').firstChild.remove();
    setTimeout(() => toast.remove(), 7000);
  }
  $('messages').scrollTop = $('messages').scrollHeight;
});

// ---------- Preferencias ----------
const defaults = { chatFs: true, fx: true, floats: true, barFs: true };
let prefs = { ...defaults };
try { prefs = { ...defaults, ...JSON.parse(localStorage.mjPrefs || '{}') }; } catch { /* sin almacenamiento */ }
function applyPrefs() {
  document.body.classList.toggle('no-bar', !prefs.barFs);
  for (const key in prefs) $('pref-' + key).checked = prefs[key];
}
document.querySelectorAll('#settings input').forEach(input => input.onchange = () => {
  prefs[input.id.slice(5)] = input.checked;
  try { localStorage.mjPrefs = JSON.stringify(prefs); } catch { /* sin almacenamiento */ }
  applyPrefs();
});
applyPrefs();
$('gear').onclick = $('gear-bar').onclick = () => $('settings').showModal();

// ---------- Reacciones, comandos y efectos ----------
const icons = { bonk: '🔨💥', abrazo: '🤗', tomate: '🍅', aplauso: '👏' };
let commands = [], favorites = [], fire;

const boom = (options = {}) => {
  if (!window.confetti) return;
  fire ||= confetti.create($('fireworks'), { resize: true, useWorker: false });
  fire({ particleCount: 90, spread: 80, origin: { y: 0.7 }, ...options });
};

function react(emoji) {
  socket.emit('emoji', emoji);
  $('picker').hidden = true;
}

socket.on('config', ({ commands: list, groups }) => {
  commands = list;
  favorites = groups[0].emojis;
  const button = (e, i) => el('button', e, { type: 'button', className: 'emo', title: i < 9 ? `Tecla ${i + 1}` : '', onclick: () => react(e) });
  $('reactions').replaceChildren(...favorites.map(button));
  $('picker').replaceChildren(...groups.flatMap(g => {
    const grid = el('div', '', { className: 'grid' });
    grid.append(...g.emojis.map(e => el('button', e, { type: 'button', onclick: () => react(e) })));
    return [el('h4', g.name), grid];
  }));
});
$('more').onclick = () => { $('picker').hidden = !$('picker').hidden; };
document.addEventListener('click', e => { if (!e.target.closest('#picker, #more')) $('picker').hidden = true; });

socket.on('fx', ({ action, text, icon }) => {
  if (!prefs.fx) return;
  const card = el('div', '', { className: 'card' });
  const img = el('img', '', { src: `memes/${action}.png`, alt: '' });
  img.onerror = () => img.replaceWith(el('b', icon || icons[action]));
  card.append(img, text);
  $('fx').append(card);
  if (window.anime) anime({ targets: card, scale: [0.5, 1], rotate: [-8, 0], opacity: [0, 1], duration: 700, easing: 'easeOutElastic(1, .7)' });
  setTimeout(() => card.remove(), 4000);
  if (['aplauso', 'cohete', 'pastel', 'corazon', 'pizza'].includes(action)) boom();
});

socket.on('emoji', e => {
  if (!prefs.floats) return;
  const span = el('span', e, { className: 'float' });
  span.style.left = 5 + Math.random() * 85 + '%';
  $('overlay').append(span);
  if (!window.anime) return setTimeout(() => span.remove(), 3000);
  span.style.animation = 'none';
  anime({
    targets: span, translateY: -$('overlay').clientHeight * 0.85, translateX: [0, (Math.random() - 0.5) * 90],
    opacity: [1, 0], scale: [0.6, 1.5], duration: 2600 + Math.random() * 900, easing: 'easeOutSine',
    complete: () => span.remove(),
  });
});

// ---------- Autocompletado de / y @ ----------
const box = $('suggest'), input = $('text');
let items = [], selected = 0, range = [0, 0];

function suggest() {
  const pos = input.selectionStart, before = input.value.slice(0, pos);
  let m, list = [];
  if ((m = before.match(/^\/(\S*)$/))) {
    range = [0, pos];
    list = commands.filter(c => c.name.startsWith(m[1].toLowerCase()))
      .map(c => ({ label: `${c.icon} /${c.name}`, hint: c.hint, text: `/${c.name} ${c.target ? '@' : ''}`, again: c.target }));
  } else if ((m = before.match(/(?:^|\s)@([\p{L}\p{N}_-]*)$/u))) {
    range = [pos - m[1].length - 1, pos];
    list = users.filter(u => u.name.toLowerCase().startsWith(m[1].toLowerCase()))
      .map(u => ({ label: '@' + u.name, hint: { owner: 'dueño', admin: 'admin', viewer: '' }[u.role], text: '@' + u.name + ' ', color: u.color }));
  }
  // Si ya escribiste el nombre completo, Enter envía el mensaje en vez de completar
  if (list.length === 1 && list[0].label.toLowerCase().endsWith(m[0].trim().toLowerCase()) && !list[0].again) list = [];
  items = list.slice(0, 8);
  selected = Math.min(selected, Math.max(items.length - 1, 0));
  box.hidden = !items.length;
  box.replaceChildren(...items.map((item, i) => {
    const b = el('button', item.label, { type: 'button', className: i === selected ? 'on' : '' });
    if (item.color) b.style.color = item.color;
    b.append(el('small', item.hint || ''));
    b.onmousedown = e => { e.preventDefault(); choose(i); };
    return b;
  }));
}

function choose(i) {
  const item = items[i];
  if (!item) return;
  const value = input.value;
  input.value = value.slice(0, range[0]) + item.text + value.slice(range[1]);
  input.setSelectionRange(range[0] + item.text.length, range[0] + item.text.length);
  selected = 0;
  suggest();
}

input.addEventListener('input', () => { selected = 0; suggest(); });
input.addEventListener('click', suggest);
input.addEventListener('blur', () => { box.hidden = true; });
input.addEventListener('keydown', e => {
  if (box.hidden) return;
  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
    e.preventDefault();
    selected = (selected + (e.key === 'ArrowDown' ? 1 : items.length - 1)) % items.length;
    suggest();
  } else if (e.key === 'Tab' || e.key === 'Enter') {
    e.preventDefault();
    choose(selected);
  } else if (e.key === 'Escape') box.hidden = true;
});
$('chat').addEventListener('submit', () => { box.hidden = true; });

// ---------- Pantalla completa: barra que se oculta y atajos ----------
let idle;
$('stage').onmousemove = () => {
  $('stage').classList.remove('idle');
  clearTimeout(idle);
  if (document.fullscreenElement) idle = setTimeout(() => {
    if ($('picker').hidden && !$('settings').open) $('stage').classList.add('idle');
  }, 3000);
};
document.addEventListener('keydown', e => {
  if (e.target.closest?.('input, dialog') || e.ctrlKey || e.metaKey || e.altKey || $('app').hidden) return;
  const key = e.key.toLowerCase();
  if (key === 'f') $('fullscreen').click();
  else if (key === 'c') $('pref-chatFs').click();
  else if (/^[1-9]$/.test(key) && favorites[key - 1]) react(favorites[key - 1]);
});

// Importa una lista pública de YouTube usando un reproductor oculto
let importer;
function importList(list, start) {
  if (!window.YT?.Player) return;
  const run = () => {
    importer.cuePlaylist({ list, listType: 'playlist' });
    let tries = 0;
    const wait = setInterval(() => {
      const ids = importer.getPlaylist();
      if (ids?.length) {
        socket.emit('add', ids.map(id => `https://youtu.be/${id}`));
        if (start) socket.emit('playFirst');
      }
      if (ids?.length || ++tries > 30) clearInterval(wait);
      if (!ids?.length && tries > 30) alert('No se pudo importar la lista. Revisa que sea pública (o no listada).');
    }, 500);
  };
  if (importer) { importer.stopVideo(); importer.destroy(); }
  const box = el('div', '');
  $('hidden-player').replaceChildren(box);
  importer = new YT.Player(box, { events: { onReady: run } });
}

// Inicio: crear sala o unirse con código
const startCode = location.hash.slice(1).toUpperCase();
if (startCode) { $('code').value = startCode; $('code-row').hidden = false; }
$('join').onsubmit = e => {
  e.preventDefault();
  $('join-error').textContent = '';
  const create = e.submitter?.id !== 'enter';
  if (!create && $('code-row').hidden) { $('code-row').hidden = false; return $('code').focus(); }
  const code = $('code').value.trim().toUpperCase();
  if (!create && !code) return $('join-error').replaceChildren('Escribe el código de la sala.');
  joinData = { token, create, room: code, name: $('name').value };
  socket.connect();
  if (socket.connected) socket.emit('join', joinData);
};

$('fullscreen').onclick = () => {
  if (document.fullscreenElement) document.exitFullscreen();
  else $('stage').requestFullscreen?.().catch(() => {});
};
document.onfullscreenchange = () => {
  $('fullscreen').textContent = document.fullscreenElement ? 'Salir de pantalla completa' : '⛶ Pantalla completa';
  $('toasts').replaceChildren();
};
$('load').onsubmit = e => {
  e.preventDefault();
  const url = $('url').value.trim();
  const list = /(youtube\.com|youtu\.be)\//.test(url) && new URL(url).searchParams.get('list');
  let hasVideo = false;
  try { hasVideo = new URL(url).searchParams.has('v'); } catch { /* enlace inválido */ }
  const toQueue = e.submitter?.name === 'queue' || myRole === 'viewer';
  if (list && (toQueue || !hasVideo)) importList(list, !toQueue);
  else if (!toQueue) socket.emit('video', url);
  else socket.emit('add', [url]);
  $('url').value = '';
};
$('chat').onsubmit = e => { e.preventDefault(); socket.emit('chat', $('text').value); $('text').value = ''; };
$('chip').onclick = () => navigator.clipboard.writeText($('chip').textContent).catch(() => {});
$('invite').onclick = () => navigator.clipboard.writeText(location.href)
  .then(() => $('invite').textContent = 'Enlace copiado')
  .catch(() => prompt('Copia este enlace', location.href));

// ---------- YouTube ----------
let yt, ytApi = false, ytReady = false, ytId = null, last = null;

function youtubeId(url) {
  try {
    const u = new URL(url);
    const host = u.hostname.replace(/^(www|m|music)\./, '');
    let id = null;
    if (host === 'youtu.be') id = u.pathname.slice(1);
    else if (host === 'youtube.com') id = u.searchParams.get('v') || u.pathname.match(/^\/(?:shorts|live|embed)\/([^/]+)/)?.[1];
    return /^[\w-]{11}$/.test(id) ? id : null;
  } catch { return null; }
}

// YouTube llama a esta función cuando su API está lista
window.onYouTubeIframeAPIReady = () => { ytApi = true; if (ytId) makeYT(); };
function makeYT() {
  if (yt) return;
  yt = new YT.Player('yt', {
    playerVars: { playsinline: 1, rel: 0, fs: 0 },
    events: {
      onReady: () => { ytReady = true; if (ytId) loadYT(); },
      onStateChange: ({ data }) => {
        if (!ytId) return;
        if (data === YT.PlayerState.ENDED) socket.emit('ended', state.n);
        if (data === YT.PlayerState.PLAYING && !state.playing) send(true);
        if (data === YT.PlayerState.PAUSED && state.playing) send(false);
      },
      onAutoplayBlocked: () => { $('unblock').hidden = false; },
      onError: () => { $('error').hidden = false; }
    }
  });
};

function loadYT() {
  if (!ytReady) return;
  last = null;
  const options = { videoId: ytId, startSeconds: expected() };
  if (state.playing) yt.loadVideoById(options);
  else yt.cueVideoById(options);
}

function syncYT() {
  if (!ytReady) return;
  const s = yt.getPlayerState();
  const target = expected();
  const notStarted = s === -1 || s === YT.PlayerState.CUED;
  last = null;
  if (notStarted && !state.playing) {
    if (target > 1) yt.cueVideoById({ videoId: ytId, startSeconds: target });
    return;
  }
  if (s === YT.PlayerState.ENDED && target >= yt.getDuration() - 1) return;
  if (Math.abs(yt.getCurrentTime() - target) > 1.5) yt.seekTo(target, true);
  if (state.playing && s !== YT.PlayerState.PLAYING) yt.playVideo();
  if (!state.playing && s === YT.PlayerState.PLAYING) yt.pauseVideo();
}

// YouTube no avisa cuando alguien adelanta: se detecta por el salto de tiempo
setInterval(() => {
  if (!ytId || !ytReady) return;
  const s = yt.getPlayerState();
  if (s !== YT.PlayerState.PLAYING && s !== YT.PlayerState.PAUSED) { last = null; return; }
  const time = yt.getCurrentTime(), at = performance.now();
  if (last) {
    const advance = s === YT.PlayerState.PLAYING ? (at - last.at) / 1000 : 0;
    if (Math.abs(time - last.time - advance) > 2) send(state.playing);
  }
  last = { time, at };
}, 500);

// ---------- Inicio animado ----------
const words = ['películas', 'series', 'anime', 'videos', 'maratones'];
let w = 0;
setInterval(() => {
  const span = $('word');
  const next = () => { span.textContent = words[++w % words.length]; };
  if (!window.anime) return next();
  anime({ targets: span, opacity: 0, translateY: -10, duration: 200, easing: 'easeInQuad',
    complete: () => { next(); anime({ targets: span, opacity: [0, 1], translateY: [10, 0], duration: 300, easing: 'easeOutQuad' }); } });
}, 2400);
if (window.anime) anime({ targets: '.hero > *', translateY: [26, 0], opacity: [0, 1], delay: anime.stagger(90), duration: 800, easing: 'easeOutExpo' });
