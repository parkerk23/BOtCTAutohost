/**
 * Unit + property tests for engine.js (task 2.1).
 * Covers the GameState factory, phase helpers, and the poison lifecycle
 * (Req 4.1) plus red herring selection from good players (Req 5.3).
 */

'use strict';

const fc = require('fast-check');
const engine = require('../engine.js');

function makePlayers(names) {
    const rolePool = [
        'Washerwoman',
        'Monk',
        'Librarian',
        'Empath',
        'Fortune Teller',
        'Undertaker',
        'Chef',
        'Investigator',
        'Virgin',
        'Saint',
        'Recluse',
        'Butler',
        'Poisoner',
        'Spy',
        'Imp',
    ];
    return names.map((name, i) => ({
        id: `p${i}`,
        name,
        roleName: rolePool[i % rolePool.length],
    }));
}

// ---------------------------------------------------------------------------
// GameState factory
// ---------------------------------------------------------------------------

describe('createGameState', () => {
    it('assigns seats, roles, teams, and default flags per player', () => {
        const players = makePlayers(['Alice', 'Bob', 'Carol']);
        const { state } = { state: engine.createGameState({ players }) };
        assert.equal(state.players.length, 3);
        state.players.forEach((p, i) => {
            assert.equal(p.seat, i + 1);
            assert.equal(p.alive, true);
            assert.ok(p.role.name);
            assert.ok(p.role.team === 'good' || p.role.team === 'evil');
            assert.equal(p.poisonedUntil, null);
            assert.equal(p.slayerUsed, false);
            assert.equal(p.virginTriggered, false);
            assert.equal(p.ghostVoteUsed, false);
            assert.equal(p.butlerMasterId, null);
        });
    });

    it('derives team from the character (Imp evil, Washerwoman good)', () => {
        const state = engine.createGameState({
            players: [
                { id: 'imp1', name: 'I', roleName: 'Imp' },
                { id: 'ww1', name: 'W', roleName: 'Washerwoman' },
            ],
        });
        const imp = state.players.find((p) => p.role.name === 'Imp');
        const ww = state.players.find((p) => p.role.name === 'Washerwoman');
        assert.equal(imp.role.team, 'evil');
        assert.equal(ww.role.team, 'good');
    });

    it('rejects unknown roles and duplicate ids', () => {
        let threw = false;
        try {
            engine.createGameState({ players: [{ id: 'a', name: 'A', roleName: 'Nope' }] });
        } catch (e) {
            threw = true;
        }
        assert.ok(threw, 'unknown role should throw');

        threw = false;
        try {
            engine.createGameState({
                players: [
                    { id: 'a', name: 'A', roleName: 'Chef' },
                    { id: 'a', name: 'B', roleName: 'Imp' },
                ],
            });
        } catch (e) {
            threw = true;
        }
        assert.ok(threw, 'duplicate id should throw');
    });
});

// ---------------------------------------------------------------------------
// Red herring (Req 5.3)
// ---------------------------------------------------------------------------

describe('red herring', () => {
    it('is chosen from good players at role assignment', () => {
        // Many runs so a random choice over evil-only would fail.
        for (let i = 0; i < 50; i++) {
            const players = makePlayers([
                'A', 'B', 'C', 'D', 'E',
            ]);
            const state = engine.createGameState({ players });
            const herring = state.players.find((p) => p.id === state.redHerringId);
            assert.ok(herring, 'red herring id must reference a player');
            assert.equal(herring.role.team, 'good');
        }
    });

    it('accepts an explicit good red herring and rejects an evil one', () => {
        const players = [
            { id: 'good1', name: 'G', roleName: 'Chef' },
            { id: 'evil1', name: 'E', roleName: 'Imp' },
        ];
        const state = engine.createGameState({ players, redHerringId: 'good1' });
        assert.equal(state.redHerringId, 'good1');

        let threw = false;
        try {
            engine.createGameState({ players, redHerringId: 'evil1' });
        } catch (e) {
            threw = true;
        }
        assert.ok(threw, 'evil red herring must be rejected');
    });

    it('is deterministic under an injectable rng', () => {
        const players = makePlayers(['A', 'B', 'C']);
        const a = engine.createGameState({ players, rng: () => 0 });
        const b = engine.createGameState({ players, rng: () => 0 });
        assert.equal(a.redHerringId, b.redHerringId);
    });
});

// ---------------------------------------------------------------------------
// Phase helpers
// ---------------------------------------------------------------------------

describe('phase helpers', () => {
    it('begins night 1 from the Lobby and resets night actions', () => {
        const players = makePlayers(['A', 'B', 'C']);
        const state = engine.createGameState({ players });
        const { state: s1, events } = engine.beginNight(state);
        assert.equal(s1.night, 1);
        assert.equal(s1.phase, 'Night');
        assert.equal(s1.nightActions.monkProtect, null);
        assert.ok(events.some((e) => e.type === 'phase' && e.phase === 'Night'));
        // Original state untouched (purity).
        assert.equal(state.night, 0);
        assert.equal(state.phase, 'Lobby');
    });

    it('begins day N after night N and resets nomination tracking', () => {
        const players = makePlayers(['A', 'B', 'C']);
        let { state } = engine.beginNight(engine.createGameState({ players }));
        state.nominatedToday = [{ nominatorId: 'p0', nomineeId: 'p1' }];
        const { state: s1, events } = engine.beginDay(state);
        assert.equal(s1.day, 1);
        assert.equal(s1.phase, 'Day');
        assert.deepEqual(s1.nominatedToday, []);
        assert.equal(s1.executedToday, null);
        assert.ok(events.some((e) => e.type === 'phase' && e.phase === 'Day'));
    });

    it('rejects phase transitions out of order', () => {
        const players = makePlayers(['A', 'B', 'C']);
        let state = engine.createGameState({ players });
        // Day cannot start from the Lobby.
        const dayEarly = engine.beginDay(state);
        assert.ok(dayEarly.events.some((e) => e.type === 'actionRejected'));
        assert.equal(dayEarly.state.phase, 'Lobby');

        ({ state } = engine.beginNight(state));
        // Night cannot begin during a night.
        const nightTwice = engine.beginNight(state);
        assert.ok(nightTwice.events.some((e) => e.type === 'actionRejected'));
        assert.equal(nightTwice.state.phase, 'Night');
    });

    it('cycles night 1 -> day 1 -> night 2 -> day 2', () => {
        const players = makePlayers(['A', 'B', 'C']);
        let { state } = engine.beginNight(engine.createGameState({ players }));
        ({ state } = engine.beginDay(state));
        ({ state } = engine.beginNight(state));
        ({ state } = engine.beginDay(state));
        assert.equal(state.night, 2);
        assert.equal(state.day, 2);
    });
});

// ---------------------------------------------------------------------------
// Poison lifecycle (Req 4.1)
// ---------------------------------------------------------------------------

describe('poison lifecycle', () => {
    it('applied on night 1: active night 1 and day 1, cleared at night 2', () => {
        const players = makePlayers(['A', 'B', 'C', 'D']);
        let { state } = engine.beginNight(engine.createGameState({ players }));
        const target = state.players.find((p) => p.role.name === 'Washerwoman');

        // Applied during night 1's resolution.
        engine.applyPoison(state, target.id);
        assert.ok(engine.isPoisoned(state, target.id), 'poisoned on night 1');

        ({ state } = engine.beginDay(state));
        assert.equal(state.day, 1);
        assert.ok(engine.isPoisoned(state, target.id), 'poisoned on day 1');

        ({ state } = engine.beginNight(state));
        assert.equal(state.night, 2);
        assert.equal(
            state.players.find((p) => p.id === target.id).poisonedUntil,
            null,
            'poison cleared at start of night 2'
        );
        assert.ok(!engine.isPoisoned(state, target.id), 'not poisoned on night 2');
    });

    it('re-applied on night 2 stays active through day 2', () => {
        const players = makePlayers(['A', 'B', 'C', 'D']);
        let { state } = engine.beginNight(engine.createGameState({ players }));
        const target = state.players.find((p) => p.role.name === 'Washerwoman');

        engine.applyPoison(state, target.id);
        ({ state } = engine.beginDay(state));
        ({ state } = engine.beginNight(state)); // poison from night 1 cleared
        assert.ok(!engine.isPoisoned(state, target.id));

        engine.applyPoison(state, target.id); // re-applied night 2
        assert.ok(engine.isPoisoned(state, target.id), 're-poisoned on night 2');
        ({ state } = engine.beginDay(state));
        assert.ok(engine.isPoisoned(state, target.id), 'poisoned on day 2');
    });

    it('applyPoison on an unknown player returns null and changes nothing', () => {
        const players = makePlayers(['A', 'B']);
        const { state } = engine.beginNight(engine.createGameState({ players }));
        const before = JSON.stringify(state);
        assert.equal(engine.applyPoison(state, 'nope'), null);
        assert.equal(JSON.stringify(state), before);
    });

    it('unpoisoned players are never reported poisoned', () => {
        const players = makePlayers(['A', 'B']);
        const { state } = engine.beginNight(engine.createGameState({ players }));
        assert.ok(!engine.isPoisoned(state, 'p0'));
        assert.ok(!engine.isPoisoned(state, 'missing'));
    });
});

// ---------------------------------------------------------------------------
// Property: poison lifecycle (Req 4.1)
// Validates: Requirements 4.1
// ---------------------------------------------------------------------------

describe('property: poison lifecycle', () => {
    it('poison applied on night N is active through day N and cleared at night N+1', () => {
        fc.assert(
            fc.property(
                fc.integer({ min: 1, max: 10 }), // night N
                fc.integer({ min: 0, max: 4 }), // player index
                (n, idx) => {
                    const players = makePlayers(['A', 'B', 'C', 'D', 'E']);
                    const state0 = engine.createGameState({ players });
                    const targetId = players[idx].id;

                    // Advance to night N.
                    let { state } = { state: state0 };
                    for (let k = 0; k < n; k++) {
                        ({ state } = engine.beginNight(state));
                        if (k < n - 1) {
                            ({ state } = engine.beginDay(state));
                        }
                    }
                    assert.equal(state.night, n);

                    // Apply poison on night N.
                    engine.applyPoison(state, targetId);
                    assert.ok(engine.isPoisoned(state, targetId));

                    // Day N: still poisoned.
                    ({ state } = engine.beginDay(state));
                    assert.equal(state.day, n);
                    assert.ok(
                        engine.isPoisoned(state, targetId),
                        `poison active on day ${n}`
                    );

                    // Night N+1: cleared.
                    ({ state } = engine.beginNight(state));
                    assert.ok(
                        !engine.isPoisoned(state, targetId),
                        `poison cleared at start of night ${n + 1}`
                    );
                }
            ),
            { numRuns: 200 }
        );
    });
});
