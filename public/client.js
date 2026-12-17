const $ = id => document.getElementById(id);
const video = $('video');
const socket = io({ autoConnect: false });
let state = { url: '', playing: false, time: 0 };
let received = 0, hls;

const room = location.hash.slice(1) || Math.random().toString(36).slice(2, 8);
location.hash = room;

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

socket.on('connect', () => socket.emit('join', { room, name: $('name').value }));
socket.on('state', next => {
  const changed = next.url !== state.url;
  state = next;
  received = performance.now();
  if (changed && state.url) load(state.url);
  else sync();
});

// Solo se avisa al servidor si el cambio lo hizo la persona, no sync()
function send(playing) {
  const time = ytId ? yt.getCurrentTime() : video.currentTime;
  state = { ...state, playing, time };
  received = performance.now();
  socket.emit('control', { playing, time });
}
video.onplay = () => { if (!ytId && !state.playing) send(true); };
video.onpause = () => { if (!ytId && state.playing && video.readyState > 2) send(false); };
video.onseeked = () => { if (!ytId && Math.abs(video.currentTime - expected()) > 1) send(state.playing); };
video.onloadedmetadata = sync;
video.onerror = () => { if (!ytId && video.getAttribute('src')) $('error').hidden = false; };
setInterval(() => { if (ytId || (!video.seeking && video.readyState > 2)) sync(); }, 3000);

$('unblock').onclick = () => { $('unblock').hidden = true; sync(); };

socket.on('chat', ({ name, text }) => {
  const p = document.createElement('p');
  p.textContent = name ? `${name}: ${text}` : text;
  $('messages').append(p);
  $('messages').scrollTop = $('messages').scrollHeight;
});

$('join').onsubmit = e => { e.preventDefault(); $('join').hidden = true; $('app').hidden = false; socket.connect(); };
$('load').onsubmit = e => { e.preventDefault(); socket.emit('video', $('url').value.trim()); $('url').value = ''; };
$('chat').onsubmit = e => { e.preventDefault(); socket.emit('chat', $('text').value); $('text').value = ''; };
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
    playerVars: { playsinline: 1, rel: 0 },
    events: {
      onReady: () => { ytReady = true; if (ytId) loadYT(); },
      onStateChange: ({ data }) => {
        if (!ytId) return;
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
