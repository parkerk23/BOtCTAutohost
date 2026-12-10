'use strict';

/**
 * nightOrder.js — Trouble Brewing night order tables and sequence builder.
 *
 * Pure data + a pure function. No sockets, no mutation.
 *
 * Requirements: 6.1 (first-night official order: minion info, demon info,
 * then starting-info and night-action characters), 6.2 (other nights skip
 * first-night-only characters), 6.3 (skip dead or spent characters).
 *
 * The character set is restricted to the characters that exist in roles.js:
 *   Townsfolk:  Washerwoman, Monk, Librarian, Ravenkeeper, Investigator,
 *               Virgin, Chef, Slayer, Soldier, Mayor, Empath, Fortune Teller,
 *               Undertaker
 *   Outsider:   Saint, Recluse, Butler
 *   Minion:     Poisoner, Spy, Baron, Scarlet Woman
 *   Demon:      Imp
 *
 * Step shape:
 *   {
 *     name:     character name (matches Roles entries),
 *     kind:      'minion-info' | 'demon-info' | 'act' | 'info',
 *     wakesIf:  optional (state, player) => boolean — extra condition
 *               beyond "is alive and not spent" (used by the Ravenkeeper,
 *               who only wakes the night they died).
 *   }
 *
 * Compatibility with engine.js (created separately): the state is expected
 * to be a plain GameState with `players: [{id, name, seat, alive, role:
 * {name, team}, poisonedUntil, slayerUsed, ...}]` and `day` (1 = first
 * night), `phase`. The function tolerates missing optional flags.
 */

/** One-shot / spent predicates per character (Requirement 6.3). */
const SPENT_WHEN = {
    // Slayer is day-only and never appears in the night tables, but the
    // spent check is kept generic so any future one-shot character slots in.
    Slayer: (player) => Boolean(player && player.slayerUsed),
};

function isSpent(player) {
    if (!player) return false;
    const check = SPENT_WHEN[player.role && player.role.name];
    return check ? Boolean(check(player)) : false;
}

function roleName(player) {
    return player && player.role ? player.role.name : null;
}

/**
 * First night — official Trouble Brewing order, restricted to the roles.js
 * character set (Requirement 6.1).
 *
 * 1. Minion info: every Minion learns their team and the Demon.
 * 2. Demon info: the Imp learns its Minions and 3 bluffs.
 * 3. Night actions and starting info in official order. The Poisoner and
 *    Spy act (Poisoner chooses, Spy sees the grimoire) BEFORE the
 *    starting-info characters wake, so poison is in effect when later info
 *    resolves (Requirement 4.3). "Each night*" characters (Monk, Butler,
 *    Undertaker, Ravenkeeper) do not act on the first night. The Imp does
 *    not kill on the first night.
 */
const FIRST_NIGHT = Object.freeze([
    Object.freeze({ name: 'Poisoner', kind: 'minion-info' }),
    Object.freeze({ name: 'Spy', kind: 'minion-info' }),
    Object.freeze({ name: 'Scarlet Woman', kind: 'minion-info' }),
    Object.freeze({ name: 'Baron', kind: 'minion-info' }),
    Object.freeze({ name: 'Imp', kind: 'demon-info' }),
    Object.freeze({ name: 'Poisoner', kind: 'act' }),
    Object.freeze({ name: 'Spy', kind: 'info' }),
    Object.freeze({ name: 'Washerwoman', kind: 'info' }),
    Object.freeze({ name: 'Librarian', kind: 'info' }),
    Object.freeze({ name: 'Investigator', kind: 'info' }),
    Object.freeze({ name: 'Chef', kind: 'info' }),
    Object.freeze({ name: 'Empath', kind: 'info' }),
    Object.freeze({ name: 'Fortune Teller', kind: 'act' }),
]);

/**
 * Other nights — official Trouble Brewing order, restricted to roles.js
 * (Requirement 6.2). First-night-only characters (Washerwoman, Librarian,
 * Investigator, Chef) are absent. "Each night*" characters that did not
 * act on the first night (Monk, Butler, Undertaker) appear here.
 *
 * The Scarlet Woman is not listed separately: if she became the Imp she
 * simply is the Imp, and the Imp entry wakes her.
 *
 * The Ravenkeeper only wakes the night they die (Requirement 7.1): the
 * engine marks the freshly killed player with `diedTonight` and this table
 * wakes them via `wakesIf`. The Ravenkeeper is dead at that moment, so the
 * alive check must be relaxed for that step specifically.
 */
const OTHER_NIGHTS = Object.freeze([
    Object.freeze({ name: 'Poisoner', kind: 'act' }),
    Object.freeze({ name: 'Spy', kind: 'info' }),
    Object.freeze({ name: 'Monk', kind: 'act' }),
    // Note: the Scarlet Woman has no separate step. If she became the Imp
    // (Requirement 7.3) her role IS the Imp, so the Imp entry below wakes
    // her in the Imp's slot, in the official Scarlet Woman position.
    Object.freeze({ name: 'Empath', kind: 'info' }),
    Object.freeze({ name: 'Fortune Teller', kind: 'act' }),
    Object.freeze({ name: 'Undertaker', kind: 'info' }),
    Object.freeze({
        name: 'Ravenkeeper',
        kind: 'act',
        wakesIf: diedTonight,
    }),
    Object.freeze({ name: 'Butler', kind: 'act' }),
    Object.freeze({ name: 'Imp', kind: 'act' }),
]);

/** Ravenkeeper step: only wake the night the player died. */
function diedTonight(state, player) {
    return Boolean(player && player.diedTonight);
}

/**
 * Build the wake sequence for the current night of `state`.
 *
 * Returns an ordered array of entries:
 *   { playerId, playerName, seat, character, kind, reason }
 *
 * `state.day === 1` (or a `night === 1` marker) selects FIRST_NIGHT; any
 * later night selects OTHER_NIGHTS. For every step, all players whose
 * current character matches are considered; a player is skipped when:
 *   - they are dead (unless the step's `wakesIf` allows the dead, e.g. the
 *     Ravenkeeper dying tonight), or
 *   - their one-shot ability is already spent (Requirement 6.3).
 *
 * Dead/absent characters simply contribute no entry, so the sequence only
 * ever names living (or legitimately woken) players. The function never
 * mutates the state.
 */
function nightSequenceFor(state) {
    if (!state || !Array.isArray(state.players)) return [];

    const firstNight = isFirstNight(state);
    const table = firstNight ? FIRST_NIGHT : OTHER_NIGHTS;
    const sequence = [];

    for (const step of table) {
        for (const player of state.players) {
            if (roleName(player) !== step.name) continue;

            const allowedWhileDead = Boolean(
                step.wakesIf && step.wakesIf(state, player)
            );
            const alive = Boolean(player.alive);

            // Skip dead players unless the step explicitly wakes the dead
            // (Ravenkeeper dying tonight) or the player registers for the
            // step through its condition (Scarlet Woman turned Imp).
            if (!alive && !allowedWhileDead) continue;
            // For condition-gated steps, the condition must hold at all.
            if (step.wakesIf && !step.wakesIf(state, player)) continue;
            // Skip spent one-shot abilities (Requirement 6.3).
            if (isSpent(player)) continue;

            sequence.push({
                playerId: player.id,
                playerName: player.name,
                seat: player.seat,
                character: step.name,
                kind: step.kind,
                reason: reasonFor(step),
            });
        }
    }

    return sequence;
}

function isFirstNight(state) {
    if (typeof state.night === 'number') return state.night <= 1;
    if (typeof state.day === 'number') return state.day <= 1;
    return true; // No clock yet: treat as first night.
}

function reasonFor(step) {
    switch (step.kind) {
        case 'minion-info':
            return 'You learn your fellow Minions and the Demon.';
        case 'demon-info':
            return 'You learn your Minions and three not-in-play characters.';
        case 'info':
            return `You wake as the ${step.name} and receive information.`;
        case 'act':
        default:
            return `You wake as the ${step.name} and choose a player.`;
    }
}

module.exports = {
    FIRST_NIGHT,
    OTHER_NIGHTS,
    nightSequenceFor,
    // Exposed for tests/engine reuse.
    isSpent,
};
