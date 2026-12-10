'use strict';

/**
 * Example-based tests (task 8.1) plus adapter routing checks for the
 * GameManager (task 7.1).
 * Requirements: 1.1, 4.3, 5.4, 6.1, 6.2, 8.4, 8.6, 9.3, 9.4.
 */

const fs = require('fs');
const path = require('path');
const engine = require('../engine.js');
const info = require('../info.js');
const { GameManager, chooseCharacters, DISTRIBUTION } = require('../game.js');

const fixedRng = () => 0;

function game(roleNames, redHerringIndex) {
    const players = roleNames.map((roleName, i) => ({ id: `p${i + 1}`, name: `P${i + 1}`, roleName }));
    const rhIndex =
        redHerringIndex != null
            ? redHerringIndex
            : roleNames.findIndex((r) => !/^(Imp|Poisoner|Spy|Baron|Scarlet Woman)$/.test(r));
    return engine.createGameState({ players, redHerringId: `p${rhIndex + 1}` });
}

/** Apply a sequence of engine steps, collecting all events. */
function run(state, steps) {
    let s = state;
    const events = [];
    for (const step of steps) {
        const r = step(s);
        s = r.state;
        events.push(...r.events);
    }
    return { state: s, events };
}

const wakes = (events) => events.filter((e) => e.type === 'wake').map((e) => `${e.character}:${e.kind}`);
const byId = (s, id) => s.players.find((p) => p.id === id);

const FULL = [
    'Poisoner', 'Imp', 'Washerwoman', 'Librarian', 'Investigator', 'Chef',
    'Empath', 'Fortune Teller', 'Butler', 'Spy', 'Monk', 'Undertaker', 'Ravenkeeper',
];

describe('night wake sequences (Reqs 6.1, 6.2)', () => {
    it('first night wakes in the official order', () => {
        const { events } = run(game(FULL), [engine.startGame, (s) => engine.resolveNight(s, { force: true, rng: fixedRng })]);
        assert.deepEqual(wakes(events), [
            'Poisoner:minion-info', 'Spy:minion-info', 'Imp:demon-info',
            'Poisoner:act', 'Washerwoman:info', 'Librarian:info', 'Investigator:info',
            'Chef:info', 'Empath:info', 'Fortune Teller:act', 'Butler:act', 'Spy:info',
        ]);
    });

    it('later nights wake in the official order and skip first-night-only characters', () => {
        const { events } = run(game(FULL), [
            engine.startGame,
            (s) => engine.resolveNight(s, { force: true, rng: fixedRng }),
            engine.endDay,
            engine.beginNight,
            (s) => engine.resolveNight(s, { force: true, rng: fixedRng }),
        ]);
        const night2 = events.slice(events.findIndex((e) => e.type === 'phase' && e.night === 2));
        assert.deepEqual(wakes(night2), [
            'Poisoner:act', 'Monk:act', 'Imp:act', 'Empath:info', 'Fortune Teller:act',
            'Undertaker:info', 'Butler:act', 'Spy:info',
        ]);
    });

    it('games under 7 players skip minion and demon info', () => {
        const { events } = run(game(['Poisoner', 'Imp', 'Chef', 'Empath', 'Monk']), [
            engine.startGame,
            (s) => engine.resolveNight(s, { force: true }),
        ]);
        assert.ok(!wakes(events).some((w) => w.endsWith('-info') && !w.endsWith(':info')));
    });

    it('rejects a choice for a slot that has already resolved', () => {
        let s = run(game(FULL), [engine.startGame]).state;
        s = engine.collectNightChoice(s, 'p1', { targetId: 'p3' }).state;
        s = engine.resolveNight(s).state; // now waiting on the Fortune Teller
        const r = engine.collectNightChoice(s, 'p1', { targetId: 'p4' });
        assert.equal(r.events[0].type, 'actionRejected');
        assert.equal(r.state, s);
    });
});

describe('poison resolves before info (Req 4.3)', () => {
    it('a Poisoner choice on night 1 falsifies that night\'s Empath info', () => {
        // Seats: Empath between Imp and Monk -> true count 1.
        let s = run(game(['Poisoner', 'Imp', 'Empath', 'Monk', 'Chef']), [engine.startGame]).state;
        s = engine.collectNightChoice(s, 'p1', { targetId: 'p3' }).state;
        const { events } = engine.resolveNight(s, { force: true });
        const empath = events.find((e) => e.type === 'info' && e.character === 'Empath');
        assert.notEqual(empath.payload.count, 1, 'poisoned Empath gets a false count');
        const order = events.map((e) => e.type);
        assert.ok(order.indexOf('poisonApplied') < events.indexOf(empath));
    });
});

describe('Virgin trigger (Reqs 5.4, 8.4)', () => {
    function day1(roles) {
        return run(game(roles), [engine.startGame, (s) => engine.resolveNight(s, { force: true })]).state;
    }

    it('a Townsfolk nominating the Virgin is executed immediately', () => {
        const s = day1(['Virgin', 'Imp', 'Chef', 'Empath', 'Monk']);
        const r = engine.dayAction(s, 'p3', { type: 'nominate', nomineeId: 'p1' });
        assert.ok(!byId(r.state, 'p3').alive);
        assert.ok(r.state.dayEnded);
        assert.equal(r.state.pastExecutions[0].playerId, 'p3');
    });

    it('a Recluse nominating the Virgin registers as a Townsfolk and is executed', () => {
        const s = day1(['Virgin', 'Imp', 'Recluse', 'Empath', 'Monk']);
        const r = engine.dayAction(s, 'p3', { type: 'nominate', nomineeId: 'p1' });
        assert.ok(!byId(r.state, 'p3').alive);
    });

    it('an Outsider or Minion nominator is not executed, and the trigger is spent', () => {
        const s = day1(['Virgin', 'Imp', 'Butler', 'Baron', 'Monk', 'Chef']);
        const r = engine.dayAction(s, 'p4', { type: 'nominate', nomineeId: 'p1' });
        assert.ok(byId(r.state, 'p4').alive);
        assert.ok(byId(r.state, 'p1').virginTriggered);
    });
});

describe('game-ending executions (Reqs 8.6, 9.3, 9.4)', () => {
    function dayWith(roles) {
        return run(game(roles), [engine.startGame, (s) => engine.resolveNight(s, { force: true })]).state;
    }

    it('executing the Saint ends the game for evil', () => {
        let s = dayWith(['Saint', 'Imp', 'Chef', 'Empath', 'Monk']);
        s = engine.dayAction(s, 'p3', { type: 'nominate', nomineeId: 'p1' }).state;
        for (const v of ['p2', 'p3', 'p4']) s = engine.dayAction(s, v, { type: 'vote', nomineeId: 'p1' }).state;
        const r = engine.endDay(s);
        assert.equal(r.state.phase, 'Ended');
        assert.equal(r.state.winCondition.winner, 'evil');
    });

    it('Mayor alive, 3 alive, no execution: good wins at day end', () => {
        let s = dayWith(['Mayor', 'Imp', 'Chef', 'Empath', 'Monk']);
        byId(s, 'p4').alive = false;
        byId(s, 'p5').alive = false;
        const r = engine.endDay(s);
        assert.equal(r.state.winCondition.winner, 'good');
    });

    it('a poisoned Mayor does not win', () => {
        let s = dayWith(['Mayor', 'Imp', 'Chef', 'Empath', 'Monk']);
        byId(s, 'p4').alive = false;
        byId(s, 'p5').alive = false;
        byId(s, 'p1').poisonedUntil = `day${s.day}`;
        assert.equal(engine.endDay(s).state.phase, 'Day');
    });

    it('a tie for the most votes executes nobody', () => {
        let s = dayWith(['Chef', 'Imp', 'Monk', 'Empath', 'Soldier']);
        s = engine.dayAction(s, 'p1', { type: 'nominate', nomineeId: 'p3' }).state;
        for (const v of ['p1', 'p2', 'p3']) s = engine.dayAction(s, v, { type: 'vote', nomineeId: 'p3' }).state;
        s = engine.dayAction(s, 'p4', { type: 'nominate', nomineeId: 'p5' }).state;
        for (const v of ['p1', 'p4', 'p5']) s = engine.dayAction(s, v, { type: 'vote', nomineeId: 'p5' }).state;
        const r = engine.endDay(s);
        assert.ok(r.state.players.every((p) => p.alive));
        assert.equal(r.state.executedToday, null);
    });

    it('the gameEnded event reveals every character', () => {
        const s = dayWith(['Chef', 'Imp', 'Monk', 'Empath', 'Soldier']);
        const r = engine.executePlayer(s, 'p2');
        const ended = r.events.find((e) => e.type === 'gameEnded');
        assert.deepEqual(
            ended.reveal.map((x) => x.roleName),
            ['Chef', 'Imp', 'Monk', 'Empath', 'Soldier']
        );
    });
});

describe('Undertaker only learns the previous day\'s execution (Req 3.3)', () => {
    it('no execution yesterday -> "no execution", even after an earlier one', () => {
        let s = game(['Undertaker', 'Imp', 'Chef', 'Empath', 'Monk', 'Soldier']);
        s = run(s, [engine.startGame, (x) => engine.resolveNight(x, { force: true })]).state;
        s = engine.executePlayer(s, 'p3').state; // day 1 execution
        s = run(s, [engine.endDay, engine.beginNight, (x) => engine.resolveNight(x, { force: true })]).state;
        s = run(s, [engine.endDay, engine.beginNight]).state; // day 2: none
        const { events } = engine.resolveNight(s, { force: true });
        const ut = events.find((e) => e.type === 'info' && e.character === 'Undertaker');
        assert.equal(ut.payload.executed, null);
    });
});

describe('no duplicate method definitions (Req 1.1)', () => {
    it('game.js and engine.js define each method or function once', () => {
        for (const file of ['game.js', 'engine.js', 'info.js', 'registration.js', 'win.js']) {
            const src = fs.readFileSync(path.join(__dirname, '..', file), 'utf8');
            const names = [];
            for (const m of src.matchAll(/^function\s+([A-Za-z_$][\w$]*)/gm)) names.push(m[1]);
            for (const m of src.matchAll(/^ {4}([A-Za-z_$][\w$]*)\s*\([^)]*\)\s*\{/gm)) {
                if (!['if', 'for', 'while', 'switch', 'catch', 'function'].includes(m[1])) names.push(m[1]);
            }
            const dupes = names.filter((n, i) => names.indexOf(n) !== i);
            assert.deepEqual(dupes, [], `${file} duplicates`);
        }
    });
});

describe('character distribution', () => {
    it('every supported player count yields exactly one Imp and the right total', () => {
        for (const n of Object.keys(DISTRIBUTION).map(Number)) {
            for (let k = 0; k < 20; k++) {
                const chars = chooseCharacters(n);
                assert.equal(chars.length, n);
                assert.equal(chars.filter((c) => c === 'Imp').length, 1);
                assert.equal(new Set(chars).size, n, 'no duplicate characters');
            }
        }
    });
});

// ---------------------------------------------------------------------------
// GameManager routing (task 7.1) with a fake Socket.IO server
// ---------------------------------------------------------------------------

function fakeIo() {
    const sent = [];
    return {
        sent,
        to(target) {
            return { emit: (channel, payload) => sent.push({ target, channel, payload }) };
        },
    };
}

function startedManager(n = 7) {
    const io = fakeIo();
    const gm = new GameManager('ROOM', io);
    gm.hostSocketId = 'host';
    for (let i = 1; i <= n; i++) gm.join(`s${i}`, `Name${i}`);
    assert.ok(gm.start().ok);
    return { gm, io };
}

describe('GameManager routing', () => {
    it('sends private events only to their owner and never leaks characters publicly', () => {
        const { gm, io } = startedManager();
        const socketOf = (pid) => gm.seatById(pid).socketId;
        for (const m of io.sent) {
            if (m.channel === 'gameEvent' && m.payload.private) {
                assert.equal(m.target, socketOf(m.payload.playerId));
            }
            if (m.channel === 'gameState') {
                assert.ok(m.payload.players.every((p) => p.roleName === undefined));
            }
            if (m.channel === 'you') {
                assert.equal(m.target, socketOf(m.payload.playerId));
            }
        }
    });

    it('strips the which-one-is-it labels from "1 of 2" info', () => {
        const { io } = startedManager(10);
        for (const m of io.sent) {
            const pair = m.channel === 'gameEvent' && m.payload.payload && m.payload.payload.pair;
            if (pair) assert.ok(pair.every((e) => e.label === undefined));
        }
    });

    it('withholds night deaths until dawn', () => {
        const io = fakeIo();
        const gm = new GameManager('ROOM', io);
        for (let i = 1; i <= 5; i++) gm.join(`s${i}`, `N${i}`);
        gm.start();
        gm.state = engine.resolveNight(gm.state, { force: true }).state;
        gm.hostCommand('nobody', 'endDay'); // ignored: not the host
        gm.hostSocketId = 'host';
        gm.hostCommand('host', 'beginNight');
        const impId = gm.state.players.find((p) => p.role.name === 'Imp').id;
        const victim = gm.state.players.find((p) => p.role.name !== 'Imp' && p.role.name !== 'Soldier');
        io.sent.length = 0;
        // Drive the night: everyone the night waits on acts or is skipped.
        for (let guard = 0; guard < 20 && gm.state.phase === 'Night'; guard++) {
            const waiting = engine.awaitingPlayer(gm.state);
            if (waiting === impId) gm.nightChoice(gm.seatById(impId).socketId, { targetId: victim.id });
            else gm.hostCommand('host', 'skipStalled');
        }
        const publicDeaths = io.sent.filter(
            (m) => m.target === 'ROOM' && m.channel === 'gameEvent' && m.payload.type === 'playerDied'
        );
        assert.equal(publicDeaths.length, 0);
        const dawn = io.sent.find((m) => m.channel === 'gameEvent' && m.payload.type === 'dawn');
        assert.ok(dawn, 'dawn announced');
    });

    it('lets a disconnected player rejoin by name mid-game', () => {
        const { gm } = startedManager(5);
        gm.disconnect('s1');
        assert.ok(!gm.join('other', 'Stranger').ok);
        const r = gm.join('s1-new', 'Name1');
        assert.ok(r.ok && r.rejoined);
        assert.equal(gm.seatBySocket('s1-new').name, 'Name1');
    });
});

describe('random registration mode (task 8.4)', () => {
    const registration = require('../registration.js');

    it('is off by default: the Recluse always registers evil', () => {
        const s = game(['Recluse', 'Imp', 'Chef', 'Empath', 'Monk']);
        assert.equal(s.registrationMode, 'default');
        for (let i = 0; i < 50; i++) assert.ok(registration.registersAs(s.players[0], 'evil', 'Empath', s));
    });

    it('when on, Recluse and Spy misregister on some queries and not others', () => {
        const players = ['Recluse', 'Imp', 'Spy', 'Empath', 'Monk'].map((roleName, i) => ({
            id: `p${i + 1}`, name: `P${i + 1}`, roleName,
        }));
        const s = engine.createGameState({ players, redHerringId: 'p4', registrationMode: 'random' });
        const flips = (p, team) => {
            const seen = new Set();
            for (let i = 0; i < 200; i++) seen.add(registration.registersAs(p, team, 'Empath', s));
            return seen.size;
        };
        assert.equal(flips(s.players[0], 'evil'), 2, 'Recluse sometimes evil, sometimes good');
        assert.equal(flips(s.players[2], 'good'), 2, 'Spy sometimes good, sometimes evil');
    });

    it('a GameManager created with randomRegistration passes the mode to the engine', () => {
        const gm = new GameManager('R', fakeIo(), { randomRegistration: true });
        for (let i = 1; i <= 5; i++) gm.join(`s${i}`, `N${i}`);
        gm.start();
        assert.equal(gm.state.registrationMode, 'random');
    });
});

// Keep the info import referenced (shared module sanity).
assert.ok(typeof info.washerwomanInfo === 'function');
