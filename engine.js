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
 * Contents:
 *   - GameState factory, phase helpers, poison lifecycle (task 2.1)
 *   - Night resolution: collectNightChoice / resolveNight (task 4.1)
 *   - Kill chain: Monk, Soldier, Imp kill & starpass, Scarlet Woman,
 *     Mayor redirection, same-night Ravenkeeper (task 4.2)
 *   - Slayer day action (task 4.3)
 *   - Nominations, voting, Butler, Virgin (task 5.1)
 *   - endDay: execution, Saint, Undertaker feed, win checks (task 5.2)
 *
 * Events are plain objects. Events carrying `private: true` go only to
 * `playerId`; every other event is public to the room.
 */

'use strict';

const { Roles } = require('./roles.js');
const registration = require('./registration.js');
const info = require('./info.js');
const nightOrder = require('./nightOrder.js');
const win = require('./win.js');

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
function createGameState({ players, redHerringId = null, rng = Math.random, registrationMode = 'default' }) {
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
        // Recluse/Spy misregistration: 'default' (always) or 'random' (per
        // query, task 8.4).
        registrationMode: registrationMode === 'random' ? 'random' : 'default',
        // Night choices collected during the current night (filled by
        // collectNightChoice in task 4.1; structure defined here).
        nightActions: emptyNightActions(),
        // Day-phase nomination tracking (Req 8.1)
        nominatedToday: [],   // [{nominatorId, nomineeId}]
        currentNomination: null, // {nominatorId, nomineeId, voters: [ids]}
        nominations: [],      // closed tallies: [{nominatorId, nomineeId, votes, voters, threshold}]
        dayEnded: false,
        executedToday: null,  // player id of the day's execution target
        pastExecutions: [],  // [{playerId, roleName, day}]
        winCondition: null,   // {winner, reason} once the game ends
        // Night resolution cursor (index into the night table) and the
        // wake events already emitted this night ('step:playerId').
        nightStep: 0,
        woken: [],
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

    // Reset the night's collected choices and resolution cursor.
    next.nightActions = emptyNightActions();
    next.nightStep = 0;
    next.woken = [];
    next.currentNomination = null;
    for (const player of next.players) {
        player.diedTonight = false;
    }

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
    next.currentNomination = null;
    next.nominations = [];
    next.dayEnded = false;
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

// ---------------------------------------------------------------------------
// Shared helpers
// ---------------------------------------------------------------------------

function emptyNightActions() {
    return {
        monkProtect: null,       // player id
        impTarget: null,         // player id (the Imp itself = starpass)
        poisonerTarget: null,    // player id
        ftTargets: null,         // [playerId, playerId]
        butlerMaster: null,      // player id
        ravenkeeperTarget: null, // player id
    };
}

function findPlayer(state, id) {
    return state.players.find((p) => p.id === id) || null;
}

function alivePlayers(state) {
    return state.players.filter((p) => p.alive);
}

function categoryOf(player) {
    return lookupRole(player.role.name).category;
}

function reject(state, playerId, reason) {
    return {
        state,
        events: [{ type: 'actionRejected', playerId, private: true, reason }],
    };
}

function pickRandom(rng, arr) {
    return arr[Math.floor(rng() * arr.length)];
}

/** Minion and Demon info is only given in games of 7+ players. */
const EVIL_INFO_MIN_PLAYERS = 7;

/**
 * Which nightActions field and target shape each acting character uses.
 *   single: {targetId}; pair: {targetIds: [a, b]}
 */
const NIGHT_CHOICES = {
    Poisoner: { field: 'poisonerTarget', shape: 'single', aliveTarget: true },
    Monk: { field: 'monkProtect', shape: 'single', aliveTarget: true, notSelf: true },
    Imp: { field: 'impTarget', shape: 'single', aliveTarget: true },
    'Fortune Teller': { field: 'ftTargets', shape: 'pair' },
    Butler: { field: 'butlerMaster', shape: 'single', aliveTarget: true, notSelf: true },
    Ravenkeeper: { field: 'ravenkeeperTarget', shape: 'single' },
};

// ---------------------------------------------------------------------------
// Death, Scarlet Woman, and win checks (Reqs 7.3, 9.1, 9.2)
// ---------------------------------------------------------------------------

/**
 * Kill a player in place. Handles the Scarlet Woman conversion at Demon
 * death (Req 7.3) and the win check after every death (Reqs 9.1, 9.2).
 *
 * @param {object} [opts] {noSuccession: true} when the caller handles the
 *        Demon succession itself (starpass).
 * @returns {boolean} true when the game ended
 */
function killPlayer(state, playerId, cause, events, opts = {}) {
    const victim = findPlayer(state, playerId);
    if (!victim || !victim.alive) return false;

    const aliveBefore = alivePlayers(state).length;
    victim.alive = false;
    if (state.phase === 'Night') victim.diedTonight = true;
    events.push({ type: 'playerDied', playerId, cause, phase: state.phase });

    if (victim.role.name === 'Imp' && !opts.noSuccession) {
        // Req 7.3: an alive, unpoisoned Scarlet Woman becomes the Imp if 5
        // or more players were alive when the Demon died.
        const sw = state.players.find(
            (p) => p.alive && p.role.name === 'Scarlet Woman' && !isPoisoned(state, p.id)
        );
        if (sw && aliveBefore >= 5) {
            becomeImp(sw, events, 'scarletWoman');
        }
    }

    return checkWin(state, events);
}

function becomeImp(player, events, reason) {
    player.role = { name: 'Imp', team: 'evil' };
    events.push({ type: 'roleChanged', playerId: player.id, private: true, roleName: 'Imp', reason });
}

/** Run win.js; on a win, end the game and append gameEnded. */
function checkWin(state, events) {
    if (state.phase === 'Ended') return true;
    const result = win.checkWinCondition(state);
    if (!result) return false;
    events.push(win.endGame(state, result));
    return true;
}

// ---------------------------------------------------------------------------
// Night: collect choices (task 4.1)
// ---------------------------------------------------------------------------

/** Index of the player's acting ('act') step in tonight's table, or -1. */
function actStepIndex(state, player) {
    const table = nightOrder.tableFor(state);
    return table.findIndex((step) => step.kind === 'act' && step.name === player.role.name);
}

/**
 * Record a player's night choice (Req 6.4). Choices may arrive before the
 * player's slot comes up; resolveNight applies them in night order.
 * Rejected with no state change (private actionRejected): wrong phase,
 * unknown or ineligible actor, a slot already resolved, invalid targets.
 *
 * @param {object} choice {targetId} or {targetIds: [a, b]} (Fortune Teller)
 */
function collectNightChoice(state, playerId, choice) {
    if (state.phase !== 'Night') {
        return reject(state, playerId, 'It is not night.');
    }
    const player = findPlayer(state, playerId);
    if (!player) return reject(state, playerId, 'Unknown player.');

    const spec = NIGHT_CHOICES[player.role.name];
    const stepIndex = actStepIndex(state, player);
    if (!spec || stepIndex === -1) {
        return reject(state, playerId, 'You have no night action tonight.');
    }
    const step = nightOrder.tableFor(state)[stepIndex];
    if (nightOrder.entriesForStep(state, step).every((e) => e.playerId !== playerId)) {
        return reject(state, playerId, 'You do not wake tonight.');
    }
    if (stepIndex < state.nightStep) {
        return reject(state, playerId, 'Your turn tonight has already passed.');
    }

    const c = choice || {};
    let value;
    if (spec.shape === 'pair') {
        const ids = Array.isArray(c.targetIds) ? c.targetIds : null;
        if (!ids || ids.length !== 2 || ids[0] === ids[1]) {
            return reject(state, playerId, 'Choose two different players.');
        }
        if (!ids.every((id) => findPlayer(state, id))) {
            return reject(state, playerId, 'Unknown target.');
        }
        value = ids.slice();
    } else {
        const target = findPlayer(state, c.targetId);
        if (!target) return reject(state, playerId, 'Unknown target.');
        if (spec.notSelf && target.id === playerId) {
            return reject(state, playerId, 'You cannot choose yourself.');
        }
        if (spec.aliveTarget && !target.alive) {
            return reject(state, playerId, 'Choose a living player.');
        }
        value = target.id;
    }

    const next = cloneState(state);
    next.nightActions[spec.field] = value;
    return {
        state: next,
        events: [{ type: 'choiceAccepted', playerId, private: true, character: player.role.name }],
    };
}

// ---------------------------------------------------------------------------
// Night: resolve in night order (tasks 4.1, 4.2)
// ---------------------------------------------------------------------------

/**
 * Resolve the night from the cursor onward, in night order (Reqs 4.3,
 * 6.1, 6.2, 6.4). A step whose player has not chosen yet pauses
 * resolution (a private `wake` with awaitingChoice asks them); call again
 * after the choice is collected. With options.force, missing choices
 * default to "no action" so a disconnected player cannot deadlock the
 * night.
 *
 * When every step is resolved, the game advances to Day with a public
 * `dawn` event listing tonight's deaths.
 *
 * @param {object} [options] {force: boolean, skipCurrent: boolean (default
 *        only the step currently waiting), rng: () => number}
 */
function resolveNight(state, options = {}) {
    if (state.phase !== 'Night') {
        return reject(state, null, 'Cannot resolve the night outside the Night phase.');
    }
    const rng = typeof options.rng === 'function' ? options.rng : Math.random;
    const next = cloneState(state);
    const events = [];
    const table = nightOrder.tableFor(next);
    let skipped = false;

    for (; next.nightStep < table.length; next.nightStep++) {
        const step = table[next.nightStep];
        if (
            (step.kind === 'minion-info' || step.kind === 'demon-info') &&
            next.players.length < EVIL_INFO_MIN_PLAYERS
        ) {
            continue;
        }
        for (const entry of nightOrder.entriesForStep(next, step)) {
            const player = findPlayer(next, entry.playerId);
            const spec = step.kind === 'act' ? NIGHT_CHOICES[step.name] : null;
            const pending = Boolean(spec) && next.nightActions[spec.field] == null;
            const wokenKey = `${next.nightStep}:${player.id}`;
            if (!next.woken.includes(wokenKey)) {
                next.woken.push(wokenKey);
                events.push({
                    type: 'wake',
                    playerId: player.id,
                    private: true,
                    character: step.name,
                    kind: step.kind,
                    reason: entry.reason,
                    awaitingChoice: pending,
                    choiceShape: spec ? spec.shape : null,
                });
            }
            if (pending && !options.force) {
                if (!options.skipCurrent || skipped) {
                    return { state: next, events };
                }
                skipped = true; // host skipped one stalled player
            }
            resolveStep(next, step, player, events, rng);
            if (next.phase === 'Ended') {
                return { state: next, events };
            }
        }
    }

    // All steps resolved: dawn (Req 6.4).
    const deaths = next.players.filter((p) => p.diedTonight).map((p) => p.id);
    const dayResult = beginDay(next);
    events.push(...dayResult.events);
    events.push({ type: 'dawn', day: dayResult.state.day, deaths });
    return { state: dayResult.state, events };
}

/** The player the night is currently waiting on, or null. */
function awaitingPlayer(state) {
    if (state.phase !== 'Night') return null;
    const table = nightOrder.tableFor(state);
    const step = table[state.nightStep];
    if (!step || step.kind !== 'act') return null;
    const spec = NIGHT_CHOICES[step.name];
    if (!spec || state.nightActions[spec.field] != null) return null;
    const entry = nightOrder.entriesForStep(state, step)[0];
    return entry ? entry.playerId : null;
}

function privateInfo(player, character, payload) {
    return { type: 'info', playerId: player.id, private: true, character, payload };
}

/** Apply one night step for one player (mutates state). */
function resolveStep(state, step, player, events, rng) {
    switch (step.kind) {
        case 'minion-info': {
            const demon = state.players.find((p) => p.role.name === 'Imp');
            const minions = state.players.filter(
                (p) => p.id !== player.id && categoryOf(p) === 'Minion'
            );
            events.push(
                privateInfo(player, step.name, {
                    type: 'minionInfo',
                    demon: demon ? { playerId: demon.id, name: demon.name } : null,
                    minions: minions.map((m) => ({ playerId: m.id, name: m.name })),
                })
            );
            return;
        }
        case 'demon-info': {
            const minions = state.players.filter((p) => categoryOf(p) === 'Minion');
            events.push(
                privateInfo(player, step.name, {
                    type: 'demonInfo',
                    minions: minions.map((m) => ({ playerId: m.id, name: m.name })),
                    bluffs: demonBluffs(state, rng),
                })
            );
            return;
        }
        case 'info':
            events.push(privateInfo(player, step.name, infoFor(state, step.name, player)));
            return;
        case 'act':
            resolveAct(state, step.name, player, events, rng);
            return;
        default:
            return;
    }
}

/** Three good characters not in play, for the Demon to bluff as. */
function demonBluffs(state, rng) {
    const inPlay = new Set(state.players.map((p) => p.role.name));
    const pool = [];
    for (const [name, role] of ROLE_INDEX) {
        if (role.team === 'good' && !inPlay.has(name)) pool.push(name);
    }
    const bluffs = [];
    while (bluffs.length < 3 && pool.length > 0) {
        bluffs.push(pool.splice(Math.floor(rng() * pool.length), 1)[0]);
    }
    return bluffs;
}

/** Info-step payloads (starting info, Empath, Undertaker, Spy). */
function infoFor(state, character, player) {
    switch (character) {
        case 'Washerwoman':
            return info.washerwomanInfo(state, player.id);
        case 'Librarian':
            return info.librarianInfo(state, player.id);
        case 'Investigator':
            return info.investigatorInfo(state, player.id);
        case 'Chef':
            return info.chefInfo(state, player.id);
        case 'Empath':
            return info.empathInfo(state, player.id);
        case 'Undertaker': {
            // Req 3.3: only the previous day's execution counts. During
            // night N, state.day is still N-1.
            const view = Object.assign({}, state, {
                pastExecutions: (state.pastExecutions || []).filter((e) => e.day === state.day),
            });
            return info.undertakerInfo(view, player.id);
        }
        case 'Spy':
            return info.spyGrimoire(state, player.id);
        default:
            console.warn(`engine: no info handler for ${character}`);
            return { type: 'none' };
    }
}

/** Apply an acting character's collected choice (mutates state). */
function resolveAct(state, character, player, events, rng) {
    const actions = state.nightActions;
    switch (character) {
        case 'Poisoner':
            if (actions.poisonerTarget != null) {
                const ev = applyPoison(state, actions.poisonerTarget);
                if (ev) {
                    events.push({
                        type: 'poisonApplied',
                        playerId: player.id,
                        private: true,
                        targetId: ev.playerId,
                        night: ev.night,
                    });
                }
            }
            return;
        case 'Monk':
            // Protection is read at kill time (and is void if the Monk was
            // poisoned earlier tonight).
            return;
        case 'Imp':
            resolveImpKill(state, player, events, rng);
            return;
        case 'Ravenkeeper':
            if (actions.ravenkeeperTarget != null) {
                events.push(
                    privateInfo(
                        player,
                        'Ravenkeeper',
                        info.ravenkeeperInfo(state, player.id, actions.ravenkeeperTarget)
                    )
                );
            }
            return;
        case 'Fortune Teller':
            if (Array.isArray(actions.ftTargets)) {
                const [a, b] = actions.ftTargets;
                events.push(
                    privateInfo(player, 'Fortune Teller', info.fortuneTellerInfo(state, player.id, a, b))
                );
            }
            return;
        case 'Butler':
            if (actions.butlerMaster != null) {
                player.butlerMasterId = actions.butlerMaster;
            }
            return;
        default:
            return;
    }
}

/** Is the player protected from the Demon tonight (Monk / Soldier)? */
function protectedFromDemon(state, target) {
    const monk = state.players.find((p) => p.role.name === 'Monk');
    if (
        monk &&
        monk.alive &&
        state.nightActions.monkProtect === target.id &&
        !isPoisoned(state, monk.id)
    ) {
        return true;
    }
    // Req 4.2: a poisoned Soldier is not protected.
    return target.role.name === 'Soldier' && !isPoisoned(state, target.id);
}

/**
 * The Imp's kill (Reqs 4.2, 7.2, 7.4): a poisoned Imp does nothing; a self
 * target is a starpass; Monk and Soldier protect; an unpoisoned Mayor
 * redirects the kill to another living player.
 */
function resolveImpKill(state, imp, events, rng) {
    const actions = state.nightActions;
    if (actions.impTarget == null || isPoisoned(state, imp.id)) return;

    if (actions.impTarget === imp.id) {
        // Req 7.2: starpass. A living Minion becomes the Imp (the Scarlet
        // Woman is preferred when alive), then the old Imp dies.
        const minions = state.players.filter((p) => p.alive && categoryOf(p) === 'Minion');
        const heir =
            minions.find((p) => p.role.name === 'Scarlet Woman') ||
            (minions.length > 0 ? pickRandom(rng, minions) : null);
        if (heir) becomeImp(heir, events, 'starpass');
        killPlayer(state, imp.id, 'starpass', events, { noSuccession: true });
        return;
    }

    let target = findPlayer(state, actions.impTarget);
    if (!target || !target.alive || protectedFromDemon(state, target)) return;

    if (target.role.name === 'Mayor' && !isPoisoned(state, target.id)) {
        // Req 7.4: another living player dies instead.
        const candidates = state.players.filter(
            (p) =>
                p.alive &&
                p.id !== target.id &&
                p.role.name !== 'Imp' &&
                !protectedFromDemon(state, p)
        );
        if (candidates.length > 0) {
            target = pickRandom(rng, candidates);
        }
    }
    killPlayer(state, target.id, 'demon', events);
}

// ---------------------------------------------------------------------------
// Day: Slayer (task 4.3)
// ---------------------------------------------------------------------------

/**
 * Req 7.5: once per game the Slayer publicly shoots a player, who dies
 * only if they register as the Demon to the Slayer and the Slayer is alive
 * and unpoisoned. Anyone may claim to shoot; for a non-Slayer nothing
 * happens.
 */
function resolveSlayerShot(state, shooterId, targetId) {
    if (state.phase !== 'Day' || state.dayEnded) {
        return reject(state, shooterId, 'You can only shoot during the day.');
    }
    const shooter = findPlayer(state, shooterId);
    const target = findPlayer(state, targetId);
    if (!shooter || !target) return reject(state, shooterId, 'Unknown player.');
    if (!shooter.alive) return reject(state, shooterId, 'Dead players cannot shoot.');

    const next = cloneState(state);
    const events = [];
    const s = findPlayer(next, shooterId);
    const t = findPlayer(next, targetId);
    let hit = false;
    if (s.role.name === 'Slayer' && !s.slayerUsed) {
        s.slayerUsed = true;
        hit =
            !isPoisoned(next, s.id) &&
            t.alive &&
            registration.registersAs(t, 'Demon', 'Slayer', next);
    }
    events.push({ type: 'slayerShot', shooterId, targetId, hit });
    if (hit) killPlayer(next, t.id, 'slayer', events);
    return { state: next, events };
}

// ---------------------------------------------------------------------------
// Day: nominations and voting (task 5.1)
// ---------------------------------------------------------------------------

/** Req 8.5: votes needed to put a nominee on the block. */
function voteThreshold(state) {
    return Math.ceil(alivePlayers(state).length / 2);
}

/** Close the open nomination into a tally (mutates state). */
function closeNomination(state, events) {
    const nom = state.currentNomination;
    if (!nom) return;
    const tally = {
        nominatorId: nom.nominatorId,
        nomineeId: nom.nomineeId,
        votes: nom.voters.length,
        voters: nom.voters.slice(),
        threshold: voteThreshold(state),
    };
    state.nominations.push(tally);
    state.currentNomination = null;
    events.push(Object.assign({ type: 'nominationClosed' }, tally));
}

/**
 * Req 8.1: each living player nominates at most once per day and each
 * player is nominated at most once per day. Reqs 5.4, 8.4: the first
 * nomination of a living, unpoisoned Virgin by a player registering as a
 * Townsfolk executes the nominator immediately. A poisoned Virgin's first
 * nomination still spends the ability.
 */
function resolveNomination(state, nominatorId, nomineeId) {
    if (state.phase !== 'Day' || state.dayEnded) {
        return reject(state, nominatorId, 'Nominations are closed.');
    }
    const nominator = findPlayer(state, nominatorId);
    const nominee = findPlayer(state, nomineeId);
    if (!nominator || !nominee) return reject(state, nominatorId, 'Unknown player.');
    if (!nominator.alive) return reject(state, nominatorId, 'Dead players cannot nominate.');
    if (state.nominatedToday.some((n) => n.nominatorId === nominatorId)) {
        return reject(state, nominatorId, 'You have already nominated today.');
    }
    if (state.nominatedToday.some((n) => n.nomineeId === nomineeId)) {
        return reject(state, nominatorId, 'That player has already been nominated today.');
    }

    const next = cloneState(state);
    const events = [];
    closeNomination(next, events);
    next.nominatedToday.push({ nominatorId, nomineeId });
    next.currentNomination = { nominatorId, nomineeId, voters: [] };
    events.push({ type: 'nomination', nominatorId, nomineeId });

    const virgin = findPlayer(next, nomineeId);
    if (virgin.role.name === 'Virgin' && virgin.alive && !virgin.virginTriggered) {
        virgin.virginTriggered = true;
        const nom = findPlayer(next, nominatorId);
        if (
            !isPoisoned(next, virgin.id) &&
            registration.registersAs(nom, 'Townsfolk', 'Virgin', next)
        ) {
            next.currentNomination = null;
            events.push({ type: 'virginTriggered', nominatorId, virginId: virgin.id });
            executePlayerInPlace(next, nominatorId, 'virgin', events);
            next.dayEnded = true;
            if (next.phase !== 'Ended') {
                events.push({ type: 'dayEnded', day: next.day, executedId: nominatorId });
            }
        }
    }
    return { state: next, events };
}

/**
 * Req 8.2: living players vote freely; a dead player spends their single
 * ghost vote. Req 8.3: a living, unpoisoned Butler may only vote after
 * their living master has voted on this nomination.
 */
function resolveVote(state, voterId, nomineeId) {
    if (state.phase !== 'Day' || state.dayEnded) {
        return reject(state, voterId, 'Voting is closed.');
    }
    const nom = state.currentNomination;
    if (!nom || (nomineeId != null && nom.nomineeId !== nomineeId)) {
        return reject(state, voterId, 'There is no open vote on that player.');
    }
    const voter = findPlayer(state, voterId);
    if (!voter) return reject(state, voterId, 'Unknown player.');
    if (nom.voters.includes(voterId)) return reject(state, voterId, 'You have already voted.');
    if (!voter.alive && voter.ghostVoteUsed) {
        return reject(state, voterId, 'You have already used your ghost vote.');
    }
    if (voter.role.name === 'Butler' && voter.alive && !isPoisoned(state, voter.id)) {
        const master = findPlayer(state, voter.butlerMasterId);
        if (master && master.alive && !nom.voters.includes(master.id)) {
            return reject(state, voterId, 'Your master has not voted yet.');
        }
    }

    const next = cloneState(state);
    const v = findPlayer(next, voterId);
    next.currentNomination.voters.push(voterId);
    const ghost = !v.alive;
    if (ghost) v.ghostVoteUsed = true;
    return {
        state: next,
        events: [
            {
                type: 'vote',
                voterId,
                nomineeId: nom.nomineeId,
                ghost,
                count: next.currentNomination.voters.length,
            },
        ],
    };
}

/**
 * Typed day-action dispatcher (adapter entry point).
 * action: {type: 'nominate', nomineeId} | {type: 'vote', nomineeId} |
 *         {type: 'slay', targetId}
 */
function dayAction(state, playerId, action) {
    const a = action || {};
    switch (a.type) {
        case 'nominate':
            return resolveNomination(state, playerId, a.nomineeId);
        case 'vote':
            return resolveVote(state, playerId, a.nomineeId);
        case 'slay':
            return resolveSlayerShot(state, playerId, a.targetId);
        default:
            return reject(state, playerId, `Unknown day action: ${a.type}`);
    }
}

// ---------------------------------------------------------------------------
// Execution and end of day (task 5.2)
// ---------------------------------------------------------------------------

/**
 * Execute a player in place: Undertaker feed, Saint (Req 8.6), then the
 * Scarlet Woman and win checks via killPlayer.
 * @returns {boolean} true when the game ended
 */
function executePlayerInPlace(state, playerId, cause, events) {
    const player = findPlayer(state, playerId);
    if (!player || !player.alive) return false;
    state.executedToday = playerId;
    state.pastExecutions.push({ playerId, roleName: player.role.name, day: state.day });
    events.push({ type: 'execution', playerId, cause, day: state.day });

    if (player.role.name === 'Saint' && !isPoisoned(state, playerId)) {
        player.alive = false;
        events.push({ type: 'playerDied', playerId, cause, phase: state.phase });
        events.push(win.endGame(state, { winner: 'evil', reason: 'The Saint was executed.' }));
        return true;
    }
    return killPlayer(state, playerId, cause, events);
}

/** Pure wrapper: execute a player and return {state, events}. */
function executePlayer(state, playerId, cause = 'execution') {
    const next = cloneState(state);
    const events = [];
    executePlayerInPlace(next, playerId, cause, events);
    return { state: next, events };
}

/**
 * End the day (Req 8.5): the nominee with the most votes, at least
 * ceil(alive / 2) and not tied, is executed. Req 9.3: with no execution,
 * an alive unpoisoned Mayor with exactly 3 alive wins for good.
 */
function endDay(state) {
    if (state.phase !== 'Day') {
        return reject(state, null, 'Cannot end the day outside the Day phase.');
    }
    if (state.dayEnded) {
        return { state, events: [] };
    }
    const next = cloneState(state);
    const events = [];
    closeNomination(next, events);

    let executedId = next.executedToday;
    if (executedId == null) {
        const eligible = next.nominations.filter((n) => n.votes >= n.threshold);
        const top = eligible.reduce((m, n) => Math.max(m, n.votes), -1);
        const leaders = eligible.filter((n) => n.votes === top);
        if (leaders.length === 1) {
            executedId = leaders[0].nomineeId;
            executePlayerInPlace(next, executedId, 'execution', events);
        }
    }

    if (next.phase !== 'Ended' && executedId == null) {
        const alive = alivePlayers(next);
        const mayor = alive.find((p) => p.role.name === 'Mayor');
        if (mayor && alive.length === 3 && !isPoisoned(next, mayor.id)) {
            events.push(
                win.endGame(next, {
                    winner: 'good',
                    reason: 'Three players remain, the Mayor lives, and no one was executed.',
                })
            );
        }
    }

    next.dayEnded = true;
    if (next.phase !== 'Ended') checkWin(next, events);
    if (next.phase !== 'Ended') {
        events.push({ type: 'dayEnded', day: next.day, executedId: executedId == null ? null : executedId });
    }
    return { state: next, events };
}

/** Begin the game: Lobby -> night 1. */
function startGame(state) {
    if (state.phase !== 'Lobby') {
        return reject(state, null, 'The game has already started.');
    }
    return beginNight(state);
}

module.exports = {
    // factory
    createPlayer,
    createGameState,
    // phase helpers
    startGame,
    beginNight,
    beginDay,
    // night
    collectNightChoice,
    resolveNight,
    awaitingPlayer,
    // day
    dayAction,
    resolveNomination,
    resolveVote,
    resolveSlayerShot,
    executePlayer,
    endDay,
    voteThreshold,
    // poison helpers
    applyPoison,
    isPoisoned,
    // utilities
    lookupRole,
};
