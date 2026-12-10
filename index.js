// index.js - Express + Socket.IO server. Rooms, joining and game-code lookup
// live here; every game rule is routed through GameManager -> engine.js.
const express = require('express');
const http = require('http');
const path = require('path');
const { Server } = require('socket.io');
const { GameManager } = require('./game.js');

const app = express();
const server = http.createServer(app);
const io = new Server(server);
const games = {};

app.use(express.static(path.join(__dirname, 'public')));
app.get('/host', (req, res) => res.sendFile(path.join(__dirname, 'public', 'host.html')));
app.get('/', (req, res) => res.sendFile(path.join(__dirname, 'public', 'player.html')));

function gameForSocket(socketId) {
    return Object.values(games).find((g) => g.hasSocket(socketId)) || null;
}

function broadcastLobby(game) {
    io.to(game.gameCode).emit('playerListUpdate', game.lobbyList());
    if (game.hostSocketId) io.to(game.hostSocketId).emit('playerListUpdate', game.lobbyList());
}

io.on('connection', (socket) => {
    socket.on('createGame', ({ gameCode, randomRegistration } = {}) => {
        const code = String(gameCode || '').trim().toUpperCase();
        if (!code) return socket.emit('gameCreated', { success: false, message: 'Missing game code' });
        if (games[code]) return socket.emit('gameCreated', { success: false, message: 'Game code already exists' });
        const game = new GameManager(code, io, { randomRegistration: Boolean(randomRegistration) });
        game.hostSocketId = socket.id;
        games[code] = game;
        socket.join(code);
        socket.emit('gameCreated', { success: true, gameCode: code });
        broadcastLobby(game);
    });

    socket.on('joinGame', ({ gameCode, playerName } = {}) => {
        const code = String(gameCode || '').trim().toUpperCase();
        const name = String(playerName || '').trim();
        const game = games[code];
        if (!game) return socket.emit('joinedGame', { success: false, message: 'Game not found' });
        if (!name) return socket.emit('joinedGame', { success: false, message: 'Enter a name' });
        const result = game.join(socket.id, name);
        if (!result.ok) return socket.emit('joinedGame', { success: false, message: result.message });
        socket.join(code);
        socket.emit('joinedGame', { success: true, gameCode: code, rejoined: Boolean(result.rejoined) });
        broadcastLobby(game);
        if (result.rejoined) game.resync(socket.id);
    });

    socket.on('startGame', () => {
        const game = gameForSocket(socket.id);
        if (!game || game.hostSocketId !== socket.id) {
            return socket.emit('startGameError', { message: 'Only the host can start the game' });
        }
        const result = game.start();
        if (!result.ok) socket.emit('startGameError', { message: result.message });
    });

    // Typed payloads (task 7.2): one message for every night choice and
    // one for every day action.
    socket.on('nightChoice', (choice) => {
        const game = gameForSocket(socket.id);
        if (game) game.nightChoice(socket.id, choice);
    });

    socket.on('dayAction', (action) => {
        const game = gameForSocket(socket.id);
        if (game) game.dayAction(socket.id, action);
    });

    socket.on('hostCommand', ({ command } = {}) => {
        const game = gameForSocket(socket.id);
        if (game) game.hostCommand(socket.id, command);
    });

    socket.on('disconnect', () => {
        for (const game of Object.values(games)) {
            if (game.hostSocketId === socket.id) {
                game.hostSocketId = null;
            } else if (game.disconnect(socket.id)) {
                if (game.state) game.broadcastState();
                else broadcastLobby(game);
            }
        }
    });
});

const PORT = process.env.PORT || 3000;
server.listen(PORT, () => {
    console.log(`Server listening on http://localhost:${PORT}`);
});
