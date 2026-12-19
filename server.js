const express = require('express');
const http = require('http');
const { Server } = require('socket.io');

const app = express();
const server = http.createServer(app);
const io = new Server(server);
app.use(express.static(__dirname + '/public'));

const rooms = new Map(); // en memoria: se borra al reiniciar
const colors = ['#ffc857', '#6ee7b7', '#7dd3fc', '#f9a8d4', '#c4b5fd', '#fca5a5', '#bef264', '#fdba74'];
// comando: [texto, icono que sale en pantalla]
const actions = {
  bonk: ['le ha pegado a', '🔨💥'], abrazo: ['abraza a', '🤗'], tomate: ['le lanzó un tomate a', '🍅'],
  aplauso: ['aplaude a', '👏'], beso: ['le dio un beso a', '😘'], patada: ['le dio una patada a', '🦶💢'],
  pastel: ['le lanzó un pastel a', '🎂'], cosquillas: ['le hace cosquillas a', '🤭'], saludo: ['saluda a', '👋'],
  pizza: ['le regaló una pizza a', '🍕'], fantasma: ['asustó a', '👻'], cohete: ['lanzó a la luna a', '🚀'],
  corazon: ['le manda amor a', '💖'], palomitas: ['le pasó las palomitas a', '🍿'], shh: ['manda callar a', '🤫'],
};
const help = 'Con @alguien: /' + Object.keys(actions).join(', /') + '. Sin nadie: /dado, /moneda, /ayuda';
const groups = [
  { name: 'Favoritas', emojis: ['😂', '❤️', '😮', '😢', '🔥', '👏'] },
  { name: 'Gatos', emojis: ['😺', '😹', '😻', '🙀', '😿', '😾', '🐱', '🐈'] },
  { name: 'De cine', emojis: ['🍿', '🎬', '😴', '🥱', '🤯', '😱', '👀', '🥺', '😭', '💀', '🤣', '🥰', '😡', '🙌', '🫶', '🤡', '👍', '👎'] },
];
const emojis = groups.flatMap(g => g.emojis);
const commands = [
  ...Object.entries(actions).map(([name, [hint, icon]]) => ({ name, icon, hint: hint + ' @alguien', target: true })),
  { name: 'dado', icon: '🎲', hint: 'lanza un dado', target: false },
  { name: 'moneda', icon: '🪙', hint: 'cara o cruz', target: false },
  { name: 'ayuda', icon: '❓', hint: 'lista los comandos', target: false },
];
const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const code = () => Array.from({ length: 6 }, () => alphabet[Math.floor(Math.random() * alphabet.length)]).join('');
const isUrl = u => typeof u === 'string' && u.length < 500 && /^https?:\/\//i.test(u);

const now = r => r.time + (r.playing ? (Date.now() - r.at) / 1000 : 0);
const snapshot = r => ({ n: r.n, url: r.url, playing: r.playing, time: now(r) });

function play(r, url, autoplay) {
  Object.assign(r, { n: r.n + 1, url, playing: autoplay, time: 0, at: Date.now() });
  io.to(r.id).emit('state', snapshot(r));
}
const sendQueue = r => io.to(r.id).emit('queue', r.queue);
const sendUsers = r => io.to(r.id).emit('users',
  [...r.users].map(([id, u]) => ({ id, name: u.name, color: u.color, role: u.role })));

async function setTitle(r, item) {
  if (!/^https?:\/\/((www|m|music)\.)?(youtube\.com|youtu\.be)\//i.test(item.url)) return;
  try {
    const res = await fetch('https://www.youtube.com/oembed?format=json&url=' + encodeURIComponent(item.url));
    item.title = (await res.json()).title;
    sendQueue(r);
  } catch { /* se queda el enlace como título */ }
}

io.on('connection', socket => {
  let r, me, lastFx = 0, lastEmoji = 0;
  const system = text => io.to(r.id).emit('chat', { text });
  const manager = () => me && me.role !== 'viewer';

  socket.on('join', data => {
    if (me || !data) return;
    const token = String(data.token).slice(0, 60);
    let id = String(data.room || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 12);
    if (data.create) do id = code(); while (rooms.has(id));
    r = rooms.get(id);
    if (!r && !data.create) return socket.emit('joinError', 'No encontramos esa sala. Revisa el código o crea una nueva.');
    clearTimeout(r?.timer);
    if (!r) rooms.set(id, r = { id, owner: token, admins: new Set(), users: new Map(), queue: [],
      n: 0, url: '', playing: false, time: 0, at: Date.now(), next: 1 });
    const base = String(data.name).replace(/[^\p{L}\p{N}_-]/gu, '').slice(0, 16) || 'Invitado';
    const taken = name => [...r.users.values()].some(u => u.name.toLowerCase() === name.toLowerCase());
    let name = base;
    for (let i = 2; taken(name); i++) name = base + i;
    const used = [...r.users.values()].map(u => u.color);
    me = { name, token, color: colors.find(c => !used.includes(c)) || colors[r.users.size % colors.length],
      role: token === r.owner ? 'owner' : r.admins.has(token) ? 'admin' : 'viewer' };
    r.users.set(socket.id, me);
    socket.join(id);
    socket.emit('joined', { room: id });
    socket.emit('config', { commands, groups });
    socket.emit('state', snapshot(r));
    socket.emit('queue', r.queue);
    sendUsers(r);
    system(`${name} entró a la sala`);
  });

  socket.on('video', url => {
    if (manager() && isUrl(url)) play(r, url, false);
  });

  socket.on('control', c => {
    if (!manager() || !c || c.n !== r.n || !Number.isFinite(c.time)) return;
    Object.assign(r, { playing: !!c.playing, time: c.time, at: Date.now() });
    socket.to(r.id).emit('state', snapshot(r));
  });

  // Todos pueden proponer videos; solo dueño y admins los quitan o reproducen
  socket.on('add', urls => {
    if (!me || !Array.isArray(urls)) return;
    for (const url of urls.filter(isUrl).slice(0, 200 - r.queue.length)) {
      const item = { id: r.next++, url, title: url, by: me.name };
      r.queue.push(item);
      if (urls.length <= 30) setTitle(r, item);
    }
    sendQueue(r);
  });

  function take(id) {
    const i = r.queue.findIndex(q => q.id === id);
    return i < 0 ? null : r.queue.splice(i, 1)[0];
  }
  socket.on('remove', id => { if (manager() && take(id)) sendQueue(r); });
  socket.on('playItem', id => {
    const item = manager() && take(id);
    if (item) { play(r, item.url, true); sendQueue(r); }
  });
  socket.on('playFirst', () => {
    if (manager() && r.queue.length) { play(r, r.queue.shift().url, true); sendQueue(r); }
  });
  socket.on('ended', n => {
    if (!manager() || n !== r.n || !r.queue.length) return;
    play(r, r.queue.shift().url, true);
    sendQueue(r);
  });

  socket.on('role', id => {
    const u = me?.role === 'owner' && r.users.get(id);
    if (!u || u.role === 'owner') return;
    u.role = u.role === 'admin' ? 'viewer' : 'admin';
    u.role === 'admin' ? r.admins.add(u.token) : r.admins.delete(u.token);
    sendUsers(r);
    system(`${u.name} ahora es ${u.role === 'admin' ? 'admin' : 'espectador'}`);
  });

  socket.on('chat', text => {
    if (!me) return;
    text = String(text).trim().slice(0, 500);
    if (!text) return;
    const command = text.match(/^\/(\S+)\s*@?(\S*)/);
    if (!command) return io.to(r.id).emit('chat', { name: me.name, color: me.color, text });
    const action = command[1].toLowerCase(), target = command[2];
    const say = t => io.to(r.id).emit('chat', { text: t });
    if (action === 'ayuda') return socket.emit('chat', { text: help });
    if (action === 'dado') return say(`🎲 ${me.name} sacó un ${1 + Math.floor(Math.random() * 6)}`);
    if (action === 'moneda') return say(`🪙 ${me.name} lanzó una moneda: ${Math.random() < 0.5 ? 'cara' : 'cruz'}`);
    const to = [...r.users.values()].find(u => u.name.toLowerCase() === target.toLowerCase());
    if (!Object.hasOwn(actions, action) || !to)
      return socket.emit('chat', { text: `No entendí ese comando. ${help}` });
    if (Date.now() - lastFx < 4000) return socket.emit('chat', { text: 'Espera unos segundos' });
    lastFx = Date.now();
    const message = `@${me.name} ${actions[action][0]} @${to.name}`;
    io.to(r.id).emit('fx', { action, icon: actions[action][1], text: message });
    system(message);
  });

  socket.on('emoji', e => {
    if (!me || !emojis.includes(e) || Date.now() - lastEmoji < 250) return;
    lastEmoji = Date.now();
    io.to(r.id).emit('emoji', e);
  });

  socket.on('disconnect', () => {
    if (!me) return;
    r.users.delete(socket.id);
    if (!r.users.size) { r.timer = setTimeout(() => rooms.delete(r.id), 120000); r.timer.unref(); return; }
    system(`${me.name} salió`);
    // Si no queda nadie con permisos, el siguiente pasa a ser admin
    const users = [...r.users.values()];
    if (users.every(u => u.role === 'viewer')) { users[0].role = 'admin'; r.admins.add(users[0].token); }
    sendUsers(r);
  });
});

const port = process.env.PORT || 3000;
server.listen(port, () => console.log(`movieJam en http://localhost:${port}`));
