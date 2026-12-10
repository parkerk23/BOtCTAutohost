/**
 * Unit tests for the ongoing nightly info abilities in info.js (task 3.2).
 *
 * Requirements: 3.1 (Empath), 3.2 (Fortune Teller), 3.3 (Undertaker),
 * 3.4 (Spy), 7.1 (Ravenkeeper).
 *
 * States are built through engine.createGameState (the real factory) and
 * then mutated to the scenario, so the payloads are tested against the
 * actual GameState data model.
 */

'use strict';

const {
    empathInfo,
    fortuneTellerInfo,
    undertakerInfo,
    spyGrimoire,
    ravenkeeperInfo,
} = require('../info.js');
const engine = require('../engine.js');

function makeState(roleNames, redHerringIndex = 1) {
    const players = roleNames.map((roleName, i) => ({
        id: `p${i + 1}`,
        name: `P${i + 1}`,
        roleName,
    }));
    const good = roleNames
        .map((r, i) => ({ r, i }))
        .filter((x) => !/^(Imp|Poisoner|Spy|Baron|Scarlet Woman)$/.test(x.r));
    const red = good[Math.min(redHerringIndex, good.length - 1)];
    return engine.createGameState({
        players,
        redHerringId: `p${red.i + 1}`,
    });
}

/** Force a full living state into night 1. */
function nightOne(state) {
    const r = engine.beginNight(state);
    r.state.phase = 'Night';
    r.state.day = 1;
    return r.state;
}

// ---------------------------------------------------------------------------
// Empath (Req 3.1)
// ---------------------------------------------------------------------------

describe('Empath (Req 3.1)', () => {
    it('counts an evil neighbor on one side only', () => {
        // seats: P1 Empath, P2 Imp, P3 Washerwoman, P4 Monk
        const state = nightOne(
            makeState(['Empath', 'Imp', 'Washerwoman', 'Monk'])
        );
        const payload = empathInfo(state, 'p1');
        assert.equal(payload.count, 1, 'Imp on the left (circular) counts');
    });

    it('counts 2 when both nearest living neighbors register evil', () => {
        // Circular: P1's neighbors are P5 (Baron, evil) and P2 (Poisoner, evil).
        const state = nightOne(
            makeState(['Empath', 'Poisoner', 'Washerwoman', 'Monk', 'Baron'])
        );
        const empathPayload = empathInfo(state, 'p1');
        assert.equal(empathPayload.count, 2);
        // The Spy, by contrast, registers as GOOD to the Empath (Req 5.2).
        const spyState = nightOne(
            makeState(['Empath', 'Spy', 'Washerwoman', 'Monk', 'Baron'])
        );
        assert.equal(empathInfo(spyState, 'p1').count, 1, 'Baron counts, Spy does not');
    });

    it('returns 0 with two good neighbors', () => {
        const state = nightOne(
            makeState(['Empath', 'Monk', 'Washerwoman', 'Chef'])
        );
        assert.equal(empathInfo(state, 'p1').count, 0);
    });

    it('skips dead seats to the nearest living neighbor', () => {
        // P1 Empath, P2 dead Monk, P3 Imp, P4 alive good.
        // Nearest living left of P1 (circular) is P4; right is P3.
        const state = nightOne(
            makeState(['Empath', 'Monk', 'Imp', 'Washerwoman'])
        );
        state.players[1].alive = false; // P2 dead
        const payload = empathInfo(state, 'p1');
        assert.equal(payload.count, 1, 'dead P2 skipped; Imp at P3 counts');
        assert.equal(payload.neighbors.left, 'P4');
        assert.equal(payload.neighbors.right, 'P3');
    });

    it('counts a Recluse neighbor (registers evil to the Empath)', () => {
        const state = nightOne(
            makeState(['Empath', 'Recluse', 'Monk', 'Chef'])
        );
        assert.equal(empathInfo(state, 'p1').count, 1);
    });

    it('counts a poisoned good neighbor as evil (Req 4.4)', () => {
        const state = nightOne(
            makeState(['Empath', 'Monk', 'Washerwoman', 'Chef'])
        );
        state.players[1].poisonedUntil = 'day1'; // P2 poisoned on night 1
        assert.equal(empathInfo(state, 'p1').count, 1);
    });

    it('ignores an evil-but-poisoned neighbor (inverted to good)', () => {
        const state = nightOne(
            makeState(['Empath', 'Poisoner', 'Washerwoman', 'Chef'])
        );
        state.players[1].poisonedUntil = 'day1';
        assert.equal(empathInfo(state, 'p1').count, 0);
    });
});

// ---------------------------------------------------------------------------
// Fortune Teller (Req 3.2)
// ---------------------------------------------------------------------------

describe('Fortune Teller (Req 3.2)', () => {
    // makeState picks the red herring among the good players (index into
    // the good list); default 1 = the first good non-FT player.

    it('answers YES when a target is the Imp', () => {
        const state = nightOne(
            makeState(['Fortune Teller', 'Monk', 'Chef', 'Imp', 'Washerwoman'])
        );
        // Red herring is P2 (Monk). Targets: the Imp (P4) and P5.
        assert.equal(
            fortuneTellerInfo(state, 'p1', 'p4', 'p5').answer,
            'YES'
        );
    });

    it('answers NO for two good non-herring targets', () => {
        const state = nightOne(
            makeState(['Fortune Teller', 'Imp', 'Monk', 'Washerwoman', 'Chef'])
        );
        // Red herring is P3 (Monk). Non-demon non-herring: P1, P5.
        assert.equal(
            fortuneTellerInfo(state, 'p1', 'p5', 'p1').answer,
            'NO'
        );
    });

    it('answers YES when a target is the red herring', () => {
        // Red herring forced to the second good (P3, Washerwoman).
        const state = nightOne(
            makeState(['Fortune Teller', 'Monk', 'Washerwoman', 'Imp', 'Chef'], 2)
        );
        assert.equal(state.redHerringId, 'p3');
        // Targets: the red herring P3 and the good non-herring P5.
        assert.equal(
            fortuneTellerInfo(state, 'p1', 'p3', 'p5').answer,
            'YES'
        );
    });

    it('answers YES when a target is a Recluse (registers as Demon)', () => {
        const state = nightOne(
            makeState(['Fortune Teller', 'Recluse', 'Monk', 'Imp', 'Chef'])
        );
        // Red herring is P3 (Monk). Targets: the Recluse P2 and P5.
        assert.equal(
            fortuneTellerInfo(state, 'p1', 'p2', 'p5').answer,
            'YES'
        );
    });

    it('answers NO when the Imp target is poisoned (inverted to good)', () => {
        const state = nightOne(
            makeState(['Fortune Teller', 'Monk', 'Washerwoman', 'Imp', 'Chef'])
        );
        // Red herring is P2 (Monk). Imp is P4.
        state.players[3].poisonedUntil = 'day1';
        assert.equal(
            fortuneTellerInfo(state, 'p1', 'p4', 'p5').answer,
            'NO'
        );
    });

    it('answers NO when both targets are ordinary good players', () => {
        const state = nightOne(
            makeState(['Fortune Teller', 'Monk', 'Chef', 'Washerwoman', 'Imp'], 3)
        );
        // Red herring is P4 (Washerwoman). Ordinary goods: P2, P3, P5(F? no, P5 is Imp).
        assert.equal(
            fortuneTellerInfo(state, 'p1', 'p2', 'p3').answer,
            'NO'
        );
    });
});

// ---------------------------------------------------------------------------
// Undertaker (Req 3.3)
// ---------------------------------------------------------------------------

describe('Undertaker (Req 3.3)', () => {
    it('reports "no execution" with an empty history', () => {
        const state = nightOne(
            makeState(['Undertaker', 'Monk', 'Chef', 'Imp'])
        );
        const payload = undertakerInfo(state, 'p1');
        assert.equal(payload.executed, null);
        assert.equal(payload.text, 'no execution');
    });

    it('reports the LAST execution when several exist', () => {
        const state = nightOne(
            makeState(['Undertaker', 'Monk', 'Chef', 'Imp'])
        );
        state.pastExecutions = [
            { playerId: 'p2', roleName: 'Monk', day: 1 },
            { playerId: 'p3', roleName: 'Chef', day: 2 },
        ];
        const payload = undertakerInfo(state, 'p1');
        assert.equal(payload.executed.roleName, 'Chef');
        assert.equal(payload.executed.day, 2);
        assert.equal(payload.executed.playerName, 'P3');
    });
});

// ---------------------------------------------------------------------------
// Spy (Req 3.4)
// ---------------------------------------------------------------------------

describe('Spy (Req 3.4)', () => {
    it('returns a true full grimoire snapshot sorted by seat', () => {
        const state = nightOne(
            makeState(['Spy', 'Monk', 'Chef', 'Imp', 'Recluse'])
        );
        state.players[1].alive = false;
        state.players[3].poisonedUntil = 'day1';
        const payload = spyGrimoire(state, 'p5');

        const g = payload.grimoire;
        assert.equal(g.players.length, 5);
        assert.equal(g.players[0].role.name, 'Spy');
        assert.equal(g.players[0].id, 'p1');
        assert.equal(g.players[1].alive, false); // Monk dead
        assert.equal(g.players[3].poisoned, true); // Imp poisoned
        assert.equal(g.players[4].role.name, 'Recluse');
        assert.equal(g.redHerringId, state.redHerringId);
    });

    it('exposes poison and flags but never mutates the state', () => {
        const state = nightOne(
            makeState(['Spy', 'Monk', 'Chef', 'Imp'])
        );
        const before = JSON.stringify(state);
        const payload = spyGrimoire(state, 'p1');
        payload.grimoire.players[0].role.name = 'MUTATED';
        assert.equal(JSON.stringify(state), before, 'snapshot is a deep copy');
    });
});

// ---------------------------------------------------------------------------
// Ravenkeeper (Req 7.1)
// ---------------------------------------------------------------------------

describe('Ravenkeeper (Req 7.1)', () => {
    it('learns the target\'s true character', () => {
        const state = nightOne(
            makeState(['Ravenkeeper', 'Monk', 'Imp', 'Washerwoman'])
        );
        const payload = ravenkeeperInfo(state, 'p1', 'p3');
        assert.equal(payload.target.roleName, 'Imp');
        assert.equal(payload.target.playerName, 'P3');
    });

    it('learns a true character even for a misregistering Spy target', () => {
        const state = nightOne(
            makeState(['Ravenkeeper', 'Spy', 'Monk', 'Imp'])
        );
        // The Spy registers good/Townsfolk to info abilities, but the
        // Ravenkeeper learns the TRUE character.
        const payload = ravenkeeperInfo(state, 'p1', 'p2');
        assert.equal(payload.target.roleName, 'Spy');
    });
});
