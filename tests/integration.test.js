'use strict';

/**
 * Scripted end-to-end game against the engine, no sockets (task 8.2).
 * Night 1 -> Day 1 (nomination, vote, execution) -> Night 2 (kill,
 * same-night Ravenkeeper) -> Day 2 (Demon executed) -> good wins.
 * Requirements: 6.4, 8.5, 9.1.
 */

const engine = require('../engine.js');

describe('scripted end-to-end game', () => {
    it('plays a full game with correct event order and final state', () => {
        const roles = ['Poisoner', 'Imp', 'Empath', 'Monk', 'Ravenkeeper', 'Fortune Teller', 'Chef'];
        let s = engine.createGameState({
            players: roles.map((roleName, i) => ({ id: `p${i + 1}`, name: `P${i + 1}`, roleName })),
            redHerringId: 'p7',
        });
        const all = [];
        const step = (r) => {
            assert.ok(!r.events.some((e) => e.type === 'actionRejected'), JSON.stringify(r.events));
            s = r.state;
            all.push(...r.events);
            return r.events;
        };
        const byId = (id) => s.players.find((p) => p.id === id);

        // ---- Night 1 ----
        step(engine.startGame(s));
        let ev = step(engine.resolveNight(s));
        assert.equal(engine.awaitingPlayer(s), 'p1', 'waits on the Poisoner');
        assert.ok(ev.some((e) => e.type === 'info' && e.payload.type === 'minionInfo'));
        assert.ok(ev.some((e) => e.type === 'info' && e.payload.type === 'demonInfo'));

        step(engine.collectNightChoice(s, 'p6', { targetIds: ['p2', 'p4'] })); // FT chooses early
        step(engine.collectNightChoice(s, 'p1', { targetId: 'p7' })); // poison the Chef
        ev = step(engine.resolveNight(s));
        const chef = ev.find((e) => e.type === 'info' && e.character === 'Chef');
        const ft = ev.find((e) => e.type === 'info' && e.character === 'Fortune Teller');
        assert.equal(ft.payload.answer, 'YES', 'the Imp is one of the FT targets');
        assert.ok(ev.indexOf(chef) < ev.indexOf(ft), 'Chef before Fortune Teller');
        assert.equal(s.phase, 'Day');
        assert.equal(s.day, 1);
        assert.deepEqual(ev[ev.length - 1], { type: 'dawn', day: 1, deaths: [] });

        // ---- Day 1: execute the Poisoner (4 votes of 7 alive, threshold 4) ----
        step(engine.dayAction(s, 'p3', { type: 'nominate', nomineeId: 'p1' }));
        for (const v of ['p3', 'p4', 'p5', 'p6']) step(engine.dayAction(s, v, { type: 'vote', nomineeId: 'p1' }));
        ev = step(engine.endDay(s));
        assert.deepEqual(
            ev.map((e) => e.type),
            ['nominationClosed', 'execution', 'playerDied', 'dayEnded']
        );
        assert.ok(!byId('p1').alive);

        // ---- Night 2: Monk protects the FT, Imp kills the Ravenkeeper ----
        step(engine.beginNight(s));
        step(engine.collectNightChoice(s, 'p4', { targetId: 'p6' }));
        step(engine.collectNightChoice(s, 'p2', { targetId: 'p5' }));
        ev = step(engine.resolveNight(s));
        assert.equal(engine.awaitingPlayer(s), 'p5', 'the dead Ravenkeeper wakes the same night');
        assert.ok(!byId('p5').alive);
        step(engine.collectNightChoice(s, 'p5', { targetId: 'p2' }));
        step(engine.collectNightChoice(s, 'p6', { targetIds: ['p3', 'p7'] }));
        ev = step(engine.resolveNight(s));
        const rk = ev.find((e) => e.type === 'info' && e.character === 'Ravenkeeper');
        assert.equal(rk.payload.target.roleName, 'Imp');
        const ft2 = ev.find((e) => e.type === 'info' && e.character === 'Fortune Teller');
        assert.equal(ft2.payload.answer, 'YES', 'p7 is the red herring');
        assert.deepEqual(ev[ev.length - 1], { type: 'dawn', day: 2, deaths: ['p5'] });

        // ---- Day 2: 5 alive (threshold 3); the Ravenkeeper's ghost vote counts ----
        step(engine.dayAction(s, 'p6', { type: 'nominate', nomineeId: 'p2' }));
        for (const v of ['p5', 'p6', 'p3']) step(engine.dayAction(s, v, { type: 'vote', nomineeId: 'p2' }));
        assert.ok(byId('p5').ghostVoteUsed);
        ev = step(engine.endDay(s));
        assert.deepEqual(
            ev.map((e) => e.type),
            ['nominationClosed', 'execution', 'playerDied', 'gameEnded']
        );
        const ended = ev[ev.length - 1];
        assert.equal(ended.winner, 'good');
        assert.equal(ended.reveal.length, 7);
        assert.equal(s.phase, 'Ended');
        assert.deepEqual(s.pastExecutions.map((e) => e.roleName), ['Poisoner', 'Imp']);
    });
});
