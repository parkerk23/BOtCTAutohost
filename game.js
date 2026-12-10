'use strict';

/**
 * game.js - GameManager: the Socket.IO adapter around the pure engine
 * (design.md, "Adapter Changes").
 *
 * The manager owns only socket bookkeeping: the lobby, the mapping between
 * stable player ids ('p1', 'p2', ...) and socket ids, and routing engine
 * events to clients. Every rule lives in engine.js.
 *
 * Client channels:
 *   'gameEvent'  one engine event object. Events with `private: true` go
 *                only to the owning player's socket; others go to the room.
 *   'gameState'  public snapshot (phase, day, seats, alive, votes).
 *   'you'        private: your player id, character, ability, team.
 *   'hostStatus' to the host only: whether the night is waiting on someone.
 */

const { Roles } = require('./roles.js');
const engine = require('./engine.js');

const ABILITY = new Map();
for (const group of Object.values(Roles)) {
    for (const role of Object.values(group.roles)) {
        ABILITY.set(role.name, { ability: role.ability, category: group.name });
    }
}

/**
 * Trouble Brewing character counts by player count:
 * [townsfolk, outsiders, minions] (always 1 Demon).
 */
const DISTRIBUTION = {
    5: [3, 0, 1],
    6: [3, 1, 1],
    7: [5, 0, 1],
    8: [5, 1, 1],
    9: [5, 2, 1],
    10: [7, 0, 2],
    11: [7, 1, 2],
    12: [7, 2, 2],
    13: [9, 0, 3],
    14: [9, 1, 3],
    15: [9, 2, 3],
};

function shuffle(arr, rng = Math.random) {
    const out = arr.slice();
    for (let i = out.length - 1; i > 0; i--) {
        const j = Math.floor(rng() * (i + 1));
        [out[i], out[j]] = [out[j], out[i]];
    }
    return out;
}

/**
 * Pick character names for `count` players. The Baron swaps two Townsfolk
 * for two Outsiders (capped by the Outsiders available in roles.js).
 */
function chooseCharacters(count, rng = Math.random) {
    const dist = DISTRIBUTION[count];
    if (!dist) throw new Error(`Unsupported player count: ${count} (5-15 supported)`);
    let [townsfolk, outsiders, minions] = dist;
    const names = (group) => Object.values(group.roles).map((r) => r.name);

    const minionNames = shuffle(names(Roles.MINION), rng).slice(0, minions);
    const outsiderPool = names(Roles.OUTSIDER);
    if (minionNames.includes('Baron')) {
        const extra = Math.min(2, outsiderPool.length - outsiders);
        outsiders += extra;
        townsfolk -= extra;
    }
    return shuffle(
        [
            ...shuffle(names(Roles.TOWNSFOLK), rng).slice(0, townsfolk),
            ...shuffle(outsiderPool, rng).slice(0, outsiders),
            ...minionNames,
            'Imp',
        ],
        rng
    );
}

/**
 * Strip engine-internal detail from a private event before it is sent.
 * "1 of 2" info pairs carry a per-player label that would reveal WHICH
 * revealed player is the stated character; only names and seats go out.
 */
function toClient(ev) {
    if (ev.type !== 'info' || !ev.payload || !Array.isArray(ev.payload.pair)) return ev;
    return Object.assign({}, ev, {
        payload: Object.assign({}, ev.payload, {
            pair: ev.payload.pair.map(({ playerId, name, seat }) => ({ playerId, name, seat })),
        }),
    });
}

class GameManager {
    /**
     * @param {object} [options] {randomRegistration: boolean} Recluse/Spy
     *        misregister on a per-query coin flip instead of always (8.4).
     */
    constructor(gameCode, io, options = {}) {
        this.gameCode = gameCode;
        this.registrationMode = options.randomRegistration ? 'random' : 'default';
        this.io = io;
        this.hostSocketId = null;
        // Lobby / seating: [{playerId, name, socketId, connected}]
        this.seats = [];
        this.nextId = 1;
        this.state = null; // engine GameState once started
    }

    get phase() {
        return this.state ? this.state.phase : 'Lobby';
    }

    // ------------------------------------------------------------------
    // Lobby and connections
    // ------------------------------------------------------------------

    /** @returns {{ok: boolean, message?: string, rejoined?: boolean}} */
    join(socketId, name) {
        const existing = this.seats.find((s) => s.name === name);
        if (this.state) {
            if (existing && !existing.connected) {
                existing.socketId = socketId;
                existing.connected = true;
                return { ok: true, rejoined: true };
            }
            return { ok: false, message: 'Game already in progress' };
        }
        if (existing) return { ok: false, message: 'Name already taken' };
        if (this.seats.length >= 15) return { ok: false, message: 'The game is full (15 players)' };
        this.seats.push({ playerId: `p${this.nextId++}`, name, socketId, connected: true });
        return { ok: true };
    }

    /** A socket disconnected: drop it from the lobby, or mark it away mid-game. */
    disconnect(socketId) {
        const seat = this.seatBySocket(socketId);
        if (!seat) return false;
        if (this.state) {
            seat.connected = false;
        } else {
            this.seats = this.seats.filter((s) => s !== seat);
        }
        return true;
    }

    seatBySocket(socketId) {
        return this.seats.find((s) => s.socketId === socketId) || null;
    }

    seatById(playerId) {
        return this.seats.find((s) => s.playerId === playerId) || null;
    }

    hasSocket(socketId) {
        return this.hostSocketId === socketId || Boolean(this.seatBySocket(socketId));
    }

    lobbyList() {
        return this.seats.map((s) => ({ playerId: s.playerId, name: s.name, connected: s.connected }));
    }

    // ------------------------------------------------------------------
    // Game flow
    // ------------------------------------------------------------------

    /** @returns {{ok: boolean, message?: string}} */
    start(rng = Math.random) {
        if (this.state) return { ok: false, message: 'The game has already started' };
        if (this.seats.length < 5) {
            return { ok: false, message: 'Not enough players (minimum 5 required)' };
        }
        if (!DISTRIBUTION[this.seats.length]) {
            return { ok: false, message: 'Too many players (maximum 15)' };
        }
        const seated = shuffle(this.seats, rng);
        const characters = chooseCharacters(seated.length, rng);
        this.seats = seated;
        this.state = engine.createGameState({
            players: seated.map((s, i) => ({ id: s.playerId, name: s.name, roleName: characters[i] })),
            rng,
            registrationMode: this.registrationMode,
        });
        for (const seat of this.seats) this.sendYou(seat.playerId);

        this.apply(engine.startGame(this.state));
        this.apply(engine.resolveNight(this.state));
        return { ok: true };
    }

    /** A player's night choice: collect it, then resolve as far as possible. */
    nightChoice(socketId, choice) {
        const seat = this.seatBySocket(socketId);
        if (!seat || !this.state) return;
        this.apply(engine.collectNightChoice(this.state, seat.playerId, choice));
        if (this.state.phase === 'Night') {
            this.apply(engine.resolveNight(this.state));
        }
    }

    /** {type: 'nominate'|'vote'|'slay', ...} from a player. */
    dayAction(socketId, action) {
        const seat = this.seatBySocket(socketId);
        if (!seat || !this.state) return;
        this.apply(engine.dayAction(this.state, seat.playerId, action));
    }

    /** Host-only controls. */
    hostCommand(socketId, command) {
        if (socketId !== this.hostSocketId || !this.state) return;
        switch (command) {
            case 'endDay':
                this.apply(engine.endDay(this.state));
                break;
            case 'beginNight':
                if (this.state.phase === 'Day') {
                    if (!this.state.dayEnded) this.apply(engine.endDay(this.state));
                    if (this.state.phase === 'Day') {
                        this.apply(engine.beginNight(this.state));
                        this.apply(engine.resolveNight(this.state));
                    }
                }
                break;
            case 'skipStalled':
                if (this.state.phase === 'Night') {
                    this.apply(engine.resolveNight(this.state, { skipCurrent: true }));
                }
                break;
            default:
                break;
        }
    }

    // ------------------------------------------------------------------
    // Event routing
    // ------------------------------------------------------------------

    /** Adopt an engine result and broadcast its events and the new state. */
    apply({ state, events }) {
        this.state = state;
        for (const ev of events) {
            if (ev.private) {
                const seat = this.seatById(ev.playerId);
                if (seat && seat.socketId) this.io.to(seat.socketId).emit('gameEvent', toClient(ev));
                if (ev.type === 'roleChanged') this.sendYou(ev.playerId);
            } else if (ev.type === 'playerDied' && ev.phase === 'Night' && state.phase !== 'Ended') {
                // Night deaths (and their cause: demon kill vs. starpass) stay
                // secret; the dawn event announces who died.
                continue;
            } else {
                this.io.to(this.gameCode).emit('gameEvent', ev);
            }
        }
        this.broadcastState();
    }

    /** Public snapshot: never includes characters until the game ends. */
    publicState() {
        const s = this.state;
        if (!s) return { phase: 'Lobby', players: this.lobbyList() };
        const ended = s.phase === 'Ended';
        return {
            phase: s.phase,
            day: s.day,
            night: s.night,
            dayEnded: s.dayEnded,
            threshold: engine.voteThreshold(s),
            players: s.players
                .slice()
                .sort((a, b) => a.seat - b.seat)
                .map((p) => ({
                    playerId: p.id,
                    name: p.name,
                    seat: p.seat,
                    alive: p.alive,
                    ghostVoteUsed: p.ghostVoteUsed,
                    connected: Boolean(this.seatById(p.id) && this.seatById(p.id).connected),
                    roleName: ended ? p.role.name : undefined,
                })),
            currentNomination: s.currentNomination,
            nominations: s.nominations,
            nominatedToday: s.nominatedToday,
            winCondition: s.winCondition,
        };
    }

    broadcastState() {
        this.io.to(this.gameCode).emit('gameState', this.publicState());
        if (this.hostSocketId) {
            const waiting = this.state ? engine.awaitingPlayer(this.state) : null;
            this.io.to(this.hostSocketId).emit('hostStatus', {
                waitingOnPlayer: Boolean(waiting),
                connected: waiting ? Boolean(this.seatById(waiting) && this.seatById(waiting).connected) : null,
            });
        }
    }

    /** Private: tell a player who they are. */
    sendYou(playerId) {
        const seat = this.seatById(playerId);
        if (!seat || !seat.socketId || !this.state) return;
        const p = this.state.players.find((x) => x.id === playerId);
        const meta = ABILITY.get(p.role.name) || {};
        this.io.to(seat.socketId).emit('you', {
            playerId,
            name: p.name,
            roleName: p.role.name,
            team: p.role.team,
            category: meta.category,
            ability: meta.ability,
        });
    }

    /** Re-send everything a (re)joining socket needs. */
    resync(socketId) {
        const seat = this.seatBySocket(socketId);
        if (seat && this.state) this.sendYou(seat.playerId);
        this.io.to(socketId).emit('gameState', this.publicState());
        if (seat && this.state && engine.awaitingPlayer(this.state) === seat.playerId) {
            // Re-prompt a player the night is waiting on.
            this.state = Object.assign({}, this.state, {
                woken: this.state.woken.filter((k) => !k.endsWith(`:${seat.playerId}`)),
            });
            this.apply(engine.resolveNight(this.state));
        }
    }
}

module.exports = { GameManager, chooseCharacters, DISTRIBUTION };
