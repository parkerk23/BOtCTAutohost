/**
 * engine.js - pure rules engine for Blood on the Clocktower (Trouble Brewing).
 *
 * Design (role-ability-correctness/design.md):
 *   - Pure functions over a plain GameState object, returning {state, events}.
 *   - No sockets, no timers: fully unit-testable headless.
 *   - Poison lifecycle (Req 4.1): poison applied during night N sets
 *     poisonedUntilDay = N, is active through day N, and is cleared at the
 *     start of night N+1 unless re-applied.
 *   - Red herring (Req 5.3): chosen at role assignment from good players.
 *
 * This file implements the GameState factory, phase helpers, and poison
 * lifecycle only. Night resolution, info abilities, and day mechanics are
 * implemented in later tasks (tasks 3.x, 4.x, 5.x).
 */

'use strict';

const { Roles } = require('./roles.js');
const registration = require('./registration.js');

// ---------------------------------------------------------------------------
// Role lookup: character name -> { name, team: 'good' | 'evil', category }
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
                ability: role.ability,
            });
        }
    }
    return index;
})();

function lookupRole(roleName) {
    const role = ROLE_INDEX.get(roleName);
    if (!role) {
        throw new Error(`Unknown role name: ${roleName}`);
    }
    return role;
}

// ---------------------------------------------------------------------------
// Player factory
// ---------------------------------------------------------------------------

/**
 * Create a player record.
 * @param {object} opts
 * @param {string} opts.id       unique player id (socket id in the adapter)
 * @param {string} opts.name     display name
 * @param {number} opts.seat     1-based seat number
 * @param {string} opts.roleName character name from roles.js (e.g. 'Imp')
 * @returns player object matching the GameState data model
 */
function createPlayer({ id, name, seat, roleName }) {
    const role = lookupRole(roleName);
    return {
        id,
        name,
        seat,
        alive: true,
        role: { name: role.name, team: role.team },
        // Poison lifecycle (Req 4.1): 'day' + N while the poison applied on
        // night N is active (through day N), or null. Cleared at the start
        // of night N+1.
        poisonedUntil: null,
        // Per-character flags
        slayerUsed: false,
        virginTriggered: false,
        butlerMasterId: null,
        // Ghost vote token (Req 8.2): one vote after death
        ghostVoteUsed: false,
    };
}

// ---------------------------------------------------------------------------
// GameState factory
// ---------------------------------------------------------------------------

/**
 * Create the initial GameState.
 *
 * @param {object} opts
 * @param {Array<{id: string, name: string, roleName: string}>} opts.players
 *        Seated order: seat i+1 is players[i].
 * @param {string|null} [opts.redHerringId]
 *        Explicit red herring; when omitted one is chosen from the good
 *        players at random (Req 5.3).
 * @param {function} [opts.rng] injectable random source, default Math.random.
 * @returns GameState
 */
function createGameState({ players, redHerringId = null, rng = Math.random }) {
    if (!Array.isArray(players) || players.length === 0) {
        throw new Error('createGameState requires a non-empty players array');
    }
    const seen = new Set();
    const playerRecords = players.map((p, i) => {
        if (seen.has(p.id)) {
            throw new Error(`Duplicate player id: ${p.id}`);
        }
        seen.add(p.id);
        return createPlayer({
            id: p.id,
            name: p.name,
            seat: i + 1,
            roleName: p.roleName,
        });
    });

    // Red herring (Req 5.3): exactly one good player, chosen at role
    // assignment, registers as the Demon to the Fortune Teller only.
    const goodPlayers = playerRecords.filter((p) => registration.isGood(p));
    if (goodPlayers.length === 0) {
        throw new Error('Cannot choose a red herring: no good players');
    }
    let chosenRedHerring = redHerringId;
    if (chosenRedHerring !== null) {
        const found = playerRecords.find((p) => p.id === chosenRedHerring);
        if (!found) {
            throw new Error(`redHerringId ${chosenRedHerring} is not a player`);
        }
        if (!registration.isGood(found)) {
            throw new Error('Red herring must be a good player');
        }
    } else {
        chosenRedHerring = goodPlayers[Math.floor(rng() * goodPlayers.length)].id;
    }

    return {
        players: playerRecords,
        // Night counter: 1-based; incremented by beginNight.
        night: 0,
        // Day counter: 1-based; set by beginDay after night N resolves.
        day: 0,
        phase: 'Lobby', // 'Lobby' | 'Night' | 'Day' | 'Ended'
        redHerringId: chosenRedHerring,
        // Night choices collected during the current night (filled by
        // collectNightChoice in task 4.1; structure defined here).
        nightActions: {
            monkProtect: null,      // player id
            impTarget: null,        // player id
            poisonerTarget: null,   // player id
            ftTargets: null,        // [playerId, playerId]
            butlerMaster: null,     // player id
        },
        // Day-phase nomination tracking (Req 8.1)
        nominatedToday: [],   // [{nominatorId, nomineeId}]
        executedToday: null,  // player id of the day's execution target
        pastExecutions: [],  // [{playerId, roleName, day}]
        winCondition: null,   // set by win.js in task 5.2
    };
}

// ---------------------------------------------------------------------------
// Phase helpers
// ---------------------------------------------------------------------------

function cloneState(state) {
    return JSON.parse(JSON.stringify(state));
}

/**
 * Begin the next night (Lobby -> night 1, or Day -> night N+1).
 *
 * Poison lifecycle (Req 4.1): any poison applied on night M (active through
 * day M) is cleared here once the new night number exceeds M, unless the
 * Poisoner re-applies it later in this night's resolution.
 *
 * @param {GameState} state
 * @returns {{state: GameState, events: Array<object>}}
 */
function beginNight(state) {
    const next = cloneState(state);
    const events = [];

    if (next.phase !== 'Lobby' && next.phase !== 'Day') {
        return {
            state,
            events: [
                {
                    type: 'actionRejected',
                    reason: `Cannot begin night from phase ${next.phase}`,
                },
            ],
        };
    }

    next.night += 1;

    // Clear poison whose covered day has passed (Req 4.1).
    for (const player of next.players) {
        const coveredDay = poisonDay(player.poisonedUntil);
        if (coveredDay !== null && coveredDay < next.night) {
            player.poisonedUntil = null;
            events.push({ type: 'poisonCleared', playerId: player.id, night: next.night });
        }
    }

    // Reset the night's collected choices.
    next.nightActions = {
        monkProtect: null,
        impTarget: null,
        poisonerTarget: null,
        ftTargets: null,
        butlerMaster: null,
    };

    next.phase = 'Night';
    events.push({ type: 'phase', phase: 'Night', night: next.night });

    return { state: next, events };
}

/**
 * Begin the day following night N (Night -> Day).
 * Day-phase tracking is reset here (Req 8.1 nomination guards).
 *
 * @param {GameState} state
 * @returns {{state: GameState, events: Array<object>}}
 */
function beginDay(state) {
    const next = cloneState(state);
    const events = [];

    if (next.phase !== 'Night') {
        return {
            state,
            events: [
                {
                    type: 'actionRejected',
                    reason: `Cannot begin day from phase ${next.phase}`,
                },
            ],
        };
    }

    next.day = next.night;
    next.nominatedToday = [];
    next.executedToday = null;
    next.phase = 'Day';
    events.push({ type: 'phase', phase: 'Day', day: next.day });

    return { state: next, events };
}

// ---------------------------------------------------------------------------
// Poison helpers (Req 4.1)
// ---------------------------------------------------------------------------

/** Parse 'dayN' into N, or null when not poisoned. */
function poisonDay(poisonedUntil) {
    if (typeof poisonedUntil !== 'string') return null;
    const match = /^day(\d+)$/.exec(poisonedUntil);
    return match ? Number(match[1]) : null;
}

/**
 * Apply poison to a player during night `state.night`'s resolution.
 * The poison is active for the remainder of night N and all of day N.
 * Mutates the state passed in (called from within resolveNight in task 4.1).
 *
 * @param {GameState} state (mutated)
 * @param {string} playerId
 * @returns {object|null} the emitted event, or null when the player is absent
 */
function applyPoison(state, playerId) {
    const player = state.players.find((p) => p.id === playerId);
    if (!player) {
        return null;
    }
    player.poisonedUntil = `day${state.night}`;
    return { type: 'poisonApplied', playerId, night: state.night, untilDay: state.night };
}

/**
 * Whether a player's ability is disabled by poison at the given point in
 * the lifecycle.
 *
 * - During night N: poisoned iff poison was applied on night N
 *   (poisonedUntil === 'dayN'). Poison from night N-1 was already cleared at
 *   the start of night N.
 * - During day N: poisoned iff poison was applied on night N.
 *
 * @param {GameState} state
 * @param {string} playerId
 * @returns {boolean}
 */
function isPoisoned(state, playerId) {
    const player = state.players.find((p) => p.id === playerId);
    if (!player || player.poisonedUntil === null) {
        return false;
    }
    const number = state.phase === 'Day' ? state.day : state.night;
    return poisonDay(player.poisonedUntil) === number;
}

module.exports = {
    // factory
    createPlayer,
    createGameState,
    // phase helpers
    beginNight,
    beginDay,
    // poison helpers
    applyPoison,
    isPoisoned,
    // utilities
    lookupRole,
};
