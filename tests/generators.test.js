/**
 * Smoke tests for the shared state generators.
 *
 * Samples genState 200 times and asserts the structural invariants the
 * property tests (tasks 6.x) will rely on. Does NOT test engine behavior.
 *
 * Validating: Requirements 2.1–2.5, 3.1–3.5 (generator well-formedness).
 */

'use strict';

const fc = require('fast-check');
const { Roles } = require('../roles');
const {
    genState,
    genRole,
    ROLE_NAMES,
    TOWNSFOLK_NAMES,
    OUTSIDER_NAMES,
    MINION_NAMES,
} = require('./generators');

describe('generators smoke', () => {
    it('produces well-formed 5–10 player states (200 runs)', () => {
        fc.assert(
            fc.property(genState, (state) => {
                const players = state.players;

                // Size: 5–10 players.
                assert.ok(
                    players.length >= 5 && players.length <= 10,
                    `player count ${players.length} outside 5–10`
                );

                // Seats: unique, 1..n (players sorted by seat).
                const seats = players.map((p) => p.seat);
                assert.equal(seats.length, new Set(seats).size, 'seats not unique');
                assert.deepEqual(
                    seats.slice().sort((a, b) => a - b),
                    Array.from({ length: players.length }, (_, i) => i + 1),
                    'seats are not exactly 1..n'
                );

                // Every role name exists in roles.js.
                for (const p of players) {
                    assert.ok(
                        ROLE_NAMES.includes(p.role.name),
                        `unknown role ${p.role.name}`
                    );
                }

                // Roles are unique (Trouble Brewing: no duplicate characters).
                const roleNames = players.map((p) => p.role.name);
                assert.equal(
                    roleNames.length,
                    new Set(roleNames).size,
                    `duplicate roles: ${roleNames}`
                );

                // Team matches roles.js.
                const byName = new Map();
                for (const teamDef of Object.values(Roles)) {
                    for (const r of Object.values(teamDef.roles)) {
                        byName.set(r.name, teamDef.name);
                    }
                }
                for (const p of players) {
                    const category = byName.get(p.role.name);
                    const expectedTeam =
                        category === 'Townsfolk' || category === 'Outsider' ? 'good' : 'evil';
                    assert.equal(p.role.team, expectedTeam, `team mismatch for ${p.role.name}`);
                }

                // At least one evil player, and the Demon is exactly the Imp.
                const evils = players.filter((p) => p.role.team === 'evil');
                assert.ok(evils.length >= 1, 'no evil player in composition');
                const demons = players.filter(
                    (p) => p.role.name === 'Imp' || byName.get(p.role.name) === 'Demon'
                );
                assert.equal(demons.length, 1, `expected exactly 1 Demon, got ${demons.length}`);
                assert.equal(demons[0].role.name, 'Imp', 'demon must be the Imp');

                // Red herring: exactly one, and a good player (Req 5.3).
                const goodPlayers = players.filter((p) => p.role.team === 'good');
                const rh = players.find((p) => p.id === state.redHerringId);
                assert.ok(rh, 'no red herring player found');
                assert.equal(rh.role.team, 'good', 'red herring must be good');
                assert.ok(goodPlayers.length > 0, 'no good players for red herring');

                // At least 2 alive players (game plausibility).
                const aliveCount = players.filter((p) => p.alive).length;
                assert.ok(aliveCount >= 2, `only ${aliveCount} alive players`);

                // Poison markers: null or 'dayN'.
                for (const p of players) {
                    assert.ok(
                        p.poisonedUntil === null || /^day\d+$/.test(p.poisonedUntil),
                        `bad poisonedUntil ${p.poisonedUntil}`
                    );
                }

                // Past executions reference real players with real roles, day < current day.
                for (const e of state.pastExecutions) {
                    const target = players.find((p) => p.id === e.playerId);
                    assert.ok(target, `execution of unknown player ${e.playerId}`);
                    assert.equal(e.roleName, target.role.name, 'execution roleName mismatch');
                    assert.ok(e.day < state.day, 'execution day not in the past');
                }

                // Butler master (when a Butler is in play) is another player.
                const butler = players.find((p) => p.role.name === 'Butler');
                if (butler) {
                    const master = players.find((p) => p.id === butler.butlerMasterId);
                    assert.ok(master, 'butler master not found');
                    assert.notEqual(master.id, butler.id, 'butler is own master');
                }

                // Day/phase well-formed.
                assert.ok(state.day >= 1, 'day must be >= 1');
                assert.ok(
                    ['Lobby', 'Night', 'Day', 'Ended'].includes(state.phase),
                    `bad phase ${state.phase}`
                );

                // All ids unique and match player entries.
                const ids = players.map((p) => p.id);
                assert.equal(ids.length, new Set(ids).size, 'player ids not unique');

                // Extra fields the engine will rely on.
                assert.ok(
                    Array.isArray(state.nightActions.ftTargets) &&
                        state.nightActions.ftTargets.length === 2,
                    'ftTargets must have 2 entries'
                );
                assert.ok(
                    state.nightActions.ftTargets.every((id) => players.some((p) => p.id === id)),
                    'ftTargets must reference real players'
                );
                assert.notEqual(
                    state.nightActions.ftTargets[0],
                    state.nightActions.ftTargets[1],
                    'ftTargets must be two distinct players'
                );
                assert.ok(
                    state.nominatedToday.every((id) => players.some((p) => p.id === id)),
                    'nominatedToday must reference real players'
                );
                assert.ok(
                    state.executedToday === null ||
                        players.some((p) => p.id === state.executedToday),
                    'executedToday must reference a real player'
                );
                assert.ok(
                    state.nightActions.butlerMaster === null ||
                        players.some((p) => p.id === state.nightActions.butlerMaster),
                    'nightActions.butlerMaster must reference a real player'
                );
            }),
            { numRuns: 200 }
        );
    });

    it('genRole only produces role names defined in roles.js', () => {
        fc.assert(
            fc.property(genRole, (name) => {
                assert.ok(ROLE_NAMES.includes(name), `unknown role ${name}`);
            }),
            { numRuns: 100 }
        );
    });

    it('character category lists are non-empty and disjoint', () => {
        assert.ok(TOWNSFOLK_NAMES.length > 0);
        assert.ok(OUTSIDER_NAMES.length > 0);
        assert.ok(MINION_NAMES.length > 0);
        const all = TOWNSFOLK_NAMES.concat(OUTSIDER_NAMES, MINION_NAMES, ['Imp']);
        assert.equal(all.length, new Set(all).size, 'role name appears in two categories');
        assert.equal(all.length, ROLE_NAMES.length, 'categories do not cover all roles');
    });

    it('poison appears sometimes across samples', () => {
        // Sanity: across 200 states, at least one has a poisoned player.
        let anyPoisoned = false;
        fc.assert(
            fc.property(genState, (state) => {
                if (state.players.some((p) => p.poisonedUntil !== null)) anyPoisoned = true;
            }),
            { numRuns: 200 }
        );
        assert.ok(anyPoisoned, 'no poisoned player generated in 200 samples');
    });
});
