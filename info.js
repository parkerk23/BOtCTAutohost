'use strict';

/**
 * info.js - info ability results (design.md, "Info Abilities").
 *
 * Every ability is a pure function (state, askerId, choices) -> payload:
 * no sockets, no mutation of the state, deterministic output. All
 * evil/minion/demon/team checks go through registration.js.
 *
 * This file currently contains the FIRST-NIGHT starting info (task 3.1):
 *   washerwomanInfo   (Req 2.1)
 *   librarianInfo     (Req 2.2, zero-outsider branch)
 *   investigatorInfo  (Req 2.3, zero-minion branch)
 *   chefInfo          (Req 2.4, circular adjacent evil-registering pairs)
 *
 * ONGOING info (Empath, Fortune Teller, Undertaker, Spy, Ravenkeeper)
 * lives in this file alongside the starting info.
 *
 * POISON (Reqs 2.5, 3.5, 4.2): the public functions are poison-aware —
 * each routes through dispatchPoison, so a poisoned asker receives a
 * deterministic FALSE payload (see the task 3.3 section below). The
 * truthful cores are named *Truth and never exported directly.
 *
 * Randomness (pair / bluff selection) is injectable via options.rng and
 * deterministic by default: the default rng is seeded from a hash of the
 * asker id plus every player's id and character, so the same state always
 * yields the same payload.
 */

const { Roles } = require('./roles.js');
const registration = require('./registration.js');

// ---------------------------------------------------------------------------
// Role metadata: character name -> category
// ---------------------------------------------------------------------------

const ROLE_CATEGORY = new Map();
const CATEGORY_ROLES = {
    Townsfolk: [],
    Outsider: [],
    Minion: [],
    Demon: [],
};
for (const group of Object.values(Roles)) {
    for (const role of Object.values(group.roles)) {
        ROLE_CATEGORY.set(role.name, group.name);
        CATEGORY_ROLES[group.name].push(role.name);
    }
}

/** True category ('Townsfolk' | 'Outsider' | 'Minion' | 'Demon') of a
 * player's actual character, or null when unknown. */
function trueCategoryOf(player) {
    if (!player || !player.role) return null;
    return ROLE_CATEGORY.get(player.role.name) || null;
}

// ---------------------------------------------------------------------------
// Deterministic RNG
// ---------------------------------------------------------------------------

/** Tiny deterministic seeded PRNG (mulberry32). */
function mulberry32(seed) {
    let a = seed >>> 0;
    return function rng() {
        a |= 0;
        a = (a + 0x6d2b79f5) | 0;
        let t = Math.imul(a ^ (a >>> 15), 1 | a);
        t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
}

/** FNV-1a-style string hash, 32-bit. */
function hashString(text) {
    let h = 2166136261;
    for (let i = 0; i < text.length; i++) {
        h ^= text.charCodeAt(i);
        h = Math.imul(h, 16777619);
    }
    return h >>> 0;
}

/**
 * Resolve the rng for a call: options.rng (injectable), else a PRNG
 * seeded from the state + asker so repeated calls on the same state are
 * identical (design: deterministic seeded rng).
 */
function resolveRng(state, askerId, options) {
    if (options && typeof options.rng === 'function') {
        return options.rng;
    }
    const key =
        String(askerId) +
        '|' +
        state.players
            .map((p) => `${p.id}:${p.role ? p.role.name : '?'}`)
            .join(',');
    return mulberry32(hashString(key));
}

function pickWith(rng, arr) {
    return arr[Math.floor(rng() * arr.length)];
}

// ---------------------------------------------------------------------------
// Shared helpers
// ---------------------------------------------------------------------------

function findPlayer(state, id) {
    return state.players.find((p) => p.id === id) || null;
}

/** Players in seating order (by seat, ascending). */
function seatedPlayers(state) {
    return state.players.slice().sort((a, b) => (a.seat || 0) - (b.seat || 0));
}

/**
 * Choose the wrong-category label shown on the bluff (bluffed) player.
 *
 * Requirements 2.2 / 2.3: each non-category revealed player is labeled
 * with a wrong character - preferred: a character NOT in play (so it can
 * never be the bluff player's actual character); fallback: any character
 * of the category the bluff player truly is not, and never the real
 * revealed character.
 */
function chooseBluffLabel(state, category, realCharacter, bluffPlayer, rng) {
    const inPlay = new Set(state.players.map((p) => p.role.name));
    const names = CATEGORY_ROLES[category] || [];
    const notInPlay = names.filter(
        (n) => !inPlay.has(n) && n !== realCharacter && n !== bluffPlayer.role.name
    );
    if (notInPlay.length > 0) {
        return pickWith(rng, notInPlay);
    }
    const anyWrong = names.filter(
        (n) => n !== realCharacter && n !== bluffPlayer.role.name
    );
    return anyWrong.length > 0 ? pickWith(rng, anyWrong) : null;
}

function pairEntry(player, label) {
    return {
        playerId: player.id,
        name: player.name,
        seat: player.seat,
        label,
    };
}

// ---------------------------------------------------------------------------
// Washerwoman / Librarian / Investigator (Reqs 2.1, 2.2, 2.3)
// ---------------------------------------------------------------------------

/**
 * Shared implementation of the three "1 of 2 players is a particular
 * character" starting-info abilities.
 *
 * Truthful branch: pick a REAL in-play character of `category` (a player
 * who truly is that character, excluding the asker); reveal that player
 * plus one bluff player; the real player is labeled with (named as) the
 * stated character, the bluff player with a wrong same-category label.
 *
 * Zero branch (Librarian/Investigator only, iff no such character is in
 * play): state that zero are in play.
 */
function trioInfo(type, category, askerCharacter, zeroNoun, state, askerId, options) {
    const asker = findPlayer(state, askerId);
    if (!asker) {
        throw new Error(`${askerCharacter} info: no player with id ${askerId}`);
    }
    const rng = resolveRng(state, askerId, options);

    // Real in-play characters of the category, excluding the asker.
    const candidates = state.players.filter(
        (p) => p.id !== askerId && trueCategoryOf(p) === category
    );

    // Zero-in-play branch (iff no such character in play). The
    // Washerwoman has no zero branch in the requirements; she returns an
    // explicit unavailable marker instead (degenerate, non-truthful
    // state that a legal script avoids).
    if (candidates.length === 0) {
        if (category === 'Townsfolk') {
            return {
                type,
                unavailable: true,
                statement: 'No Townsfolk character is in play to reveal.',
            };
        }
        return {
            type,
            zero: true,
            statement: `Zero ${zeroNoun}s are in play.`,
        };
    }

    // The real player: a player who truly is an in-play character of the
    // category. The stated character is their true character, so the
    // information is truthful (one of the two IS that character).
    const real = pickWith(rng, candidates);

    // The bluff player: any other player, preferring players who are NOT
    // of the category (Req 2.2/2.3 speak of "each non-category revealed
    // player" being labeled wrong).
    let others = state.players.filter(
        (p) => p.id !== askerId && p.id !== real.id && trueCategoryOf(p) !== category
    );
    if (others.length === 0) {
        others = state.players.filter((p) => p.id !== askerId && p.id !== real.id);
    }
    const bluff = others.length > 0 ? pickWith(rng, others) : null;

    const character = real.role.name;
    const pair = [pairEntry(real, character)];
    if (bluff) {
        const bluffLabel = chooseBluffLabel(state, category, character, bluff, rng);
        if (bluffLabel) {
            pair.push(pairEntry(bluff, bluffLabel));
        }
    }
    pair.sort((a, b) => (a.seat || 0) - (b.seat || 0));

    const named = pair.find((entry) => entry.label === character);
    const other = pair.find((entry) => entry.label !== character);
    const otherPart =
        other != null
            ? ` The other revealed player (${other.name}) might be the ${other.label}.`
            : '';
    return {
        type,
        character,
        pair,
        statement: `One of the revealed players (${named ? named.name : '?'}) is the ${character}.${otherPart}`,
    };
}

// ---------------------------------------------------------------------------
// Chef (Req 2.4)
// ---------------------------------------------------------------------------

/**
 * Chef truthful core (Req 2.4): how many pairs of evil-registering
 * players sit adjacently, in the actual seating order, counting the pair
 * spanning the last and first seats (circular).
 *
 * All evil checks go through registration.registersAs with the Chef as
 * the asker, so Recluse/Spy misregistration and poison inversion of the
 * counted players both apply (task 3.1, design Registration Layer).
 */
function chefTruth(state, askerId, options) {
    const asker = findPlayer(state, askerId);
    if (!asker) {
        throw new Error(`Chef info: no player with id ${askerId}`);
    }

    const seated = seatedPlayers(state);
    const n = seated.length;
    const evil = seated.map((p) => registration.registersAs(p, 'evil', 'Chef', state));

    let count = 0;
    for (let i = 0; i < n; i++) {
        const j = (i + 1) % n; // circular: seat n is adjacent to seat 1
        if (evil[i] && evil[j]) {
            count += 1;
        }
    }

    return {
        type: 'chef',
        evilPairs: count,
        statement: `There ${count === 1 ? 'is' : 'are'} ${count} pair${
            count === 1 ? '' : 's'
        } of evil players.`,
    };
}

// ---------------------------------------------------------------------------
// Poison dispatch (task 3.3, Reqs 2.5, 3.5, 4.2) is applied by the public
// wrappers at the bottom of this file: the truthful cores below are named
// *Truth and are never exported directly.
// ---------------------------------------------------------------------------

/** Req 2.1: Washerwoman truthful core. */
function washerwomanTruth(state, askerId, options) {
    return trioInfo(
        'washerwoman',
        'Townsfolk',
        'Washerwoman',
        'Townsfolk',
        state,
        askerId,
        options
    );
}

/** Req 2.2: Librarian truthful core, with the zero-outsider branch. */
function librarianTruth(state, askerId, options) {
    return trioInfo(
        'librarian',
        'Outsider',
        'Librarian',
        'Outsider',
        state,
        askerId,
        options
    );
}

/** Req 2.3: Investigator truthful core, with the zero-minion branch. */
function investigatorTruth(state, askerId, options) {
    return trioInfo(
        'investigator',
        'Minion',
        'Investigator',
        'Minion',
        state,
        askerId,
        options
    );
}

// ---------------------------------------------------------------------------
// ONGOING nightly info (task 3.2)
// ---------------------------------------------------------------------------

/**
 * Whether a player's poison is active right now, computed from the plain
 * GameState fields (phase, day, night, poisonedUntil 'dayN'), matching
 * the engine lifecycle (Req 4.1).
 */
function isPoisonedActive(state, player) {
    if (!player || player.poisonedUntil == null) return false;
    const raw =
        typeof player.poisonedUntil === 'number'
            ? player.poisonedUntil
            : Number(String(player.poisonedUntil).replace(/^day/i, ''));
    if (!Number.isFinite(raw)) return false;
    const now = state.phase === 'Day' ? state.day : state.night;
    if (!Number.isFinite(now)) return true;
    return now <= raw;
}

/**
 * Empath truthful core (Req 3.1): the number of evil-REGISTERING living
 * players adjacent to the Empath in seating order, skipping dead seats
 * (nearest living neighbor on each side). A Recluse registers evil to
 * the Empath; a poisoned neighbor registers as the opposite team (Req
 * 4.4). (A poisoned Empath receives a false count — the task 3.3
 * wrapper below.)
 */
function empathTruth(state, askerId) {
    const asker = findPlayer(state, askerId);
    if (!asker) {
        throw new Error(`empathInfo: unknown player id ${askerId}`);
    }
    const order = seatedPlayers(state);
    const idx = order.findIndex((p) => p.id === askerId);
    const n = order.length;

    /** Nearest LIVING player `step` seats away in `direction`, or null. */
    const nearestLiving = (direction) => {
        for (let step = 1; step < n; step++) {
            const c = order[(((idx + direction * step) % n) + n) % n];
            if (c.alive) return c;
        }
        return null; // no other living player
    };

    const left = nearestLiving(-1);
    const right = nearestLiving(1);

    const count = [left, right].filter(
        (neighbor) =>
            neighbor !== null &&
            registration.registersAs(neighbor, 'evil', 'Empath', state)
    ).length;

    return {
        type: 'empath',
        count,
        neighbors: {
            left: left ? left.name : null,
            right: right ? right.name : null,
        },
    };
}

/**
 * Fortune Teller truthful core (Req 3.2): YES iff either target
 * registers as the Demon to the Fortune Teller — the Imp, a Recluse
 * registering as the Demon (Req 5.1), or the Red Herring (Req 5.3,
 * FT-only). A poisoned target inverts (Req 4.4). (A poisoned Fortune
 * Teller receives the opposite answer — the task 3.3 wrapper below.)
 */
function fortuneTellerTruth(state, askerId, target1Id, target2Id) {
    const t1 = findPlayer(state, target1Id);
    const t2 = findPlayer(state, target2Id);
    if (!t1 || !t2) {
        throw new Error('fortuneTellerInfo: unknown target id');
    }

    const demon =
        registration.isDemonRegistering(t1, 'Fortune Teller', state) ||
        registration.isDemonRegistering(t2, 'Fortune Teller', state);

    return {
        type: 'fortuneTeller',
        answer: demon ? 'YES' : 'NO',
        targets: [t1.name, t2.name],
    };
}

/**
 * Undertaker truthful core (Req 3.3): the character of the player
 * executed the previous day (the last entry of state.pastExecutions),
 * or "no execution". (A poisoned Undertaker receives false information —
 * the task 3.3 wrapper below.)
 */
function undertakerTruth(state, askerId) {
    const executions = state.pastExecutions || [];
    const last = executions.length > 0 ? executions[executions.length - 1] : null;

    if (!last) {
        return { type: 'undertaker', executed: null, text: 'no execution' };
    }

    const player = findPlayer(state, last.playerId);
    return {
        type: 'undertaker',
        executed: {
            playerId: last.playerId,
            playerName: player ? player.name : `player ${last.playerId}`,
            roleName: last.roleName,
            day: last.day,
        },
        text: `${last.roleName} was executed (day ${last.day})`,
    };
}

/**
 * Spy truthful core (Req 3.4): a full TRUE grimoire snapshot — every
 * player's character, alive/dead status, poison, and flags, plus the red
 * herring and the execution history. Deep-copied and seat-sorted; never
 * mutates state. (A poisoned Spy sees a scrambled view — the task 3.3
 * wrapper below.)
 */
function spyGrimoireTruth(state, askerId) {
    const players = seatedPlayers(state).map((p) => ({
        id: p.id,
        name: p.name,
        seat: p.seat,
        alive: Boolean(p.alive),
        role: { name: p.role.name, team: p.role.team },
        poisoned: isPoisonedActive(state, p),
        poisonedUntil: p.poisonedUntil != null ? String(p.poisonedUntil) : null,
        slayerUsed: Boolean(p.slayerUsed),
        virginTriggered: Boolean(p.virginTriggered),
        ghostVoteUsed: Boolean(p.ghostVoteUsed),
        butlerMasterId: p.butlerMasterId != null ? p.butlerMasterId : null,
        diedTonight: Boolean(p.diedTonight),
    }));

    return {
        type: 'spy',
        grimoire: {
            day: state.day,
            night: state.night,
            phase: state.phase,
            redHerringId: state.redHerringId != null ? state.redHerringId : null,
            players,
            pastExecutions: (state.pastExecutions || []).map((e) => ({
                playerId: e.playerId,
                roleName: e.roleName,
                day: e.day,
            })),
        },
    };
}

/**
 * Ravenkeeper truthful core (Req 7.1): the TRUE character of the chosen
 * target. (A poisoned Ravenkeeper receives a false character — the task
 * 3.3 wrapper below.)
 */
function ravenkeeperTruth(state, askerId, targetId) {
    const target = findPlayer(state, targetId);
    if (!target) {
        throw new Error(`ravenkeeperInfo: unknown target id ${targetId}`);
    }

    return {
        type: 'ravenkeeper',
        target: {
            playerId: target.id,
            playerName: target.name,
            roleName: target.role.name,
        },
        text: `${target.name} is the ${target.role.name}`,
    };
}

// ---------------------------------------------------------------------------
// POISONED FALSE INFO — the inverted-view transformation (task 3.3)
//
// Reqs 2.5, 3.5, 4.2: while the ASKER is poisoned, their ability is
// disabled and they receive FALSE information. The design (design.md,
// "Info Abilities") prescribes computing the info against a TRANSFORMED
// view of the state in which the asker's relevant registration inputs
// are inverted (Empath counts good-as-evil; the Fortune Teller gets the
// opposite answer; the Spy sees a scrambled grimoire; ...).
//
// Implementation: every public info function routes through
// `dispatchPoison`, which
//   1. detects the asker's active poison (Req 4.1 lifecycle),
//   2. computes the TRUTH against a state clone with only the asker's
//      own poison cleared (all other state — including OTHER players'
//      poison, which genuinely inverts their registration — is kept),
//   3. builds the false payload with a per-ability deterministic
//      inversion, and
//   4. validates the false payload DIFFERS from the truthful one,
//      applying a stronger inversion (count bump / alive flip) when the
//      first inversion coincidentally matches the truth.
//
// Everything is deterministic: no Math.random anywhere; pair/character
// selection uses the same seeded PRNG as the truthful cores.
// ---------------------------------------------------------------------------

/** Fixed, deterministic character-name list (roles.js order). */
const ALL_ROLE_NAMES = Array.from(ROLE_CATEGORY.keys());

/** Structural (deep) equality of two payloads. */
function payloadsEqual(a, b) {
    return JSON.stringify(a) === JSON.stringify(b);
}

/**
 * The next character name after `name` in the fixed role list (wrapping).
 * Always different from `name` because the list has more than one entry.
 */
function otherCharacterAfter(name) {
    const idx = ALL_ROLE_NAMES.indexOf(name);
    return ALL_ROLE_NAMES[(idx + 1 + ALL_ROLE_NAMES.length) % ALL_ROLE_NAMES.length];
}

/** Is the asker's poison active right now (Req 4.1 lifecycle)? */
function askerIsPoisoned(state, askerId) {
    const asker = findPlayer(state, askerId);
    return Boolean(asker) && isPoisonedActive(state, asker);
}

/**
 * A deep clone of `state` with ONLY the asker's poison cleared: the
 * view the asker's own ability would run against if it were not
 * disabled. Other players' poison is genuine state and is kept.
 */
function cleanViewOf(state, askerId) {
    const clone = JSON.parse(JSON.stringify(state));
    const asker = clone.players.find((p) => p.id === askerId);
    if (asker) {
        asker.poisonedUntil = null;
        asker.poisonedUntilDay = null;
    }
    return clone;
}

/**
 * Route an info ability through the poison transformation.
 *
 * @param truthFn (state, askerId, ...rest) -> truthful payload
 * @param falseFn (cleanState, askerId, truth, ...rest) -> false payload
 * @returns the truthful payload, or (asker poisoned) a payload that
 *          differs from the truth.
 */
function dispatchPoison(truthFn, falseFn, state, askerId, ...rest) {
    if (!askerIsPoisoned(state, askerId)) {
        return truthFn(state, askerId, ...rest);
    }
    const clean = cleanViewOf(state, askerId);
    const truth = truthFn(clean, askerId, ...rest);
    const lie = falseFn(clean, askerId, truth, ...rest);
    if (payloadsEqual(lie, truth)) {
        throw new Error(
            'poisoned info: inversion failed to produce a payload that differs from the truth'
        );
    }
    return lie;
}

// -- trio abilities (Washerwoman / Librarian / Investigator) ---------------

/**
 * False payload for the "1 of 2 players is a character" abilities.
 *
 * - Truth names a real in-play character of the category (or, for the
 *   Librarian/Investigator, is the zero-branch):
 *     * pair-branch truth -> claim ZERO are in play (provably false);
 *     * zero/unavailable truth -> FABRICATE a pair: state a category
 *       character that is not in play on a player who is not that
 *       character (nobody revealed is the stated character).
 * - The Washerwoman has no zero branch, so her false payload is always
 *   the fabricated pair.
 */
function poisonedTrio(type, category, zeroNoun, state, askerId, truth, options) {
    const rng = resolveRng(state, askerId, options);
    const others = state.players.filter((p) => p.id !== askerId);
    const inPlay = new Set(state.players.map((p) => p.role.name));
    const catNames = CATEGORY_ROLES[category] || [];
    const notInPlay = catNames.filter((n) => !inPlay.has(n));

    const fabricate = () => {
        // Character X: not in play, so nobody can truthfully be X; if
        // every category character were somehow in play, any name that
        // the labeled player is not.
        const A = pickWith(rng, others);
        const X =
            notInPlay.length > 0
                ? pickWith(rng, notInPlay)
                : catNames.find((n) => n !== A.role.name) || catNames[0];

        const pair = [pairEntry(A, X)];
        const bCandidates = others.filter((p) => p.id !== A.id && p.role.name !== X);
        if (bCandidates.length > 0) {
            const B = pickWith(rng, bCandidates);
            const bLabel =
                catNames.find((n) => n !== X && n !== B.role.name) || X;
            pair.push(pairEntry(B, bLabel));
        }
        pair.sort((a, b) => (a.seat || 0) - (b.seat || 0));

        const other = pair.length > 1 ? pair[1] : null;
        const otherPart = other
            ? ` The other revealed player (${other.name}) might be the ${other.label}.`
            : '';
        return {
            type,
            character: X,
            pair,
            statement: `One of the revealed players (${pair[0].name}) is the ${X}.${otherPart}`,
        };
    };

    if (truth.zero || truth.unavailable || category === 'Townsfolk') {
        return fabricate();
    }
    return {
        type,
        zero: true,
        statement: `Zero ${zeroNoun}s are in play.`,
    };
}

// -- Chef --------------------------------------------------------------------

/**
 * False Chef count: the inverted view counts adjacent pairs of players
 * registering GOOD (the asker perceives every registration flipped). If
 * that coincidentally equals the true count, the count is bumped until
 * it differs (the answer is then still false: it names a number of evil
 * pairs that is not the true number).
 */
function poisonedChef(state, askerId, truth) {
    const seated = seatedPlayers(state);
    const n = seated.length;
    const good = seated.map((p) => registration.registersAs(p, 'good', 'Chef', state));

    let count = 0;
    for (let i = 0; i < n; i++) {
        const j = (i + 1) % n;
        if (good[i] && good[j]) {
            count += 1;
        }
    }
    let guard = 0;
    while (count === truth.evilPairs && guard < n + 1) {
        count = (count + 1) % Math.max(n, 1);
        guard += 1;
    }

    return {
        type: 'chef',
        evilPairs: count,
        statement: `There ${count === 1 ? 'is' : 'are'} ${count} pair${
            count === 1 ? '' : 's'
        } of evil players.`,
    };
}

// -- Empath ------------------------------------------------------------------

/**
 * False Empath count: the inverted view counts neighbors registering
 * GOOD. If that equals the true count (exactly one of two neighbors is
 * evil, or no living neighbors), the count is bumped within 0..2 until
 * it differs — always false because the true count is different.
 */
function poisonedEmpath(state, askerId, truth) {
    const order = seatedPlayers(state);
    const idx = order.findIndex((p) => p.id === askerId);
    const n = order.length;

    const nearestLiving = (direction) => {
        for (let step = 1; step < n; step++) {
            const c = order[(((idx + direction * step) % n) + n) % n];
            if (c.alive) return c;
        }
        return null;
    };
    const left = nearestLiving(-1);
    const right = nearestLiving(1);

    let count = [left, right].filter(
        (neighbor) =>
            neighbor !== null &&
            registration.registersAs(neighbor, 'good', 'Empath', state)
    ).length;

    let guard = 0;
    while (count === truth.count && guard < 3) {
        count = (count + 1) % 3;
        guard += 1;
    }

    return {
        type: 'empath',
        count,
        neighbors: {
            left: left ? left.name : null,
            right: right ? right.name : null,
        },
    };
}

// -- Fortune Teller -----------------------------------------------------------

/** False FT answer: the opposite of the truthful answer (Req 3.5). */
function poisonedFortuneTeller(state, askerId, truth, target1Id, target2Id) {
    const t1 = findPlayer(state, target1Id);
    const t2 = findPlayer(state, target2Id);
    return {
        type: 'fortuneTeller',
        answer: truth.answer === 'YES' ? 'NO' : 'YES',
        targets: [t1 ? t1.name : truth.targets[0], t2 ? t2.name : truth.targets[1]],
    };
}

// -- Undertaker ----------------------------------------------------------------

/**
 * False Undertaker payload: when an execution truly occurred, claim
 * "no execution" (provably false); when none occurred, fabricate a
 * deterministic execution of a real player under a character they are
 * not (false because no execution happened).
 */
function poisonedUndertaker(state, askerId, truth) {
    if (truth.executed) {
        return { type: 'undertaker', executed: null, text: 'no execution' };
    }

    const order = seatedPlayers(state);
    const victim = order.find((p) => p.id !== askerId) || order[0];
    const roleName = otherCharacterAfter(victim.role.name);
    const day = state.day || 1;

    return {
        type: 'undertaker',
        executed: {
            playerId: victim.id,
            playerName: victim.name,
            roleName,
            day,
        },
        text: `${roleName} was executed (day ${day})`,
    };
}

// -- Spy ------------------------------------------------------------------------

/**
 * Scrambled grimoire: every player's CHARACTER is rotated one seat, every
 * alive flag is flipped, and the red herring is misreported — a
 * deterministic view that is false for at least one field per player, so
 * it can never deep-equal the truthful snapshot.
 */
function poisonedSpy(state, askerId, truth) {
    const seated = seatedPlayers(state);

    // Red herring lie: report a different player (preferring a good one,
    // since a red herring must be good).
    const goodIds = seated.filter((p) => p.role.team === 'good').map((p) => p.id);
    const trueRh = truth.grimoire.redHerringId;
    let rh;
    if (trueRh == null) {
        rh = goodIds.length > 0 ? goodIds[0] : seated[0].id;
    } else {
        const altGood = goodIds.filter((id) => id !== trueRh);
        const altAny = seated.filter((p) => p.id !== trueRh);
        rh =
            altGood.length > 0
                ? altGood[0]
                : altAny.length > 0
                    ? altAny[0].id
                    : null;
    }

    const players = seated.map((p, i) => {
        const donor = seated[(i + 1) % seated.length]; // role from the next seat
        return {
            id: p.id,
            name: p.name,
            seat: p.seat,
            alive: !p.alive,
            role: { name: donor.role.name, team: donor.role.team },
            poisoned: isPoisonedActive(state, p),
            poisonedUntil: p.poisonedUntil != null ? String(p.poisonedUntil) : null,
            slayerUsed: Boolean(p.slayerUsed),
            virginTriggered: Boolean(p.virginTriggered),
            ghostVoteUsed: Boolean(p.ghostVoteUsed),
            butlerMasterId: p.butlerMasterId != null ? p.butlerMasterId : null,
            diedTonight: Boolean(p.diedTonight),
        };
    });

    return {
        type: 'spy',
        grimoire: {
            day: state.day,
            night: state.night,
            phase: state.phase,
            redHerringId: rh,
            players,
            pastExecutions: (state.pastExecutions || []).map((e) => ({
                playerId: e.playerId,
                roleName: e.roleName,
                day: e.day,
            })),
        },
    };
}

// -- Ravenkeeper ------------------------------------------------------------------

/**
 * False Ravenkeeper payload: report a character the target is not —
 * deterministically the next character in the fixed role list, which
 * always differs from the target's true character.
 */
function poisonedRavenkeeper(state, askerId, truth, targetId) {
    const target = findPlayer(state, targetId);
    if (!target) {
        throw new Error(`ravenkeeperInfo: unknown target id ${targetId}`);
    }
    const roleName = otherCharacterAfter(target.role.name);
    return {
        type: 'ravenkeeper',
        target: {
            playerId: target.id,
            playerName: target.name,
            roleName,
        },
        text: `${target.name} is the ${roleName}`,
    };
}

// ---------------------------------------------------------------------------
// Public API: the ten info functions, each routed through dispatchPoison
// ---------------------------------------------------------------------------

/** Req 2.1 (truth) / 2.5 (poisoned): Washerwoman info. */
function washerwomanInfo(state, askerId, options) {
    return dispatchPoison(
        (s, a, o) => washerwomanTruth(s, a, o),
        (s, a, t, o) => poisonedTrio('washerwoman', 'Townsfolk', 'Townsfolk', s, a, t, o),
        state,
        askerId,
        options
    );
}

/** Req 2.2 (truth) / 2.5 (poisoned): Librarian info. */
function librarianInfo(state, askerId, options) {
    return dispatchPoison(
        (s, a, o) => librarianTruth(s, a, o),
        (s, a, t, o) => poisonedTrio('librarian', 'Outsider', 'Outsider', s, a, t, o),
        state,
        askerId,
        options
    );
}

/** Req 2.3 (truth) / 2.5 (poisoned): Investigator info. */
function investigatorInfo(state, askerId, options) {
    return dispatchPoison(
        (s, a, o) => investigatorTruth(s, a, o),
        (s, a, t, o) => poisonedTrio('investigator', 'Minion', 'Minion', s, a, t, o),
        state,
        askerId,
        options
    );
}

/** Req 2.4 (truth) / 2.5 (poisoned): Chef info. */
function chefInfo(state, askerId, options) {
    return dispatchPoison(
        (s, a, o) => chefTruth(s, a, o),
        poisonedChef,
        state,
        askerId,
        options
    );
}

/** Req 3.1 (truth) / 3.5 (poisoned): Empath info. */
function empathInfo(state, askerId) {
    return dispatchPoison(empathTruth, poisonedEmpath, state, askerId);
}

/** Req 3.2 (truth) / 3.5 (poisoned): Fortune Teller info. */
function fortuneTellerInfo(state, askerId, target1Id, target2Id) {
    return dispatchPoison(
        fortuneTellerTruth,
        poisonedFortuneTeller,
        state,
        askerId,
        target1Id,
        target2Id
    );
}

/** Req 3.3 (truth) / 3.5 (poisoned): Undertaker info. */
function undertakerInfo(state, askerId) {
    return dispatchPoison(undertakerTruth, poisonedUndertaker, state, askerId);
}

/** Req 3.4 (truth) / 3.5 (poisoned): Spy grimoire. */
function spyGrimoire(state, askerId) {
    return dispatchPoison(spyGrimoireTruth, poisonedSpy, state, askerId);
}

/** Req 7.1 (truth) / 3.5 (poisoned): Ravenkeeper info. */
function ravenkeeperInfo(state, askerId, targetId) {
    return dispatchPoison(
        ravenkeeperTruth,
        poisonedRavenkeeper,
        state,
        askerId,
        targetId
    );
}

// ---------------------------------------------------------------------------
// Exports
// ---------------------------------------------------------------------------

module.exports = {
    // public info API (poison-aware)
    washerwomanInfo,
    librarianInfo,
    investigatorInfo,
    chefInfo,
    empathInfo,
    fortuneTellerInfo,
    undertakerInfo,
    spyGrimoire,
    ravenkeeperInfo,
    // shared helpers
    findPlayer,
    seatedPlayers,
    isPoisonedActive,
    // exposed for tests / engine reuse
    _trueCategoryOf: trueCategoryOf,
    _chooseBluffLabel: chooseBluffLabel,
    askerIsPoisoned,
    cleanViewOf,
    dispatchPoison,
};

