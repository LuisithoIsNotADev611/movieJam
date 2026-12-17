const express = require('express');
const http = require('http');
const { Server } = require('socket.io');

const app = express();
const server = http.createServer(app);
const io = new Server(server);
app.use(express.static(__dirname + '/public'));

const rooms = new Map(); // se guarda en memoria: se borra al reiniciar

// Segundo en el que va la sala ahora mismo
const now = r => r.time + (r.playing ? (Date.now() - r.at) / 1000 : 0);
const snapshot = r => ({ url: r.url, playing: r.playing, time: now(r) });

io.on('connection', socket => {
  let id, name;
  const room = () => rooms.get(id);
  const system = text => io.to(id).emit('chat', { text });

  socket.on('join', data => {
    if (id || !data) return;
    id = String(data.room).slice(0, 40);
    name = String(data.name).trim().slice(0, 20) || 'Invitado';
    if (!rooms.has(id)) rooms.set(id, { url: '', playing: false, time: 0, at: Date.now() });
    socket.join(id);
    socket.emit('state', snapshot(room()));
    system(`${name} entró a la sala`);
  });

  socket.on('video', url => {
    if (!room() || !/^https?:\/\//i.test(url)) return;
    Object.assign(room(), { url, playing: false, time: 0, at: Date.now() });
    io.to(id).emit('state', snapshot(room()));
    system(`${name} puso un video`);
  });

  socket.on('control', c => {
    if (!room() || !c || !Number.isFinite(c.time)) return;
    Object.assign(room(), { playing: !!c.playing, time: c.time, at: Date.now() });
    socket.to(id).emit('state', snapshot(room()));
  });

  socket.on('chat', text => {
    text = String(text).trim().slice(0, 500);
    if (room() && text) io.to(id).emit('chat', { name, text });
  });

  socket.on('disconnect', () => {
    if (!id) return;
    system(`${name} salió`);
    if (!io.sockets.adapter.rooms.has(id)) rooms.delete(id);
  });
});

const port = process.env.PORT || 3000;
server.listen(port, () => console.log(`movieJam en http://localhost:${port}`));
