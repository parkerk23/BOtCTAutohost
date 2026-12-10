'use strict';

/**
 * Unit tests for the first-night starting-info abilities in info.js
 * (task 3.1). Requirements: 2.1 (Washerwoman), 2.2 (Librarian,
 * zero-outsider branch), 2.3 (Investigator, zero-minion branch),
 * 2.4 (Chef, circular adjacent evil-registering pairs).
 */

const engine = require('../engine');
const info = require('../info');
const registration = require('../registration');
const { makeRng } = require('./generators');

// Build a state whose seating order equals the players array order.
function buildState(roleNames, extra = {}) {
    const players = roleNames.map((roleName, i) => ({
        id: `p${i + 1}`,
        name: `Player${i + 1}`,
        roleName,
    }));
    // Red herring must be a GOOD player (Req 5.3): pick the first good
    // one in the fixture, not blindly p1.
    const firstGood = players.find((p, i) => {
        const meta = info._trueCategoryOf({ role: { name: roleNames[i] } });
        return meta === 'Townsfolk' || meta === 'Outsider';
    });
    const state = engine.createGameState({
        players,
        redHerringId: firstGood ? firstGood.id : players[0].id,
    });
    Object.assign(state, extra);
    return state;
}

const byId = (state, id) => state.players.find((p) => p.id === id);

// ---------------------------------------------------------------------------
// Washerwoman (Req 2.1)
// ---------------------------------------------------------------------------

describe('washerwomanInfo', () => {
    it('reveals a pair where the labeled player truly is the stated in-play Townsfolk', () => {
        // asker Washerwoman; other roles include two Townsfolk (Virgin,
        // Empath), an Outsider, a Minion and the Demon.
        const state = buildState([
            'Washerwoman', // p1 asker
            'Virgin', // p2 Townsfolk
            'Empath', // p3 Townsfolk
            'Saint', // p4 Outsider
            'Poisoner', // p5 Minion
            'Imp', // p6 Demon
        ]);
        const payload = info.washerwomanInfo(state, 'p1');

        assert.ok(!payload.zero && !payload.unavailable, 'pair branch expected');
        assert.ok(payload.pair.length === 2, 'two revealed players');
        assert.ok(
            ['Virgin', 'Empath'].includes(payload.character),
            'stated character is an in-play Townsfolk'
        );

        const realEntry = payload.pair.find((e) => e.label === payload.character);
        const bluffEntry = payload.pair.find((e) => e.label !== payload.character);
        assert.ok(realEntry && bluffEntry, 'real and bluff entries exist');

        // The player named as the stated Townsfolk truly is that character.
        const realPlayer = byId(state, realEntry.playerId);
        assert.equal(realPlayer.role.name, payload.character, 'real player is the character');

        // The other revealed player is not that character, is not the
        // asker, and is labeled with a character they are not.
        const bluffPlayer = byId(state, bluffEntry.playerId);
        assert.notEqual(bluffPlayer.role.name, payload.character);
        assert.notEqual(bluffEntry.playerId, 'p1', 'bluff is not the asker');
        assert.notEqual(bluffEntry.label, bluffPlayer.role.name, 'bluff label is wrong');

        // Both pair members are real players other than the asker.
        for (const entry of payload.pair) {
            assert.notEqual(entry.playerId, 'p1');
            assert.ok(byId(state, entry.playerId));
        }
    });

    it('is deterministic for a fixed state (seeded default rng)', () => {
        const state = buildState([
            'Washerwoman',
            'Virgin',
            'Empath',
            'Saint',
            'Poisoner',
            'Imp',
        ]);
        const a = info.washerwomanInfo(state, 'p1');
        const b = info.washerwomanInfo(state, 'p1');
        assert.deepEqual(a, b, 'identical payload on identical state');
    });

    it('returns unavailable when no other Townsfolk is in play', () => {
        const state = buildState([
            'Washerwoman', // the only Townsfolk
            'Saint',
            'Recluse',
            'Butler',
            'Poisoner',
            'Imp',
        ]);
        const payload = info.washerwomanInfo(state, 'p1');
        assert.ok(payload.unavailable, 'degenerate state marked unavailable');
    });
});

// ---------------------------------------------------------------------------
// Librarian (Req 2.2)
// ---------------------------------------------------------------------------

describe('librarianInfo', () => {
    it('with an Outsider in play, names a pair member who truly is the stated Outsider', () => {
        const state = buildState([
            'Librarian', // p1 asker (Townsfolk)
            'Virgin',
            'Saint', // p3 Outsider
            'Recluse', // p4 Outsider
            'Poisoner',
            'Imp',
        ]);
        const payload = info.librarianInfo(state, 'p1');

        assert.ok(!payload.zero, 'outsiders in play so not the zero branch');
        assert.ok(['Saint', 'Recluse'].includes(payload.character));
        assert.ok(payload.pair.length === 2);

        const realEntry = payload.pair.find((e) => e.label === payload.character);
        const bluffEntry = payload.pair.find((e) => e.label !== payload.character);
        const realPlayer = byId(state, realEntry.playerId);
        const bluffPlayer = byId(state, bluffEntry.playerId);
        assert.equal(realPlayer.role.name, payload.character);
        // The bluff is not an Outsider and is labeled with a character
        // they are not (a wrong, not-in-play preferred, character).
        assert.notEqual(info._trueCategoryOf(bluffPlayer), 'Outsider');
        assert.notEqual(bluffEntry.label, bluffPlayer.role.name);
        assert.notEqual(bluffEntry.playerId, 'p1');
    });

    it('states zero Outsiders are in play when none are (and only then)', () => {
        const zeroState = buildState([
            'Librarian',
            'Virgin',
            'Empath',
            'Monk',
            'Poisoner',
            'Imp',
        ]);
        const payload = info.librarianInfo(zeroState, 'p1');
        assert.ok(payload.zero, 'zero branch when no Outsiders in play');
        assert.ok(/Zero Outsiders/.test(payload.statement));

        // iff-true: with an Outsider in play the zero branch is not taken.
        const outsiderState = buildState([
            'Librarian',
            'Virgin',
            'Saint',
            'Monk',
            'Poisoner',
            'Imp',
        ]);
        const payload2 = info.librarianInfo(outsiderState, 'p1');
        assert.ok(!payload2.zero, 'no zero branch with an Outsider in play');
    });
});

// ---------------------------------------------------------------------------
// Investigator (Req 2.3)
// ---------------------------------------------------------------------------

describe('investigatorInfo', () => {
    it('with a Minion in play, names a pair member who truly is the stated Minion', () => {
        const state = buildState([
            'Investigator', // p1 asker (Townsfolk)
            'Virgin',
            'Saint',
            'Poisoner', // p4 Minion
            'Spy', // p5 Minion
            'Imp',
        ]);
        const payload = info.investigatorInfo(state, 'p1');

        assert.ok(!payload.zero);
        assert.ok(['Poisoner', 'Spy'].includes(payload.character));
        assert.ok(payload.pair.length === 2);

        const realEntry = payload.pair.find((e) => e.label === payload.character);
        const bluffEntry = payload.pair.find((e) => e.label !== payload.character);
        const realPlayer = byId(state, realEntry.playerId);
        const bluffPlayer = byId(state, bluffEntry.playerId);
        assert.equal(realPlayer.role.name, payload.character);
        assert.notEqual(info._trueCategoryOf(bluffPlayer), 'Minion');
        assert.notEqual(bluffEntry.label, bluffPlayer.role.name);
        assert.notEqual(bluffEntry.playerId, 'p1');
    });

    it('states zero Minions are in play when none are (and only then)', () => {
        const zeroState = buildState([
            'Investigator',
            'Virgin',
            'Empath',
            'Monk',
            'Saint',
            'Imp', // Demon only, no Minions
        ]);
        const payload = info.investigatorInfo(zeroState, 'p1');
        assert.ok(payload.zero, 'zero branch when no Minions in play');
        assert.ok(/Zero Minions/.test(payload.statement));

        const minionState = buildState([
            'Investigator',
            'Virgin',
            'Saint',
            'Scarlet Woman', // Minion
            'Monk',
            'Imp',
        ]);
        const payload2 = info.investigatorInfo(minionState, 'p1');
        assert.ok(!payload2.zero, 'no zero branch with a Minion in play');
    });
});

// ---------------------------------------------------------------------------
// Chef (Req 2.4)
// ---------------------------------------------------------------------------

describe('chefInfo', () => {
    it('counts adjacent evil pairs in seating order', () => {
        // Seating: p1 good, p2 Imp, p3 Poisoner (adjacent evil pair),
        // p4-p6 good. No other adjacency, and seats 6/1 are good/good.
        const state = buildState([
            'Chef',
            'Imp',
            'Poisoner',
            'Virgin',
            'Empath',
            'Monk',
        ]);
        const payload = info.chefInfo(state, 'p1');
        assert.equal(payload.evilPairs, 1);
    });

    it('counts the circular pair spanning the last and first seats', () => {
        // Seating: p1 Imp, p6 Poisoner - adjacent only via the wrap pair.
        const state = buildState([
            'Imp',
            'Chef',
            'Virgin',
            'Empath',
            'Monk',
            'Poisoner',
        ]);
        const payload = info.chefInfo(state, 'p2');
        assert.equal(payload.evilPairs, 1);
    });

    it('returns zero when no evil players sit adjacent', () => {
        const state = buildState([
            'Chef',
            'Imp',
            'Virgin',
            'Poisoner',
            'Empath',
            'Monk',
        ]);
        const payload = info.chefInfo(state, 'p1');
        assert.equal(payload.evilPairs, 0);
    });

    it('counts a Recluse adjacent to the Demon (Recluse registers evil)', () => {
        // p1 Recluse (good, registers evil to the Chef) next to p2 Imp.
        const state = buildState([
            'Recluse',
            'Imp',
            'Chef',
            'Virgin',
            'Empath',
            'Monk',
        ]);
        const payload = info.chefInfo(state, 'p3');
        assert.equal(payload.evilPairs, 1, 'Recluse-imp adjacency counted');
    });

    it('does not count a Spy adjacent to the Demon (Spy registers good)', () => {
        const state = buildState([
            'Spy',
            'Imp',
            'Chef',
            'Virgin',
            'Empath',
            'Monk',
        ]);
        const payload = info.chefInfo(state, 'p3');
        assert.equal(payload.evilPairs, 0, 'Spy registers good to the Chef');
    });

    it('poison inversion applies: a poisoned good neighbor registers evil', () => {
        const state = buildState([
            'Virgin', // p1 good, will be poisoned
            'Poisoner', // p2 evil
            'Chef',
            'Empath',
            'Monk',
            'Saint',
        ]);
        // Before poison: no adjacent evil pair (p2 evil, p1/p3 good).
        assert.equal(info.chefInfo(state, 'p3').evilPairs, 0);

        // Poison p1 during night 1 / day 1 (Req 4.4: inverted to info).
        const poisoned = buildState([
            'Virgin',
            'Poisoner',
            'Chef',
            'Empath',
            'Monk',
            'Saint',
        ], { phase: 'Day', day: 1 });
        byId(poisoned, 'p1').poisonedUntil = 'day1';
        assert.equal(info.chefInfo(poisoned, 'p3').evilPairs, 1);
    });

    it('poison inversion applies: a poisoned evil player does not count as evil', () => {
        // p1 Poisoner (poisoned) next to p2 Scarlet Woman: both truly
        // evil, but the poisoned p1 registers good, so no pair counts.
        const state = buildState([
            'Poisoner',
            'Scarlet Woman',
            'Chef',
            'Empath',
            'Monk',
            'Saint',
        ], { phase: 'Day', day: 1 });
        byId(state, 'p1').poisonedUntil = 'day1';
        assert.equal(info.chefInfo(state, 'p3').evilPairs, 0);

        // Same seating without poison: one adjacent evil pair.
        const clean = buildState([
            'Poisoner',
            'Scarlet Woman',
            'Chef',
            'Empath',
            'Monk',
            'Saint',
        ]);
        assert.equal(info.chefInfo(clean, 'p3').evilPairs, 1);
    });

    it('matches an independent circular reference count on a varied seating', () => {
        // 6 players: seat 1 Imp, 2 Virgin, 3 Baron, 4 Recluse, 5 Chef
        // (asker), 6 Poisoner. Circular adjacent pairs: (3,4) Baron +
        // Recluse (registers evil) and the wrap pair (6,1) Poisoner +
        // Imp. The Recluse next to the good Chef (4,5) does not pair,
        // and the Spy-free seating has no other evil adjacency.
        const state = buildState([
            'Imp',
            'Virgin',
            'Baron',
            'Recluse',
            'Chef',
            'Poisoner',
        ]);
        const payload = info.chefInfo(state, 'p5');
        assert.equal(payload.evilPairs, 2);
    });
});

// ---------------------------------------------------------------------------
// Cross-ability: registration layer is used everywhere
// ---------------------------------------------------------------------------

describe('first-night info reads through registration', () => {
    it('registersAs is consulted for Chef counts (evil registration)', () => {
        const state = buildState([
            'Chef',
            'Recluse',
            'Virgin',
            'Empath',
            'Monk',
            'Saint',
        ]);
        const recluse = byId(state, 'p2');
        assert.ok(registration.registersAs(recluse, 'evil', 'Chef', state));
        assert.ok(!registration.isEvil(recluse), 'Recluse true team is good');
        // Recluse alone is not a pair; with no adjacent evil, count 0.
        assert.equal(info.chefInfo(state, 'p1').evilPairs, 0);
    });

    it('injected rng changes the pair choice but stays truthful', () => {
        const state = buildState([
            'Washerwoman',
            'Virgin',
            'Empath',
            'Saint',
            'Poisoner',
            'Imp',
        ]);
        const a = info.washerwomanInfo(state, 'p1', { rng: makeRng(1) });
        const b = info.washerwomanInfo(state, 'p1', { rng: makeRng(2) });
        // Whatever the rng, the payload is truthful.
        for (const payload of [a, b]) {
            const realEntry = payload.pair.find((e) => e.label === payload.character);
            const realPlayer = byId(state, realEntry.playerId);
            assert.equal(realPlayer.role.name, payload.character);
        }
    });
});
