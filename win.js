'use strict';

/**
 * win.js - Trouble Brewing win conditions (design.md, "Win Conditions").
 *
 * Pure functions over a plain GameState. Checked by the engine after every
 * death and at the end of each day:
 *
 *   - Req 9.1: no living Demon -> good wins. The Scarlet Woman conversion is
 *     applied as part of the death event BEFORE this check runs, so a
 *     converted Scarlet Woman counts as the living Demon.
 *   - Req 9.2: only two players alive and at least one of them evil -> evil
 *     wins.
 *
 * Event-specific endings are decided by the engine and passed through
 * `gameEndedEvent` here:
 *   - Req 8.6: Saint executed -> evil wins.
 *   - Req 9.3: Mayor alive, 3 alive, no execution today -> good wins.
 *
 * Req 9.4: the gameEnded event reveals every player's character.
 */

const registration = require('./registration.js');

function isDemonCharacter(player) {
    return Boolean(player && player.role && player.role.name === 'Imp');
}

/**
 * @param {GameState} state
 * @returns {{winner: 'good'|'evil', reason: string} | null}
 */
function checkWinCondition(state) {
    const alive = state.players.filter((p) => p.alive);

    // Req 9.1: the last Demon is dead.
    if (!alive.some(isDemonCharacter)) {
        return { winner: 'good', reason: 'The Demon is dead.' };
    }

    // Req 9.2: two players left, at least one evil.
    if (alive.length <= 2 && alive.some((p) => registration.isEvil(p))) {
        return { winner: 'evil', reason: 'Only two players remain alive.' };
    }

    return null;
}

/** Every player's true character, seat-ordered (Req 9.4). */
function revealOf(state) {
    return state.players
        .slice()
        .sort((a, b) => (a.seat || 0) - (b.seat || 0))
        .map((p) => ({
            playerId: p.id,
            name: p.name,
            seat: p.seat,
            alive: Boolean(p.alive),
            roleName: p.role.name,
            team: p.role.team,
        }));
}

/**
 * Finish the game in place: set phase 'Ended' and the win condition, and
 * return the public gameEnded event carrying the full reveal.
 *
 * @param {GameState} state (mutated)
 * @param {{winner, reason}} result
 */
function endGame(state, result) {
    state.phase = 'Ended';
    state.winCondition = { winner: result.winner, reason: result.reason };
    return {
        type: 'gameEnded',
        winner: result.winner,
        reason: result.reason,
        reveal: revealOf(state),
    };
}

module.exports = {
    checkWinCondition,
    endGame,
    revealOf,
    isDemonCharacter,
};
