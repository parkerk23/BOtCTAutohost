/**
 * registration.js - the registration layer for Blood on the Clocktower
 * (Trouble Brewing).
 *
 * Single entry point answering: "what does this player register as, to this
 * asking ability, right now?" (design.md, Registration Layer).
 *
 * Rules encoded:
 *   - Base: team from `role.team` (Req glossary).
 *   - Poison inversion (Req 4.4): a poisoned player registers as the
 *     OPPOSITE team to info abilities.
 *   - Recluse (Req 5.1): registers as evil / Minion / Demon to evil- or
 *     demon-checking abilities (deterministic default: always misregisters).
 *     To the Virgin's nomination trigger the Recluse may register as a
 *     Townsfolk (Req 5.4); the deterministic default takes that branch.
 *   - Spy (Req 5.2): registers as good / Townsfolk / Outsider to info
 *     abilities (deterministic default: always misregisters; Townsfolk to
 *     Townsfolk-checkers, Outsider to the Librarian).
 *   - Red herring (Req 5.3): the chosen good player registers as the Demon
 *     ONLY to the Fortune Teller.
 *
 * Registration is computed per query, never stored (design.md key decision):
 * it depends on the asking ability and the poison state.
 *
 * This module is self-contained: it requires only roles.js and takes the
 * data it needs as plain arguments (player object + a state/context object
 * with the same plain fields as the GameState produced by engine.js).
 *
 * Public API:
 *   registersAs(player, teamOrRole, asker, state) -> boolean
 *   isEvil(player) -> boolean            (true team, ignores registration)
 *   isGood(player) -> boolean            (true team, ignores registration)
 *   isDemonRegistering(player, asker, state) -> boolean
 *   isInfoAbility(asker) -> boolean
 */

'use strict';

const { Roles } = require('./roles.js');

// ---------------------------------------------------------------------------
// Role metadata: character name -> { name, team, category }
// ---------------------------------------------------------------------------

const ROLE_INDEX = (() => {
    const index = new Map();
    const categories = ['TOWNSFOLK', 'OUTSIDER', 'MINION', 'DEMON'];
    for (const cat of categories) {
        const group = Roles[cat];
        for (const key of Object.keys(group.roles)) {
            const role = group.roles[key];
            const team = cat === 'TOWNSFOLK' || cat === 'OUTSIDER' ? 'good' : 'evil';
            index.set(role.name, {
                name: role.name,
                team,
                category: group.name, // 'Townsfolk' | 'Outsider' | 'Minion' | 'Demon'
            });
        }
    }
    return index;
})();

const TEAM_CATEGORIES = {
    good: ['Townsfolk', 'Outsider'],
    evil: ['Minion', 'Demon'],
};

// ---------------------------------------------------------------------------
// Asker classification
// ---------------------------------------------------------------------------

/** Info abilities (glossary): abilities that reveal game information. */
const INFO_ABILITIES = new Set([
    'Washerwoman',
    'Librarian',
    'Investigator',
    'Chef',
    'Empath',
    'Fortune Teller',
    'Undertaker',
    'Spy',
    'Ravenkeeper',
]);

/**
 * Abilities whose question is "is this player evil / a Minion?".
 * The Recluse misregisters evil/minion to these (Req 5.1); the Spy
 * registers good to these (Req 5.2); poison inversion of a good player
 * makes them register evil to these (Req 4.4).
 */
const EVIL_CHECKING_ASKERS = new Set(['Chef', 'Empath', 'Investigator']);

/**
 * Abilities whose question is "is this player the Demon?".
 * The Recluse misregisters as the Demon to these (Req 5.1, Req 7.5);
 * the red herring registers as the Demon to the Fortune Teller (Req 5.3).
 */
const DEMON_CHECKING_ASKERS = new Set(['Fortune Teller', 'Slayer']);

/**
 * Abilities whose question is "is this player a Townsfolk?".
 * The Spy misregisters as a Townsfolk to these (Req 5.2); the Recluse may
 * register as a Townsfolk to the Virgin (Req 5.4).
 */
const TOWNSFOLK_CHECKING_ASKERS = new Set(['Washerwoman', 'Virgin']);

/** Abilities that check the Outsider category: only the Librarian. */
const OUTSIDER_CHECKING_ASKERS = new Set(['Librarian']);

function isInfoAbility(asker) {
    return INFO_ABILITIES.has(asker);
}

function asksEvil(asker) {
    return (
        EVIL_CHECKING_ASKERS.has(asker) ||
        // Demon-checking also counts as evil-checking for the Recluse
        // overlay (a Recluse may register as the Demon, which is evil).
        DEMON_CHECKING_ASKERS.has(asker)
    );
}

// ---------------------------------------------------------------------------
// Poison visibility (Req 4.4): inversion applies to info abilities only
// ---------------------------------------------------------------------------

/**
 * Whether the player's poison is active at the point of the query.
 *
 * The state context is optional; when absent, a set poison field is
 * treated as active (the caller controls the lifecycle and clears it).
 *
 * Supports both data models in the codebase:
 *   - engine.js:  `player.poisonedUntilDay` — the day number N the poison
 *     lasts through (applied night N, active through day N, cleared at the
 *     start of night N+1).
 *   - design/tests: `player.poisonedUntil` — 'dayN' string form of the same.
 * Active while the current point (day N during the Day phase, night N
 * during the Night phase) is <= the covered day.
 */
function poisonDay(player) {
    let raw = player.poisonedUntilDay != null ? player.poisonedUntilDay : player.poisonedUntil;
    if (raw == null) return null;
    if (typeof raw === 'string') {
        raw = Number(raw.replace(/^day/i, ''));
    }
    return Number.isFinite(raw) ? raw : null;
}

function isPoisonedNow(player, state) {
    if (!player) {
        return false;
    }
    // Injectable override for callers that compute the lifecycle elsewhere.
    if (state && typeof state.isPoisoned === 'function') {
        return !!state.isPoisoned(player);
    }
    const until = poisonDay(player);
    if (until === null) {
        return false;
    }
    if (!state) {
        // No lifecycle context: treat a set poison field as active.
        return true;
    }
    const now = state.phase === 'Day' ? state.day : state.night;
    if (!Number.isFinite(now)) {
        return true;
    }
    return now <= until;
}

// ---------------------------------------------------------------------------
// Registration mode (task 8.4)
// ---------------------------------------------------------------------------

/**
 * Whether a Recluse/Spy misregisters on this query. Default mode
 * ('default'): always, which keeps the engine deterministic. Random mode
 * (state.registrationMode === 'random'): a fresh coin flip per query, the
 * way a storyteller might choose; state.registrationRng overrides
 * Math.random for tests.
 */
function misregistersNow(state) {
    if (!state || state.registrationMode !== 'random') return true;
    const rng = typeof state.registrationRng === 'function' ? state.registrationRng : Math.random;
    return rng() < 0.5;
}

// ---------------------------------------------------------------------------
// Effective registration computation
// ---------------------------------------------------------------------------

/**
 * The player's effective registration as seen by `asker`.
 *
 * @returns {{team: 'good'|'evil', category: string|null, roleName: string, trueTeam: 'good'|'evil'}}
 */
function effectiveRegistration(player, asker, state) {
    const meta = ROLE_INDEX.get(player.role.name) || {
        name: player.role.name,
        team: player.role.team === 'evil' ? 'evil' : 'good',
        category: null,
    };
    const trueTeam = meta.team;
    const name = meta.name;

    let team = trueTeam;

    // 1. Poison inversion (Req 4.4) — info abilities see the opposite team.
    const poisoned = isPoisonedNow(player, state) && isInfoAbility(asker);

    // 2. Recluse / Spy overlays, applied when poison has not already
    //    inverted the team (a poisoned Recluse already registers evil;
    //    a poisoned Spy already registers good — same direction as the
    //    overlay, so the overlay only matters when not inverted).
    const recluseOverlay =
        name === 'Recluse' &&
        !poisoned &&
        (asksEvil(asker) || asker === 'Virgin') &&
        misregistersNow(state);
    const spyOverlay =
        name === 'Spy' &&
        !poisoned &&
        (isInfoAbility(asker) || asker === 'Virgin') &&
        misregistersNow(state);

    if (poisoned) {
        team = trueTeam === 'good' ? 'evil' : 'good';
    } else if (recluseOverlay) {
        if (asker === 'Virgin') {
            // Req 5.4: a Recluse nominating the Virgin may register as a
            // Townsfolk (and be executed). Deterministic default: yes.
            team = 'good';
        } else {
            team = 'evil';
        }
    } else if (spyOverlay) {
        // Req 5.2: the Spy registers as good to info abilities.
        team = 'good';
    }

    // Effective category.
    let category = meta.category;
    if (team === 'evil') {
        if (name === 'Recluse') {
            // Req 5.1: Minion to evil-checkers, Demon to demon-checkers.
            category = DEMON_CHECKING_ASKERS.has(asker) ? 'Demon' : 'Minion';
        } else {
            category = trueTeam === 'evil' ? meta.category : null;
        }
    } else {
        // team === 'good'
        if (name === 'Spy') {
            // Req 5.2: Townsfolk to Townsfolk-checkers, Outsider to the
            // Librarian; good (not evil) to evil-checkers.
            if (TOWNSFOLK_CHECKING_ASKERS.has(asker) || asker === 'Virgin') {
                category = 'Townsfolk';
            } else if (OUTSIDER_CHECKING_ASKERS.has(asker)) {
                category = 'Outsider';
            } else {
                category = 'Townsfolk';
            }
        } else if (name === 'Recluse' && asker === 'Virgin') {
            category = 'Townsfolk';
        }
        // Otherwise: true category (Townsfolk/Outsider), or null when the
        // team was inverted by poison (an evil player registering good has
        // no good category — category queries then answer false).
        if (poisoned && trueTeam === 'evil') {
            category = null;
        }
    }

    return { team, category, roleName: meta.name, trueTeam };
}

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

/**
 * Does `player` register as `teamOrRole` to the asking ability `asker`?
 *
 * @param {object} player   player record (role: {name, team}, poisonedUntilDay)
 * @param {string} teamOrRole one of 'good' | 'evil' | 'Townsfolk' |
 *                            'Outsider' | 'Minion' | 'Demon' | a character
 *                            name (e.g. 'Imp')
 * @param {string} asker     asking ability name, e.g. 'Fortune Teller',
 *                          'Empath', 'Slayer', 'Virgin', 'engine'
 * @param {object} [state]  state context (plain fields as in GameState:
 *                          redHerringId, phase, day, night). Optional;
 *                          without it there is no poison/red herring.
 * @returns {boolean}
 */
function registersAs(player, teamOrRole, asker, state) {
    if (!player || !player.role) {
        return false;
    }
    const reg = effectiveRegistration(player, asker, state);

    // Team queries.
    if (teamOrRole === 'good') return reg.team === 'good';
    if (teamOrRole === 'evil') return reg.team === 'evil';

    // Category queries.
    if (teamOrRole === 'Townsfolk') {
        return reg.team === 'good' && reg.category === 'Townsfolk';
    }
    if (teamOrRole === 'Outsider') {
        return reg.team === 'good' && reg.category === 'Outsider';
    }
    if (teamOrRole === 'Minion') {
        return reg.team === 'evil' && reg.category === 'Minion';
    }
    if (teamOrRole === 'Demon') {
        // Red herring (Req 5.3): Demon ONLY to the Fortune Teller.
        if (
            asker === 'Fortune Teller' &&
            state &&
            state.redHerringId != null &&
            player.id === state.redHerringId
        ) {
            return true;
        }
        return reg.team === 'evil' && reg.category === 'Demon';
    }

    // Specific character-name query (e.g. the Ravenkeeper learning a true
    // character, or a generic 'is this the Imp?' check).
    const target = ROLE_INDEX.get(teamOrRole);
    if (target) {
        if (player.role.name !== teamOrRole) {
            // Misregistration can only ever answer true for the special
            // roles above (Recluse/Spy/red herring handle categories), so a
            // named-character query about someone else is false.
            return false;
        }
        // A player only "registers as" their own character while their
        // team registration has not been inverted (a poisoned Imp
        // registers good, so the name check answers false to info askers).
        if (isInfoAbility(asker) && reg.team !== reg.trueTeam) {
            return false;
        }
        return true;
    }

    return false;
}

/**
 * Resolve a player's true team. Uses `role.team` when present (engine.js
 * data model) and falls back to the roles.js index otherwise (legacy
 * game.js players carry only `role.name`).
 */
function trueTeamOf(player) {
    if (!player || !player.role) {
        return null;
    }
    if (player.role.team === 'good' || player.role.team === 'evil') {
        return player.role.team;
    }
    const meta = ROLE_INDEX.get(player.role.name);
    return meta ? meta.team : null;
}

/**
 * True-team evil check (win conditions, demon info, Scarlet Woman
 * eligibility, Chef/Empath-adjacent counts). Ignores registration
 * overlays entirely.
 */
function isEvil(player) {
    return trueTeamOf(player) === 'evil';
}

/** True-team good check (mirror of isEvil). */
function isGood(player) {
    return trueTeamOf(player) === 'good';
}

/**
 * Does `player` register as the Demon to `asker`?
 * Covers: the Imp, a Recluse misregistering as the Demon (Req 5.1), and
 * the red herring to the Fortune Teller (Req 5.3). A poisoned (inverted)
 * Imp does not register as the Demon to info abilities (Req 4.4).
 */
function isDemonRegistering(player, asker, state) {
    return registersAs(player, 'Demon', asker, state);
}

module.exports = {
    registersAs,
    isEvil,
    isGood,
    isDemonRegistering,
    isInfoAbility,
    asksEvil,
    // exported for testing / engine reuse
    _effectiveRegistration: effectiveRegistration,
    _isPoisonedNow: isPoisonedNow,
    _ROLE_INDEX: ROLE_INDEX,
};
