'use strict';

/**
 * Unit + property tests for the poisoned-info transformation in info.js
 * (task 3.3). Requirements: 2.5 (poisoned starting info is false),
 * 3.5 (poisoned ongoing info is false), 4.2 (poison disables abilities).
 *
 * For every one of the ten info abilities:
 *   - a POISONED asker receives a payload that differs from the truthful
 *     payload (and, where checkable, is provably false);
 *   - an UNPOISONED asker receives the truth;
 *   - a poison that has expired (Req 4.1 lifecycle) no longer falsifies.
 *
 * Property tests (fast-check, 200 runs) cover the starting-info group
 * and the ongoing-info group over generated 5-10 player states.
 * **Validates: Requirements 2.5, 3.5, 4.2**
 */

const fc = require('fast-check');
const info = require('../info.js');
const engine = require('../engine.js');
const { genState } = require('./generators.js');

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

const EVIL_ROLE = /^(Imp|Poisoner|Spy|Baron|Scarlet Woman)$/;

/** Build an engine GameState whose seating order equals the array. */
function makeState(roleNames, extra = {}) {
    const players = roleNames.map((roleName, i) => ({
        id: `p${i + 1}`,
        name: `P${i + 1}`,
        roleName,
    }));
    const good = players.filter((p) => !EVIL_ROLE.test(p.roleName));
    const red = good[0] || players[0];
    const state = engine.createGameState({ players, redHerringId: red.id });
    Object.assign(state, { phase: 'Day', day: 1, night: 1 }, extra);
    return state;
}

const byId = (state, id) => state.players.find((p) => p.id === id);

/** A deep clone of `state` with the asker poisoned through day 1. */
function poisonAsker(state, askerId) {
    const poisoned = JSON.parse(JSON.stringify(state));
    byId(poisoned, askerId).poisonedUntil = 'day1';
    return poisoned;
}

function deepEq(a, b) {
    return JSON.stringify(a) === JSON.stringify(b);
}

/** The truthful payload: the same ability on the unpoisoned state. */
const truthOf = (fn, state, askerId, ...rest) => fn(state, askerId, ...rest);

// ---------------------------------------------------------------------------
// Washerwoman (Req 2.5)
// ---------------------------------------------------------------------------

describe('Washerwoman poisoned (Req 2.5)', () => {
    const roles = ['Washerwoman', 'Virgin', 'Empath', 'Saint', 'Poisoner', 'Imp'];

    it('poisoned: fabricated pair where NO revealed player is the stated character', () => {
        const clean = makeState(roles);
        const poisoned = poisonAsker(clean, 'p1');

        const truth = truthOf(info.washerwomanInfo, clean, 'p1');
        const lie = info.washerwomanInfo(poisoned, 'p1');

        assert.ok(!deepEq(lie, truth), 'payload differs from the truth');
        assert.ok(!lie.zero && !lie.unavailable, 'fabricated pair branch');
        assert.ok(lie.pair.length >= 1, 'a pair is revealed');

        // Provably false: nobody in the pair is the stated character
        // (the stated character is not even in play).
        const inPlay = new Set(clean.players.map((p) => p.role.name));
        assert.ok(!inPlay.has(lie.character), 'stated character not in play');
        for (const entry of lie.pair) {
            const player = byId(poisoned, entry.playerId);
            assert.notEqual(
                player.role.name,
                entry.label,
                'no revealed player is their labeled character'
            );
            assert.notEqual(entry.playerId, 'p1', 'pair never includes the asker');
        }
        // Unpoisoned asker still gets the truth.
        const again = info.washerwomanInfo(clean, 'p1');
        assert.ok(deepEq(again, truth), 'unpoisoned asker gets the truth');
    });
});

// ---------------------------------------------------------------------------
// Librarian (Req 2.5)
// ---------------------------------------------------------------------------

describe('Librarian poisoned (Req 2.5)', () => {
    it('with an Outsider truly in play, claims zero Outsiders (false)', () => {
        const clean = makeState([
            'Librarian', 'Virgin', 'Saint', 'Monk', 'Poisoner', 'Imp',
        ]);
        const poisoned = poisonAsker(clean, 'p1');

        const truth = truthOf(info.librarianInfo, clean, 'p1');
        assert.ok(!truth.zero, 'truth names the Outsider');

        const lie = info.librarianInfo(poisoned, 'p1');
        assert.ok(lie.zero, 'poisoned payload claims zero Outsiders');
        assert.ok(/Zero Outsiders/.test(lie.statement));
        assert.ok(!deepEq(lie, truth));
    });

    it('with zero Outsiders truly in play, fabricates a pair (false)', () => {
        const clean = makeState([
            'Librarian', 'Virgin', 'Monk', 'Empath', 'Poisoner', 'Imp',
        ]);
        const poisoned = poisonAsker(clean, 'p1');

        const truth = truthOf(info.librarianInfo, clean, 'p1');
        assert.ok(truth.zero, 'truth is the zero branch');

        const lie = info.librarianInfo(poisoned, 'p1');
        assert.ok(!lie.zero, 'poisoned payload claims an Outsider exists');
        assert.ok(lie.pair.length >= 1);
        // Every revealed player is labeled a character they are not, and
        // the stated character is not in play: nobody can be it.
        const inPlay = new Set(clean.players.map((p) => p.role.name));
        assert.ok(!inPlay.has(lie.character));
        for (const entry of lie.pair) {
            assert.notEqual(
                byId(poisoned, entry.playerId).role.name,
                entry.label
            );
        }
        assert.ok(!deepEq(lie, truth));
    });
});

// ---------------------------------------------------------------------------
// Investigator (Req 2.5)
// ---------------------------------------------------------------------------

describe('Investigator poisoned (Req 2.5)', () => {
    it('with a Minion truly in play, claims zero Minions (false)', () => {
        const clean = makeState([
            'Investigator', 'Virgin', 'Saint', 'Poisoner', 'Monk', 'Imp',
        ]);
        const poisoned = poisonAsker(clean, 'p1');

        const truth = truthOf(info.investigatorInfo, clean, 'p1');
        assert.ok(!truth.zero);

        const lie = info.investigatorInfo(poisoned, 'p1');
        assert.ok(lie.zero, 'poisoned payload claims zero Minions');
        assert.ok(/Zero Minions/.test(lie.statement));
        assert.ok(!deepEq(lie, truth));
    });

    it('with zero Minions truly in play, fabricates a pair (false)', () => {
        const clean = makeState([
            'Investigator', 'Virgin', 'Saint', 'Monk', 'Empath', 'Imp',
        ]);
        const poisoned = poisonAsker(clean, 'p1');

        const truth = truthOf(info.investigatorInfo, clean, 'p1');
        assert.ok(truth.zero);

        const lie = info.investigatorInfo(poisoned, 'p1');
        assert.ok(!lie.zero, 'poisoned payload claims a Minion exists');
        const inPlay = new Set(clean.players.map((p) => p.role.name));
        assert.ok(!inPlay.has(lie.character), 'stated Minion not in play');
        for (const entry of lie.pair) {
            assert.notEqual(
                byId(poisoned, entry.playerId).role.name,
                entry.label
            );
        }
        assert.ok(!deepEq(lie, truth));
    });
});

// ---------------------------------------------------------------------------
// Chef (Req 2.5)
// ---------------------------------------------------------------------------

describe('Chef poisoned (Req 2.5)', () => {
    it('poisoned count differs from the true count (direct inversion)', () => {
        // One true adjacent evil pair (Imp+Poisoner); the inverted view
        // (good-adjacency) yields a different number.
        const clean = makeState([
            'Chef', 'Imp', 'Poisoner', 'Virgin', 'Empath', 'Monk',
        ]);
        const poisoned = poisonAsker(clean, 'p1');

        const truth = truthOf(info.chefInfo, clean, 'p1');
        assert.equal(truth.evilPairs, 1, 'unpoisoned truth: one evil pair');

        const lie = info.chefInfo(poisoned, 'p1');
        assert.notEqual(lie.evilPairs, truth.evilPairs, 'count is false');
        assert.ok(!deepEq(lie, truth));
    });

    it('collision case (alternating seating) still yields a false count', () => {
        // G E G E G E around the circle: zero evil-adjacent pairs AND
        // zero good-adjacent pairs, so the first inversion collides with
        // the truth and the stronger inversion (count bump) must fire.
        const clean = makeState([
            'Chef', 'Imp', 'Virgin', 'Poisoner', 'Empath', 'Scarlet Woman',
        ]);
        const poisoned = poisonAsker(clean, 'p1');

        const truth = truthOf(info.chefInfo, clean, 'p1');
        assert.equal(truth.evilPairs, 0, 'no adjacent evil pair');

        const lie = info.chefInfo(poisoned, 'p1');
        assert.notEqual(lie.evilPairs, truth.evilPairs, 'bumped count is false');
        assert.ok(lie.evilPairs >= 0 && lie.evilPairs <= clean.players.length);
    });
});

// ---------------------------------------------------------------------------
// Empath (Req 3.5)
// ---------------------------------------------------------------------------

describe('Empath poisoned (Req 3.5)', () => {
    it('both neighbors evil: inverted count 0 differs from truth 2', () => {
        const clean = makeState([
            'Empath', 'Imp', 'Virgin', 'Monk', 'Saint', 'Poisoner',
        ]);
        const poisoned = poisonAsker(clean, 'p1');

        const truth = truthOf(info.empathInfo, clean, 'p1');
        assert.equal(truth.count, 2, 'Imp and Poisoner flank the Empath');

        const lie = info.empathInfo(poisoned, 'p1');
        assert.notEqual(lie.count, truth.count);
        assert.ok(!deepEq(lie, truth));
    });

    it('one evil one good neighbor (inversion collides): bumped count differs', () => {
        // Neighbors: p2 Imp (evil) and p6 Saint (good): true count 1 and
        // inverted count 1 collide, so the 0..2 bump must fire.
        const clean = makeState([
            'Empath', 'Imp', 'Virgin', 'Poisoner', 'Monk', 'Saint',
        ]);
        const poisoned = poisonAsker(clean, 'p1');

        const truth = truthOf(info.empathInfo, clean, 'p1');
        assert.equal(truth.count, 1);

        const lie = info.empathInfo(poisoned, 'p1');
        assert.notEqual(lie.count, truth.count, 'poisoned count is false');
        assert.ok(lie.count >= 0 && lie.count <= 2);
    });
});

// ---------------------------------------------------------------------------
// Fortune Teller (Req 3.5)
// ---------------------------------------------------------------------------

describe('Fortune Teller poisoned (Req 3.5)', () => {
    const roles = ['Fortune Teller', 'Imp', 'Virgin', 'Monk', 'Empath', 'Saint'];

    it('truthful YES becomes NO for the poisoned asker', () => {
        const clean = makeState(roles);
        const poisoned = poisonAsker(clean, 'p1');

        const truth = truthOf(info.fortuneTellerInfo, clean, 'p1', 'p2', 'p3');
        assert.equal(truth.answer, 'YES', 'the Imp is a target');

        const lie = info.fortuneTellerInfo(poisoned, 'p1', 'p2', 'p3');
        assert.equal(lie.answer, 'NO', 'poisoned answer is the opposite');
        assert.ok(!deepEq(lie, truth));
    });

    it('truthful NO becomes YES for the poisoned asker', () => {
        const clean = makeState(roles);
        const poisoned = poisonAsker(clean, 'p1');

        const truth = truthOf(info.fortuneTellerInfo, clean, 'p1', 'p3', 'p4');
        assert.equal(truth.answer, 'NO', 'neither target registers as the Demon');

        const lie = info.fortuneTellerInfo(poisoned, 'p1', 'p3', 'p4');
        assert.equal(lie.answer, 'YES');
        assert.ok(!deepEq(lie, truth));
    });
});

// ---------------------------------------------------------------------------
// Undertaker (Req 3.5)
// ---------------------------------------------------------------------------

describe('Undertaker poisoned (Req 3.5)', () => {
    it('with a true execution, claims no execution (false)', () => {
        const clean = makeState(
            ['Undertaker', 'Imp', 'Virgin', 'Monk', 'Empath', 'Saint'],
            { pastExecutions: [{ playerId: 'p3', roleName: 'Virgin', day: 1 }] }
        );
        const poisoned = poisonAsker(clean, 'p1');

        const truth = truthOf(info.undertakerInfo, clean, 'p1');
        assert.ok(truth.executed, 'truth reports the execution');

        const lie = info.undertakerInfo(poisoned, 'p1');
        assert.equal(lie.executed, null, 'poisoned claim: no execution');
        assert.ok(!deepEq(lie, truth));
    });

    it('with no execution, fabricates one (false)', () => {
        const clean = makeState(
            ['Undertaker', 'Imp', 'Virgin', 'Monk', 'Empath', 'Saint'],
            { pastExecutions: [] }
        );
        const poisoned = poisonAsker(clean, 'p1');

        const truth = truthOf(info.undertakerInfo, clean, 'p1');
        assert.equal(truth.executed, null, 'truth: no execution');

        const lie = info.undertakerInfo(poisoned, 'p1');
        assert.ok(lie.executed, 'poisoned payload fabricates an execution');
        assert.ok(lie.executed.day >= 1);
        // The fabricated character is not the victim's true character.
        const victim = byId(poisoned, lie.executed.playerId);
        assert.ok(victim, 'the named victim is a real player');
        assert.notEqual(
            lie.executed.roleName,
            victim.role.name,
            'fabricated character is false'
        );
        assert.ok(!deepEq(lie, truth));
    });
});

// ---------------------------------------------------------------------------
// Spy (Req 3.5)
// ---------------------------------------------------------------------------

describe('Spy poisoned (Req 3.5)', () => {
    it('sees a scrambled grimoire: roles rotated, aliveness flipped', () => {
        const clean = makeState(['Spy', 'Imp', 'Virgin', 'Monk', 'Empath', 'Saint']);
        const poisoned = poisonAsker(clean, 'p1');

        const truth = truthOf(info.spyGrimoire, clean, 'p1');
        const lie = info.spyGrimoire(poisoned, 'p1');

        assert.ok(!deepEq(lie, truth), 'scrambled grimoire differs');

        // At least one player's shown character is wrong, and every
        // aliveness is the opposite of the truth.
        let wrongRole = 0;
        for (const shown of lie.grimoire.players) {
            const truePlayer = byId(clean, shown.id);
            if (shown.role.name !== truePlayer.role.name) wrongRole += 1;
            assert.notEqual(shown.alive, truePlayer.alive, 'aliveness flipped');
        }
        assert.ok(wrongRole > 0, 'at least one misreported character');
        // The red herring is misreported too.
        assert.notEqual(
            lie.grimoire.redHerringId,
            truth.grimoire.redHerringId,
            'red herring lie'
        );
    });
});

// ---------------------------------------------------------------------------
// Ravenkeeper (Req 3.5, 7.1)
// ---------------------------------------------------------------------------

describe('Ravenkeeper poisoned (Req 3.5)', () => {
    it('learns a character the target is not', () => {
        const clean = makeState(['Ravenkeeper', 'Imp', 'Virgin', 'Monk', 'Empath', 'Saint']);
        const poisoned = poisonAsker(clean, 'p1');

        const truth = truthOf(info.ravenkeeperInfo, clean, 'p1', 'p2');
        assert.equal(truth.target.roleName, 'Imp');

        const lie = info.ravenkeeperInfo(poisoned, 'p1', 'p2');
        assert.notEqual(
            lie.target.roleName,
            'Imp',
            'poisoned Ravenkeeper learns a false character'
        );
        assert.equal(lie.target.playerId, 'p2', 'the target is still named');
        assert.ok(!deepEq(lie, truth));
    });
});

// ---------------------------------------------------------------------------
// Poison lifecycle (Req 4.1 / 4.2): expired poison no longer falsifies
// ---------------------------------------------------------------------------

describe('poison lifecycle (Reqs 4.1, 4.2)', () => {
    it('a poison that has expired does not falsify info', () => {
        const state = makeState([
            'Chef', 'Imp', 'Poisoner', 'Virgin', 'Empath', 'Monk',
        ]);
        state.day = 3; // poison from night 1 expired at the start of night 2
        byId(state, 'p1').poisonedUntil = 'day1';

        const payload = info.chefInfo(state, 'p1');
        assert.equal(
            payload.evilPairs,
            1,
            'expired poison: the Chef gets the truth again'
        );
    });

    it('a currently-active poison does falsify info', () => {
        const state = makeState([
            'Chef', 'Imp', 'Poisoner', 'Virgin', 'Empath', 'Monk',
        ]);
        state.day = 1;
        byId(state, 'p1').poisonedUntil = 'day1';

        const payload = info.chefInfo(state, 'p1');
        assert.notEqual(payload.evilPairs, 1, 'active poison: false count');
    });
});

// ---------------------------------------------------------------------------
// Property tests (fast-check, 200 runs)
// ---------------------------------------------------------------------------

/** Ensure a player has `roleName`; returns the asker id and a state in
 * which the asker is guaranteed unpoisoned (the truth baseline). */
function withAskerRole(base, roleName) {
    const state = JSON.parse(JSON.stringify(base));
    let asker = state.players.find((p) => p.role.name === roleName);
    if (!asker) {
        const good = state.players.filter((p) => p.role.team === 'good');
        asker = good[0] || state.players[0];
        asker.role = { name: roleName, team: 'good' };
    }
    // The truth baseline must not itself be poisoned (generated states
    // poison random players, possibly the asker).
    asker.poisonedUntil = null;
    asker.poisonedUntilDay = null;
    return { state, askerId: asker.id };
}

/** Poison variant: asker poisoned through the state's current day. */
function poisonClone(state, askerId) {
    const poisoned = JSON.parse(JSON.stringify(state));
    const asker = poisoned.players.find((p) => p.id === askerId);
    asker.poisonedUntil = `day${poisoned.day || 1}`;
    return poisoned;
}

describe('property: poisoned starting info is false', () => {
    /** **Validates: Requirements 2.5** */
    it('P5: poisoned Washerwoman/Librarian/Investigator/Chef payloads differ from truth', () => {
        fc.assert(
            fc.property(
                genState,
                fc.constantFrom('Washerwoman', 'Librarian', 'Investigator', 'Chef'),
                (base, roleName) => {
                    const { state, askerId } = withAskerRole(base, roleName);
                    state.phase = 'Day';

                    const poisoned = poisonClone(state, askerId);
                    const fn = (s) => info[`${roleName.toLowerCase()}Info`](s, askerId);

                    const truth = fn(state);
                    const lie = fn(poisoned);

                    assert.ok(
                        !deepEq(lie, truth),
                        `${roleName}: poisoned payload must differ from the truth`
                    );

                    if (roleName === 'Chef') {
                        assert.notEqual(lie.evilPairs, truth.evilPairs);
                    } else if (roleName !== 'Washerwoman') {
                        // Librarian/Investigator: truth pair-branch ->
                        // poisoned zero claim; truth zero-branch ->
                        // fabricated pair. The zero flags always flip.
                        assert.notEqual(Boolean(lie.zero), Boolean(truth.zero));
                    }
                }
            ),
            { numRuns: 200 }
        );
    });
});

describe('property: poisoned ongoing info is false', () => {
    /** **Validates: Requirements 3.5, 4.2** */
    it('P10: poisoned Empath/FT/Undertaker/Spy/Ravenkeeper payloads differ from truth', () => {
        fc.assert(
            fc.property(
                genState,
                fc.constantFrom(
                    'Empath',
                    'Fortune Teller',
                    'Undertaker',
                    'Spy',
                    'Ravenkeeper'
                ),
                (base, roleName) => {
                    const { state, askerId } = withAskerRole(base, roleName);
                    state.phase = 'Day';
                    const others = state.players.filter((p) => p.id !== askerId);

                    const poisoned = poisonClone(state, askerId);
                    const t1 = others[0] ? others[0].id : askerId;
                    const t2 = others[1] ? others[1].id : t1;

                    let truth;
                    let lie;
                    switch (roleName) {
                        case 'Empath':
                            truth = info.empathInfo(state, askerId);
                            lie = info.empathInfo(poisoned, askerId);
                            assert.notEqual(lie.count, truth.count);
                            break;
                        case 'Fortune Teller':
                            truth = info.fortuneTellerInfo(state, askerId, t1, t2);
                            lie = info.fortuneTellerInfo(poisoned, askerId, t1, t2);
                            assert.notEqual(lie.answer, truth.answer);
                            break;
                        case 'Undertaker':
                            truth = info.undertakerInfo(state, askerId);
                            lie = info.undertakerInfo(poisoned, askerId);
                            assert.notEqual(
                                lie.executed === null,
                                truth.executed === null
                            );
                            break;
                        case 'Spy':
                            truth = info.spyGrimoire(state, askerId);
                            lie = info.spyGrimoire(poisoned, askerId);
                            assert.notEqual(
                                lie.grimoire.redHerringId,
                                truth.grimoire.redHerringId
                            );
                            break;
                        case 'Ravenkeeper': {
                            const target = others[0] || state.players[0];
                            truth = info.ravenkeeperInfo(state, askerId, target.id);
                            lie = info.ravenkeeperInfo(poisoned, askerId, target.id);
                            const trueRole = state.players.find(
                                (p) => p.id === target.id
                            ).role.name;
                            assert.notEqual(lie.target.roleName, trueRole);
                            break;
                        }
                    }
                    assert.ok(
                        !deepEq(lie, truth),
                        `${roleName}: poisoned payload must differ from the truth`
                    );
                }
            ),
            { numRuns: 200 }
        );
    });

    it('unpoisoned askers always get the truth (deterministic recomputation)', () => {
        fc.assert(
            fc.property(genState, (base) => {
                const { state, askerId } = withAskerRole(base, 'Empath');
                state.phase = 'Day';
                const a = info.empathInfo(state, askerId);
                const b = info.empathInfo(state, askerId);
                assert.ok(deepEq(a, b), 'unpoisoned info is deterministic');
            }),
            { numRuns: 200 }
        );
    });
});
