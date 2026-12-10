'use strict';

// test.js (the runner) provides global describe/it/assert when it loads
// test files, so no import is needed here.
const {
    FIRST_NIGHT,
    OTHER_NIGHTS,
    nightSequenceFor,
} = require('../nightOrder.js');

// ---------------------------------------------------------------------------
// Local state factory — kept self-contained because engine.js is being
// authored concurrently. Shape matches the documented GameState contract.
// ---------------------------------------------------------------------------
function makePlayer(id, name, roleName, team, extra) {
    return Object.assign(
        {
            id,
            name,
            seat: id,
            alive: true,
            role: { name: roleName, team },
            poisonedUntil: null,
            slayerUsed: false,
            ghostVoteUsed: false,
        },
        extra || {}
    );
}

function makeState(players, day) {
    return {
        players,
        day: day === undefined ? 1 : day,
        phase: 'Night',
        nightActions: {},
        nominatedToday: [],
        executedToday: null,
        pastExecutions: [],
    };
}

function charactersOf(seq) {
    return seq.map((e) => e.character);
}

// ---------------------------------------------------------------------------
// Table shape (Requirements 6.1, 6.2)
// ---------------------------------------------------------------------------

describe('night order tables', () => {
    it('FIRST_NIGHT starts with minion info, then demon info, then actions', () => {
        const kinds = FIRST_NIGHT.map((s) => s.kind);
        const firstAct = kinds.indexOf('act');
        assert.ok(kinds.slice(0, firstAct === -1 ? kinds.length : firstAct)
            .every((k) => k === 'minion-info' || k === 'demon-info'),
            'first steps must be minion-info then demon-info');
        const demonInfoAt = kinds.indexOf('demon-info');
        assert.equal(demonInfoAt, 4, 'Imp demon info comes after the 4 minion-info steps');
        assert.equal(FIRST_NIGHT[0].name, 'Poisoner');
        // The Poisoner acts before the starting-info characters wake (4.3);
        // the Spy sees the grimoire last (official order).
        const poisonAct = FIRST_NIGHT.findIndex((s) => s.name === 'Poisoner' && s.kind === 'act');
        const washerwoman = FIRST_NIGHT.findIndex((s) => s.name === 'Washerwoman');
        assert.ok(poisonAct > -1 && poisonAct < washerwoman, 'Poisoner acts before Washerwoman info');
        assert.equal(FIRST_NIGHT[FIRST_NIGHT.length - 1].name, 'Spy');
    });

    it('first night: info order is Washerwoman, Librarian, Investigator, Chef', () => {
        const infoChars = FIRST_NIGHT.filter((s) => s.kind === 'info').map((s) => s.name);
        const expected = ['Washerwoman', 'Librarian', 'Investigator', 'Chef', 'Empath', 'Spy'];
        assert.deepEqual(infoChars, expected);
    });

    it('other nights skip first-night-only characters and include ongoing ones', () => {
        const names = OTHER_NIGHTS.map((s) => s.name);
        for (const firstOnly of ['Washerwoman', 'Librarian', 'Investigator', 'Chef']) {
            assert.ok(!names.includes(firstOnly), `${firstOnly} must not appear on later nights`);
        }
        for (const ongoing of ['Poisoner', 'Spy', 'Monk', 'Empath', 'Fortune Teller', 'Undertaker', 'Butler', 'Imp']) {
            assert.ok(names.includes(ongoing), `${ongoing} must appear on later nights`);
        }
        // Poisoner first; the Imp kills before the Ravenkeeper and Empath
        // wake (7.1); the Spy sees the grimoire last.
        assert.equal(names[0], 'Poisoner');
        assert.ok(names.indexOf('Imp') < names.indexOf('Ravenkeeper'));
        assert.ok(names.indexOf('Imp') < names.indexOf('Empath'));
        assert.equal(names[names.length - 1], 'Spy');
    });
});

// ---------------------------------------------------------------------------
// nightSequenceFor (Requirements 6.1, 6.2, 6.3)
// ---------------------------------------------------------------------------

describe('nightSequenceFor', () => {
    const fullRoster = [
        makePlayer(1, 'Ann', 'Poisoner', 'evil'),
        makePlayer(2, 'Bob', 'Washerwoman', 'good'),
        makePlayer(3, 'Cia', 'Librarian', 'good'),
        makePlayer(4, 'Dan', 'Investigator', 'good'),
        makePlayer(5, 'Eve', 'Chef', 'good'),
        makePlayer(6, 'Fay', 'Empath', 'good'),
        makePlayer(7, 'Gil', 'Fortune Teller', 'good'),
        makePlayer(8, 'Hal', 'Monk', 'good'),
        makePlayer(9, 'Ida', 'Butler', 'good'),
        makePlayer(10, 'Jon', 'Undertaker', 'good'),
        makePlayer(11, 'Kim', 'Ravenkeeper', 'good'),
        makePlayer(12, 'Lia', 'Spy', 'evil'),
        makePlayer(13, 'Max', 'Scarlet Woman', 'evil'),
        makePlayer(14, 'Nia', 'Baron', 'evil'),
        makePlayer(15, 'Odi', 'Imp', 'evil'),
    ];

    it('first night wakes everyone in table order (6.1)', () => {
        const seq = nightSequenceFor(makeState(fullRoster, 1));
        const chars = charactersOf(seq);
        assert.deepEqual(chars, [
            // minion info
            'Poisoner', 'Spy', 'Scarlet Woman', 'Baron',
            // demon info
            'Imp',
            // acts and starting info in official order
            'Poisoner', 'Washerwoman', 'Librarian', 'Investigator', 'Chef', 'Empath', 'Fortune Teller',
            'Butler', 'Spy',
        ]);
    });

    it('later nights use the other-nights table (6.2)', () => {
        const seq = nightSequenceFor(makeState(fullRoster, 2));
        const chars = charactersOf(seq);
        assert.deepEqual(chars, [
            'Poisoner', 'Monk', 'Imp', 'Empath', 'Fortune Teller',
            'Undertaker', 'Butler', 'Spy',
        ]);
        // Ravenkeeper not woken: did not die tonight.
        assert.ok(!chars.includes('Ravenkeeper'));
    });

    it('skips dead players on every night (6.3)', () => {
        const roster = fullRoster.map((p) =>
            p.name === 'Eve' || p.name === 'Fay' || p.name === 'Hal'
                ? Object.assign({}, p, { alive: false })
                : p
        );
        const seq = nightSequenceFor(makeState(roster, 2));
        const chars = charactersOf(seq);
        for (const dead of ['Chef', 'Empath', 'Monk']) {
            assert.ok(!chars.includes(dead), `${dead} must be skipped when dead`);
        }
        assert.deepEqual(chars, [
            'Poisoner', 'Imp', 'Fortune Teller', 'Undertaker', 'Butler', 'Spy',
        ]);
        // Dead players also skipped on the first night.
        const seq1 = nightSequenceFor(makeState(roster, 1));
        assert.ok(!charactersOf(seq1).includes('Chef'));
    });

    it('wakes the Ravenkeeper only on the night they died (7.1 timing)', () => {
        const roster = fullRoster.map((p) =>
            p.name === 'Kim'
                ? Object.assign({}, p, { alive: false, diedTonight: true })
                : p
        );
        const seq = nightSequenceFor(makeState(roster, 2));
        assert.deepEqual(charactersOf(seq), [
            'Poisoner', 'Monk', 'Imp', 'Ravenkeeper', 'Empath', 'Fortune Teller',
            'Undertaker', 'Butler', 'Spy',
        ]);

        // A dead Ravenkeeper who died on a previous night stays asleep.
        const oldDeath = fullRoster.map((p) =>
            p.name === 'Kim' ? Object.assign({}, p, { alive: false }) : p
        );
        assert.ok(!charactersOf(nightSequenceFor(makeState(oldDeath, 3))).includes('Ravenkeeper'));
    });

    it('treats a Scarlet Woman turned Imp as the Imp (covered by the Imp step)', () => {
        const roster = fullRoster.map((p) =>
            p.name === 'Max'
                ? Object.assign({}, p, { role: { name: 'Imp', team: 'evil' } })
                : p
        );
        // Remove the original Imp for a clean single-demon state.
        const clean = roster.filter((p) => p.name !== 'Odi');
        const seq = nightSequenceFor(makeState(clean, 2));
        const impSteps = seq.filter((e) => e.character === 'Imp');
        assert.equal(impSteps.length, 1);
        assert.equal(impSteps[0].playerName, 'Max');
        assert.ok(!charactersOf(seq).includes('Scarlet Woman'));
    });

    it('spent one-shot characters are skipped (6.3)', () => {
        // Slayer is day-only and never in the night tables; verify via isSpent
        // exported behavior plus a synthetic spent flag on a night character
        // is not required — no night-table character is one-shot. Instead
        // assert the generic guard: a slayerUsed flag never yields a wake.
        const { isSpent } = require('../nightOrder.js');
        const spentSlayer = makePlayer(20, 'Pat', 'Slayer', 'good', { slayerUsed: true });
        assert.ok(isSpent(spentSlayer));
        const freshSlayer = makePlayer(21, 'Qua', 'Slayer', 'good', { slayerUsed: false });
        assert.ok(!isSpent(freshSlayer));
        const seq = nightSequenceFor(makeState([...fullRoster, spentSlayer], 2));
        assert.ok(!seq.some((e) => e.playerName === 'Pat'), 'Slayer never wakes at night');
    });

    it('poisoned players still wake (poison gives false info, not silence)', () => {
        const roster = fullRoster.map((p) =>
            p.name === 'Fay' ? Object.assign({}, p, { poisonedUntil: 'day2' }) : p
        );
        const seq = nightSequenceFor(makeState(roster, 2));
        assert.ok(charactersOf(seq).includes('Empath'));
    });

    it('handles empty and malformed states gracefully', () => {
        assert.deepEqual(nightSequenceFor(null), []);
        assert.deepEqual(nightSequenceFor({}), []);
        assert.deepEqual(nightSequenceFor({ players: [], day: 3 }), []);
    });

    it('every entry carries id, seat, kind and reason', () => {
        const seq = nightSequenceFor(makeState(fullRoster, 1));
        assert.ok(seq.length > 0);
        for (const e of seq) {
            assert.ok(e.playerId !== undefined);
            assert.ok(e.seat !== undefined);
            assert.ok(typeof e.kind === 'string' && e.kind.length > 0);
            assert.ok(typeof e.reason === 'string' && e.reason.length > 0);
        }
    });
});
