/**
 * Shared fast-check generators for Trouble Brewing GameState objects.
 *
 * Mirrors the GameState data model from
 * .kiro/specs/role-ability-correctness/design.md (Data Models section).
 * Deliberately does NOT import engine.js — states are built directly so
 * property tests stay independent of the engine implementation.
 *
 * Requirements: 2.1–2.5, 3.1–3.5 (shared generator infrastructure).
 */

'use strict';

const fc = require('fast-check');
const { Roles } = require('../roles');

// ---------------------------------------------------------------------------
// Character set derived from roles.js
// ---------------------------------------------------------------------------

const ALL_ROLES = [];
for (const [teamKey, teamDef] of Object.entries(Roles)) {
    const team = teamKey === 'TOWNSFOLK' ? 'good' : teamKey === 'OUTSIDER' ? 'good' : 'evil';
    for (const role of Object.values(teamDef.roles)) {
        ALL_ROLES.push({ name: role.name, team, category: teamDef.name });
    }
}

const ROLE_NAMES = ALL_ROLES.map((r) => r.name);
const TOWNSFOLK_NAMES = ALL_ROLES.filter((r) => r.category === 'Townsfolk').map((r) => r.name);
const OUTSIDER_NAMES = ALL_ROLES.filter((r) => r.category === 'Outsider').map((r) => r.name);
const MINION_NAMES = ALL_ROLES.filter((r) => r.category === 'Minion').map((r) => r.name);
const DEMON_NAMES = ALL_ROLES.filter((r) => r.category === 'Demon').map((r) => r.name);

// ---------------------------------------------------------------------------
// Seeded PRNG helpers (deterministic given a seed integer)
// ---------------------------------------------------------------------------

/** mulberry32: tiny deterministic seeded PRNG. */
function makeRng(seed) {
    let a = seed >>> 0;
    return function rng() {
        a |= 0;
        a = (a + 0x6d2b79f5) | 0;
        let t = Math.imul(a ^ (a >>> 15), 1 | a);
        t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
}

function shuffle(rng, arr) {
    const out = arr.slice();
    for (let i = out.length - 1; i > 0; i--) {
        const j = Math.floor(rng() * (i + 1));
        [out[i], out[j]] = [out[j], out[i]];
    }
    return out;
}

function pick(rng, arr) {
    return arr[Math.floor(rng() * arr.length)];
}

function pickMany(rng, arr, count) {
    const shuffled = shuffle(rng, arr);
    return shuffled.slice(0, Math.min(count, arr.length));
}

// ---------------------------------------------------------------------------
// Small primitive arbitraries
// ---------------------------------------------------------------------------

/** A role name drawn from roles.js. */
const genRole = fc.constantFrom(...ROLE_NAMES);

/** A player name. */
const genName = fc
    .integer({ min: 0, max: 9999 })
    .map((n) => `Player${String(n).padStart(4, '0')}`);

/** A seat number within a game of `count` players (seats are 1..count). */
const genSeat = (count) => fc.integer({ min: 1, max: count });

/** A poison expiry marker ('day2' etc.) or null. */
const genPoisonedUntil = fc.option(fc.integer({ min: 1, max: 10 }).map((d) => `day${d}`), {
    nil: null,
});

/** A game day number (1..5). */
const genDay = fc.integer({ min: 1, max: 5 });

/** A phase. */
const genPhase = fc.constantFrom('Lobby', 'Night', 'Day', 'Ended');

/**
 * A single well-formed player. Useful for targeted tests that need one
 * player rather than a whole state.
 */
const genPlayer = fc.record({
    id: fc.integer({ min: 1, max: 1000 }),
    name: genName,
    seat: fc.integer({ min: 1, max: 10 }),
    alive: fc.boolean(),
    roleName: genRole,
    poisonedUntil: genPoisonedUntil,
    slayerUsed: fc.boolean(),
    virginTriggered: fc.boolean(),
    ghostVoteUsed: fc.boolean(),
});

// ---------------------------------------------------------------------------
// State construction from a seed
// ---------------------------------------------------------------------------

function roleByName(name) {
    return ALL_ROLES.find((r) => r.name === name);
}

/**
 * Build a full GameState from a single integer seed.
 *
 * Shape (design.md Data Models):
 * {
 *   players: [{id, name, seat, alive, role: {name, team}, poisonedUntil,
 *              slayerUsed, virginTriggered, ghostVoteUsed, butlerMasterId}],
 *   day, phase, redHerringId,
 *   nightActions: {monkProtect, impTarget, poisonerTarget, ftTargets, butlerMaster},
 *   nominatedToday: [ids], executedToday, pastExecutions: [{playerId, roleName, day}]
 * }
 */
function buildState(seed) {
    const rng = makeRng(seed);
    const playerCount = 5 + Math.floor(rng() * 6); // 5..10

    // Composition: exactly one Demon (Imp), 0..2 Minions, rest good.
    const minionCount = Math.min(Math.floor(rng() * 3), playerCount - 2); // keep >= 2 good
    const demonName = pick(rng, DEMON_NAMES); // 'Imp'
    const minionNames = pickMany(rng, MINION_NAMES, minionCount);
    const goodCount = playerCount - 1 - minionCount;
    const goodNames = pickMany(rng, TOWNSFOLK_NAMES.concat(OUTSIDER_NAMES), goodCount);

    const roleNames = [demonName].concat(minionNames, goodNames);

    // Seats: a permutation of 1..playerCount.
    const seats = [];
    for (let i = 1; i <= playerCount; i++) seats.push(i);
    const seatOrder = shuffle(rng, seats);

    // Sort players by seat so seating order is ascending (Chef etc. rely on it).
    const players = roleNames
        .map((roleName, i) => {
            const role = roleByName(roleName);
            return {
                id: i + 1,
                name: `Player${i + 1}`,
                seat: seatOrder[i],
                alive: true, // set below
                role: { name: role.name, team: role.team },
                poisonedUntil: null,
                slayerUsed: false,
                virginTriggered: false,
                ghostVoteUsed: false,
                butlerMasterId: null,
            };
        })
        .sort((a, b) => a.seat - b.seat);

    // Alive set: keep the Imp and at least one other player alive, kill a
    // random subset of the rest (each other player dies with p ~ 0.25).
    const others = players.filter((p) => p.role.name !== demonName);
    const doomed = new Set(pickMany(rng, others.slice(1), Math.floor(rng() * (others.length - 1))));
    for (const p of players) {
        p.alive = p.role.name === demonName || p.id === others[0].id ? true : !doomed.has(p);
    }
    // Dead players may or may not have spent their ghost vote.
    for (const p of players) {
        if (!p.alive) p.ghostVoteUsed = rng() < 0.5;
    }

    // Poison: 0..2 poisoned players, expiry within a plausible day window.
    const day = 1 + Math.floor(rng() * 5);
    const poisonTargets = pickMany(rng, players, Math.floor(rng() * 3));
    for (const p of poisonTargets) {
        if (rng() < 0.7) {
            p.poisonedUntil = `day${day + Math.floor(rng() * 2)}`;
        }
    }

    // Butler master: if a Butler is in play, pick another player.
    const butler = players.find((p) => p.role.name === 'Butler');
    if (butler) {
        const candidates = players.filter((p) => p.id !== butler.id);
        butler.butlerMasterId = pick(rng, candidates).id;
    }

    // Red herring: exactly one good player (Req 5.3), prefer an alive one.
    const goodPlayers = players.filter((p) => p.role.team === 'good');
    const aliveGood = goodPlayers.filter((p) => p.alive);
    const redHerring =
        (aliveGood.length > 0 && rng() < 0.8 ? pick(rng, aliveGood) : pick(rng, goodPlayers));

    // Past executions: 0..(day-1) entries referencing dead players.
    const deadPlayers = players.filter((p) => !p.alive);
    const pastExecutions = [];
    const maxExec = Math.min(day - 1, deadPlayers.length);
    const execCount = Math.floor(rng() * (maxExec + 1));
    const executed = pickMany(rng, deadPlayers, execCount);
    for (let i = 0; i < executed.length; i++) {
        pastExecutions.push({
            playerId: executed[i].id,
            roleName: executed[i].role.name,
            day: 1 + i,
        });
    }

    // Day-phase miscellany.
    const aliveIds = players.filter((p) => p.alive).map((p) => p.id);
    const nominatedToday = rng() < 0.5 ? pickMany(rng, aliveIds, 1) : [];
    const executedToday = rng() < 0.3 && nominatedToday.length > 0 ? nominatedToday[0] : null;

    // Fortune Teller picks two distinct players.
    const ft1 = pick(rng, players);
    const ft2 = pick(rng, players.filter((p) => p.id !== ft1.id));

    return {
        players,
        day,
        phase: rng() < 0.5 ? 'Day' : 'Night',
        redHerringId: redHerring.id,
        nightActions: {
            monkProtect: rng() < 0.5 ? pick(rng, players).id : null,
            impTarget: pick(rng, players.filter((p) => p.role.name !== demonName)).id,
            poisonerTarget: minionNames.includes('Poisoner') ? pick(rng, players).id : null,
            ftTargets: [ft1.id, ft2.id],
            butlerMaster: butler ? butler.butlerMasterId : null,
        },
        nominatedToday,
        executedToday,
        pastExecutions,
    };
}

/**
 * The main arbitrary: full GameState objects for 5–10 player Trouble
 * Brewing games. Deterministic in the seed, so fast-check shrinking works
 * (shrinking the seed shrinks toward state #0).
 */
const genState = fc
    .integer({ min: 0, max: 0x7fffffff })
    .map((seed) => buildState(seed));

module.exports = {
    // arbitraries
    genState,
    genRole,
    genName,
    genSeat,
    genPoisonedUntil,
    genDay,
    genPhase,
    genPlayer,
    // character data
    ROLE_NAMES,
    TOWNSFOLK_NAMES,
    OUTSIDER_NAMES,
    MINION_NAMES,
    DEMON_NAMES,
    // helpers (useful in property tests / reference implementations)
    buildState,
    roleByName,
    makeRng,
    shuffle,
    pick,
    pickMany,
};
