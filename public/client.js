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
  if (ytId) return loadYT();
  if (url.includes('.m3u8') && window.Hls && Hls.isSupported()) {
    hls = new Hls();
    hls.loadSource(url);
    hls.attachMedia(video);
  } else video.src = url;
}

socket.on('connect', () => joinData && socket.emit('join', joinData));
socket.on('joined', ({ room }) => {
  joinData = { ...joinData, room, create: false };
  history.replaceState(null, '', '#' + room);
  $('chip').textContent = room;
  $('landing').hidden = true;
  $('app').hidden = false;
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
  if (document.fullscreenElement) {
    const toast = p.cloneNode(true);
    $('toasts').append(toast);
    while ($('toasts').children.length > 4) $('toasts').firstChild.remove();
    setTimeout(() => toast.remove(), 7000);
  }
  $('messages').scrollTop = $('messages').scrollHeight;
});

const icons = { bonk: '🔨💥', abrazo: '🤗', tomate: '🍅', aplauso: '👏' };
socket.on('fx', ({ action, text, icon }) => {
  const card = el('div', '', { className: 'card' });
  const img = el('img', '', { src: `memes/${action}.png`, alt: '' });
  img.onerror = () => img.replaceWith(el('b', icon || icons[action]));
  card.append(img, text);
  $('fx').append(card);
  setTimeout(() => card.remove(), 4000);
});

for (const e of ['😂', '❤️', '😮', '😢', '🔥', '👏'])
  $('reactions').append(el('button', e, { type: 'button', onclick: () => socket.emit('emoji', e) }));
socket.on('emoji', e => {
  const span = el('span', e, { className: 'float' });
  span.style.left = 5 + Math.random() * 85 + '%';
  $('overlay').append(span);
  setTimeout(() => span.remove(), 3000);
});

// Importa una lista pública de YouTube usando un reproductor oculto
let importer;
function importList(list) {
  if (!window.YT?.Player) return;
  const run = () => {
    importer.cuePlaylist({ list, listType: 'playlist' });
    let tries = 0;
    const wait = setInterval(() => {
      const ids = importer.getPlaylist();
      if (ids?.length) socket.emit('add', ids.map(id => `https://youtu.be/${id}`));
      if (ids?.length || ++tries > 20) clearInterval(wait);
      if (!ids?.length && tries > 20) alert('No se pudo importar la lista. ¿Es pública?');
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
  if (e.submitter?.name !== 'queue' && myRole !== 'viewer') socket.emit('video', url);
  else if (list) importList(list);
  else socket.emit('add', [url]);
  $('url').value = '';
};
$('chat').onsubmit = e => { e.preventDefault(); socket.emit('chat', $('text').value); $('text').value = ''; };
$('chip').onclick = () => navigator.clipboard.writeText($('chip').textContent).catch(() => {});
$('invite').onclick = () => navigator.clipboard.writeText(location.href)
  .then(() => $('invite').textContent = 'Enlace copiado')
  .catch(() => prompt('Copia este enlace', location.href));

// ---------- YouTube ----------
let yt, ytReady = false, ytId = null, last = null;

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
window.onYouTubeIframeAPIReady = () => {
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
