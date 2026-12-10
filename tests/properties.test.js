'use strict';

/**
 * Correctness properties P1-P27 (design.md, "Correctness Properties").
 * Each property runs 200 fast-check iterations.
 *
 * P5 and P10 (poisoned info is false) live in info-poison.test.js; every
 * other property is here. Reference implementations are written
 * independently of registration.js / info.js so the tests check the
 * engine against the rules, not against itself.
 */

const fc = require('fast-check');
const info = require('../info.js');
const engine = require('../engine.js');
const registration = require('../registration.js');
const { genState, roleByName, MINION_NAMES } = require('./generators.js');

const RUNS = { numRuns: 200 };

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

const clone = (x) => JSON.parse(JSON.stringify(x));
const byId = (state, id) => state.players.find((p) => p.id === id);
const category = (name) => roleByName(name).category;
const isMinionName = (name) => MINION_NAMES.includes(name);

function setRole(player, roleName) {
    const r = roleByName(roleName);
    player.role = { name: r.name, team: r.team };
}

/**
 * Give one alive good player (never the red herring if avoidable) the
 * asker role, unpoisoned. Returns {state, askerId}.
 */
function withAsker(base, roleName) {
    const state = clone(base);
    const good = state.players.filter((p) => p.role.team === 'good' && p.alive);
    const pool = good.length > 0 ? good : state.players.filter((p) => p.role.team === 'good');
    const asker = pool.find((p) => p.id !== state.redHerringId) || pool[0];
    // Keep the role unique in play.
    for (const p of state.players) {
        if (p !== asker && p.role.name === roleName) setRole(p, 'Saint');
    }
    setRole(asker, roleName);
    asker.poisonedUntil = null;
    if (asker.id === state.redHerringId) {
        const other = state.players.find((p) => p.role.team === 'good' && p.id !== asker.id);
        if (other) state.redHerringId = other.id;
    }
    return { state, askerId: asker.id };
}

/** Independent poison-active check matching the Req 4.1 lifecycle. */
function refPoisoned(state, p) {
    if (p.poisonedUntil == null) return false;
    const until = Number(String(p.poisonedUntil).replace('day', ''));
    const now = state.phase === 'Day' ? state.day : state.night;
    if (!Number.isFinite(now)) return true;
    return now <= until;
}

/** Independent evil registration to an evil-checking info ability. */
function refRegistersEvil(state, p) {
    if (refPoisoned(state, p)) return p.role.team === 'good';
    if (p.role.name === 'Recluse') return true;
    if (p.role.name === 'Spy') return false;
    return p.role.team === 'evil';
}

/** Independent Demon registration to the Fortune Teller. */
function refFtDemon(state, p) {
    if (p.id === state.redHerringId) return true;
    if (refPoisoned(state, p)) return p.role.name === 'Recluse';
    return p.role.name === 'Imp' || p.role.name === 'Recluse';
}

/** Convert a generated state to a fresh engine state (all alive, no poison). */
function engineFrom(base) {
    const sorted = base.players.slice().sort((a, b) => a.seat - b.seat);
    const s = engine.createGameState({
        players: sorted.map((p) => ({ id: p.id, name: p.name, roleName: p.role.name })),
        redHerringId: base.redHerringId,
    });
    return s;
}

/** Copy the generated alive set onto an engine state. */
function copyAlive(state, base) {
    for (const p of state.players) {
        const src = byId(base, p.id);
        p.alive = src.alive;
        p.ghostVoteUsed = src.ghostVoteUsed;
    }
    return state;
}

/** Put an engine state at the start of night N (N >= 2). */
function atNight(state, n = 2) {
    Object.assign(state, {
        phase: 'Night',
        night: n,
        day: n - 1,
        nightStep: 0,
        woken: [],
    });
    state.nightActions = {
        monkProtect: null,
        impTarget: null,
        poisonerTarget: null,
        ftTargets: null,
        butlerMaster: null,
        ravenkeeperTarget: null,
    };
    for (const p of state.players) p.diedTonight = false;
    return state;
}

/** Put an engine state at the start of day N. */
function atDay(state, n = 1) {
    Object.assign(state, {
        phase: 'Day',
        night: n,
        day: n,
        nominatedToday: [],
        currentNomination: null,
        nominations: [],
        dayEnded: false,
        executedToday: null,
    });
    return state;
}

function seededRng(seed) {
    let a = seed >>> 0;
    return () => {
        a = (a + 0x6d2b79f5) | 0;
        let t = Math.imul(a ^ (a >>> 15), 1 | a);
        t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
}

const imp = (state) => state.players.find((p) => p.role.name === 'Imp');

// ---------------------------------------------------------------------------
// P1-P4: first-night info (Reqs 2.1-2.4)
// ---------------------------------------------------------------------------

describe('properties: first-night info', () => {
    it('P1: Washerwoman names a real in-play Townsfolk; the other is not that character', () => {
        fc.assert(
            fc.property(genState, (base) => {
                const { state, askerId } = withAsker(base, 'Washerwoman');
                const out = info.washerwomanInfo(state, askerId);
                if (out.unavailable) {
                    assert.ok(
                        !state.players.some((p) => p.id !== askerId && category(p.role.name) === 'Townsfolk')
                    );
                    return;
                }
                const named = out.pair.find((e) => e.label === out.character);
                assert.ok(named, 'a revealed player carries the stated character');
                assert.equal(byId(state, named.playerId).role.name, out.character);
                assert.equal(category(out.character), 'Townsfolk');
                for (const e of out.pair) {
                    if (e !== named) assert.notEqual(byId(state, e.playerId).role.name, out.character);
                }
            }),
            RUNS
        );
    });

    for (const [P, roleName, cat, fn] of [
        ['P2', 'Librarian', 'Outsider', info.librarianInfo],
        ['P3', 'Investigator', 'Minion', info.investigatorInfo],
    ]) {
        it(`${P}: ${roleName} is truthful with zero branch iff no ${cat} is in play`, () => {
            fc.assert(
                fc.property(genState, (base) => {
                    const { state, askerId } = withAsker(base, roleName);
                    const out = fn(state, askerId);
                    const inPlay = state.players.some(
                        (p) => p.id !== askerId && category(p.role.name) === cat
                    );
                    assert.equal(Boolean(out.zero), !inPlay, 'zero branch iff none in play');
                    if (out.zero) return;
                    const named = out.pair.find((e) => e.label === out.character);
                    assert.equal(byId(state, named.playerId).role.name, out.character);
                    assert.equal(category(out.character), cat);
                    for (const e of out.pair) {
                        if (e === named) continue;
                        assert.notEqual(byId(state, e.playerId).role.name, e.label, 'bluff label is wrong');
                    }
                }),
                RUNS
            );
        });
    }

    it('P4: Chef count equals an independent circular adjacent-evil-pair count', () => {
        fc.assert(
            fc.property(genState, (base) => {
                const { state, askerId } = withAsker(base, 'Chef');
                const seated = state.players.slice().sort((a, b) => a.seat - b.seat);
                let ref = 0;
                for (let i = 0; i < seated.length; i++) {
                    const a = seated[i];
                    const b = seated[(i + 1) % seated.length];
                    if (refRegistersEvil(state, a) && refRegistersEvil(state, b)) ref++;
                }
                assert.equal(info.chefInfo(state, askerId).evilPairs, ref);
            }),
            RUNS
        );
    });
});

// ---------------------------------------------------------------------------
// P6-P9: ongoing info (Reqs 3.1-3.4)
// ---------------------------------------------------------------------------

describe('properties: ongoing info', () => {
    it('P6: Empath count equals the reference over nearest living neighbors', () => {
        fc.assert(
            fc.property(genState, (base) => {
                const { state, askerId } = withAsker(base, 'Empath');
                const seated = state.players.slice().sort((a, b) => a.seat - b.seat);
                const idx = seated.findIndex((p) => p.id === askerId);
                const n = seated.length;
                const nearest = (dir) => {
                    for (let k = 1; k < n; k++) {
                        const c = seated[(((idx + dir * k) % n) + n) % n];
                        if (c.alive) return c;
                    }
                    return null;
                };
                const ref = [nearest(-1), nearest(1)].filter((c) => c && refRegistersEvil(state, c)).length;
                assert.equal(info.empathInfo(state, askerId).count, ref);
            }),
            RUNS
        );
    });

    it('P7: Fortune Teller says YES iff a target registers as the Demon', () => {
        fc.assert(
            fc.property(genState, fc.nat(), fc.nat(), (base, i, j) => {
                const { state, askerId } = withAsker(base, 'Fortune Teller');
                const ps = state.players;
                const a = ps[i % ps.length];
                const b = ps[(i + 1 + (j % (ps.length - 1))) % ps.length];
                const out = info.fortuneTellerInfo(state, askerId, a.id, b.id);
                const ref = refFtDemon(state, a) || refFtDemon(state, b);
                assert.equal(out.answer, ref ? 'YES' : 'NO');
            }),
            RUNS
        );
    });

    it('P8: Undertaker reports the last execution or "no execution"', () => {
        fc.assert(
            fc.property(genState, (base) => {
                const { state, askerId } = withAsker(base, 'Undertaker');
                const out = info.undertakerInfo(state, askerId);
                const last = state.pastExecutions[state.pastExecutions.length - 1];
                if (!last) {
                    assert.equal(out.executed, null);
                } else {
                    assert.equal(out.executed.roleName, last.roleName);
                    assert.equal(out.executed.playerId, last.playerId);
                }
            }),
            RUNS
        );
    });

    it('P9: Spy sees every true character, status and effect', () => {
        fc.assert(
            fc.property(genState, (base) => {
                const state = clone(base);
                const spy = state.players.find((p) => p.role.team === 'evil' && p.role.name !== 'Imp')
                    || state.players.find((p) => p.role.name !== 'Imp');
                setRole(spy, 'Spy');
                spy.poisonedUntil = null;
                const g = info.spyGrimoire(state, spy.id).grimoire;
                assert.equal(g.players.length, state.players.length);
                assert.equal(g.redHerringId, state.redHerringId);
                for (const p of state.players) {
                    const row = g.players.find((r) => r.id === p.id);
                    assert.equal(row.role.name, p.role.name);
                    assert.equal(row.alive, p.alive);
                    assert.equal(row.poisonedUntil, p.poisonedUntil);
                    assert.equal(row.ghostVoteUsed, p.ghostVoteUsed);
                }
            }),
            RUNS
        );
    });
});

// ---------------------------------------------------------------------------
// P11-P16: poison and registration (Reqs 4.1, 4.2, 4.4, 5.1-5.3)
// ---------------------------------------------------------------------------

const INFO_ASKERS = [
    'Washerwoman', 'Librarian', 'Investigator', 'Chef', 'Empath',
    'Fortune Teller', 'Undertaker', 'Spy', 'Ravenkeeper',
];

describe('properties: poison and registration', () => {
    it('P11: poison from night N is active through day N and cleared at night N+1', () => {
        fc.assert(
            fc.property(genState, fc.integer({ min: 1, max: 6 }), fc.nat(), (base, n, k) => {
                let s = engineFrom(base);
                s = atNight(s, Math.max(n, 2));
                s.night = n;
                s.day = n - 1;
                const target = s.players[k % s.players.length];
                engine.applyPoison(s, target.id);
                assert.ok(engine.isPoisoned(s, target.id), 'active on night N');
                s = engine.beginDay(s).state;
                assert.ok(engine.isPoisoned(s, target.id), 'active on day N');
                s = engine.beginNight(s).state;
                assert.ok(!engine.isPoisoned(s, target.id), 'cleared at night N+1');
            }),
            RUNS
        );
    });

    it('P12: poison disables Soldier, Mayor and Virgin passives', () => {
        const roster = ['Imp', 'Poisoner', 'Soldier', 'Mayor', 'Virgin', 'Washerwoman', 'Chef', 'Empath'];
        fc.assert(
            fc.property(
                fc.shuffledSubarray(roster, { minLength: roster.length, maxLength: roster.length }),
                fc.constantFrom('Soldier', 'Mayor', 'Virgin'),
                fc.boolean(),
                fc.integer({ min: 0, max: 1e9 }),
                (order, passive, poisoned, seed) => {
                    let s = engine.createGameState({
                        players: order.map((r, i) => ({ id: `p${i}`, name: `P${i}`, roleName: r })),
                        redHerringId: `p${order.indexOf('Chef')}`,
                    });
                    s = atNight(s, 2);
                    const id = (r) => s.players.find((p) => p.role.name === r).id;
                    const other = id('Empath');
                    s = engine.collectNightChoice(s, id('Poisoner'), { targetId: poisoned ? id(passive) : other }).state;
                    if (passive !== 'Virgin') {
                        s = engine.collectNightChoice(s, id('Imp'), { targetId: id(passive) }).state;
                    }
                    const rng = seededRng(seed);
                    s = engine.resolveNight(s, { force: true, rng }).state;
                    if (passive === 'Soldier') {
                        assert.equal(byId(s, id('Soldier')).alive, !poisoned);
                    } else if (passive === 'Mayor') {
                        const mayorAlive = byId(s, id('Mayor')).alive;
                        assert.equal(mayorAlive, !poisoned);
                        const deaths = s.players.filter((p) => !p.alive).length;
                        assert.equal(deaths, 1, 'exactly one death either way');
                    } else {
                        const nominator = id('Washerwoman');
                        s = engine.dayAction(s, nominator, { type: 'nominate', nomineeId: id('Virgin') }).state;
                        assert.equal(byId(s, nominator).alive, poisoned, 'Virgin fires iff unpoisoned');
                    }
                }
            ),
            RUNS
        );
    });

    it('P13: a poisoned player registers as the opposite team to every info ability', () => {
        fc.assert(
            fc.property(genState, fc.constantFrom(...INFO_ASKERS), (state, asker) => {
                for (const p of state.players) {
                    if (!refPoisoned(state, p)) continue;
                    const opposite = p.role.team === 'good' ? 'evil' : 'good';
                    assert.ok(registration.registersAs(p, opposite, asker, state), `${p.role.name} to ${asker}`);
                }
            }),
            RUNS
        );
    });

    it('P14: an unpoisoned Recluse registers evil / Minion / Demon to evil-checkers', () => {
        fc.assert(
            fc.property(genState, fc.nat(), (base, k) => {
                const state = clone(base);
                const good = state.players.filter((p) => p.role.team === 'good');
                const rec = good[k % good.length];
                setRole(rec, 'Recluse');
                rec.poisonedUntil = null;
                for (const asker of ['Chef', 'Empath', 'Investigator']) {
                    assert.ok(registration.registersAs(rec, 'evil', asker, state), asker);
                }
                assert.ok(registration.registersAs(rec, 'Minion', 'Investigator', state));
                assert.ok(registration.registersAs(rec, 'Demon', 'Fortune Teller', state));
                assert.ok(registration.registersAs(rec, 'Demon', 'Slayer', state));
            }),
            RUNS
        );
    });

    it('P15: an unpoisoned Spy registers good to every info ability', () => {
        fc.assert(
            fc.property(genState, fc.constantFrom(...INFO_ASKERS), (base, asker) => {
                const state = clone(base);
                const spy = state.players.find((p) => p.role.name !== 'Imp' && p.id !== state.redHerringId);
                setRole(spy, 'Spy');
                spy.poisonedUntil = null;
                assert.ok(registration.registersAs(spy, 'good', asker, state));
                assert.ok(!registration.registersAs(spy, 'evil', asker, state));
            }),
            RUNS
        );
    });

    it('P16: exactly one good non-Recluse player registers as the Demon to the FT: the red herring', () => {
        fc.assert(
            fc.property(genState, (state) => {
                const seen = state.players.filter(
                    (p) =>
                        p.role.team === 'good' &&
                        p.role.name !== 'Recluse' &&
                        registration.registersAs(p, 'Demon', 'Fortune Teller', state)
                );
                const rh = byId(state, state.redHerringId);
                if (rh.role.name !== 'Recluse') {
                    assert.equal(seen.length, 1);
                    assert.equal(seen[0].id, state.redHerringId);
                }
                if (rh.role.name !== 'Recluse') {
                    for (const asker of ['Slayer', 'Empath', 'Chef', 'Investigator', 'Washerwoman']) {
                        assert.ok(!registration.registersAs(rh, 'Demon', asker, state), asker);
                    }
                }
            }),
            RUNS
        );
    });
});

// ---------------------------------------------------------------------------
// P17-P21: night engine and death triggers (Reqs 6.3, 7.2-7.5)
// ---------------------------------------------------------------------------

describe('properties: night engine and death triggers', () => {
    it('P17: no wake event for a dead or spent character', () => {
        fc.assert(
            fc.property(genState, fc.nat(), fc.integer({ min: 0, max: 1e9 }), (base, k, seed) => {
                let s = atNight(copyAlive(engineFrom(base), base), 2);
                const deadBefore = new Set(s.players.filter((p) => !p.alive).map((p) => p.id));
                const living = s.players.filter((p) => p.alive);
                const theImp = imp(s);
                s = engine.collectNightChoice(s, theImp.id, { targetId: living[k % living.length].id }).state;
                const { state: after, events } = engine.resolveNight(s, { force: true, rng: seededRng(seed) });
                for (const ev of events.filter((e) => e.type === 'wake')) {
                    assert.ok(!deadBefore.has(ev.playerId), `dead ${ev.character} woke`);
                    const p = byId(after, ev.playerId);
                    // Only a Ravenkeeper killed tonight may wake while dead.
                    if (!p.alive) {
                        assert.ok(p.diedTonight, 'woken dead player died tonight');
                        assert.ok(
                            ev.character === 'Ravenkeeper' ||
                                events.indexOf(ev) < events.findIndex((e) => e.type === 'playerDied' && e.playerId === p.id),
                            'only the Ravenkeeper wakes after dying'
                        );
                    }
                    assert.notEqual(ev.character, 'Slayer');
                }
            }),
            RUNS
        );
    });

    it('P18: a starpass turns exactly one living Minion into the Imp and kills the old Imp', () => {
        fc.assert(
            fc.property(genState, fc.integer({ min: 0, max: 1e9 }), (base, seed) => {
                let s = atNight(copyAlive(engineFrom(base), base), 2);
                const minionsBefore = s.players.filter((p) => p.alive && isMinionName(p.role.name)).map((p) => p.id);
                fc.pre(minionsBefore.length > 0);
                const old = imp(s);
                s = engine.collectNightChoice(s, old.id, { targetId: old.id }).state;
                s = engine.resolveNight(s, { force: true, rng: seededRng(seed) }).state;
                assert.ok(!byId(s, old.id).alive, 'old Imp is dead');
                const imps = s.players.filter((p) => p.alive && p.role.name === 'Imp');
                assert.equal(imps.length, 1);
                assert.ok(minionsBefore.includes(imps[0].id), 'the new Imp was a living Minion');
            }),
            RUNS
        );
    });

    it('P19: the Scarlet Woman becomes the Imp iff alive, unpoisoned, and 5+ alive at Demon death', () => {
        fc.assert(
            fc.property(genState, fc.boolean(), fc.boolean(), (base, swAlive, swPoisoned) => {
                let s = atDay(copyAlive(engineFrom(base), base), 1);
                for (const p of s.players) if (p.role.name === 'Scarlet Woman') setRole(p, 'Baron');
                const sw = s.players.find((p) => p.role.name !== 'Imp' && p.id !== s.redHerringId);
                setRole(sw, 'Scarlet Woman');
                sw.alive = swAlive;
                sw.poisonedUntil = swPoisoned ? 'day1' : null;
                const aliveBefore = s.players.filter((p) => p.alive).length;
                const r = engine.executePlayer(s, imp(s).id);
                const converted = byId(r.state, sw.id).role.name === 'Imp';
                assert.equal(converted, swAlive && !swPoisoned && aliveBefore >= 5);
                if (!converted) {
                    assert.equal(r.state.phase, 'Ended');
                    assert.equal(r.state.winCondition.winner, 'good');
                }
            }),
            RUNS
        );
    });

    it('P20: a night kill on an unpoisoned Mayor kills exactly one other living player', () => {
        fc.assert(
            fc.property(genState, fc.integer({ min: 0, max: 1e9 }), (base, seed) => {
                let s = atNight(copyAlive(engineFrom(base), base), 2);
                const mayor = s.players.find((p) => p.alive && p.role.team === 'good');
                fc.pre(Boolean(mayor));
                setRole(mayor, 'Mayor');
                const candidates = s.players.filter(
                    (p) => p.alive && p.id !== mayor.id && p.role.name !== 'Imp' && p.role.name !== 'Soldier'
                );
                fc.pre(candidates.length >= 1 && s.players.filter((p) => p.alive && p.id !== mayor.id).length >= 2);
                const aliveBefore = new Set(s.players.filter((p) => p.alive).map((p) => p.id));
                s = engine.collectNightChoice(s, imp(s).id, { targetId: mayor.id }).state;
                s = engine.resolveNight(s, { force: true, rng: seededRng(seed) }).state;
                assert.ok(byId(s, mayor.id).alive, 'the Mayor survives');
                const died = [...aliveBefore].filter((id) => !byId(s, id).alive);
                assert.equal(died.length, 1);
            }),
            RUNS
        );
    });

    it('P21: a Slayer shot kills iff unpoisoned, unused, and the target registers as the Demon', () => {
        fc.assert(
            fc.property(genState, fc.nat(), fc.boolean(), fc.boolean(), (base, k, poisoned, used) => {
                let s = atDay(copyAlive(engineFrom(base), base), 1);
                const slayer = s.players.find((p) => p.alive && p.role.team === 'good');
                fc.pre(Boolean(slayer));
                setRole(slayer, 'Slayer');
                slayer.poisonedUntil = poisoned ? 'day1' : null;
                slayer.slayerUsed = used;
                const target = s.players[k % s.players.length];
                const wasAlive = target.alive;
                const r = engine.dayAction(s, slayer.id, { type: 'slay', targetId: target.id });
                const expected =
                    !poisoned && !used && wasAlive && (target.role.name === 'Imp' || target.role.name === 'Recluse');
                assert.equal(wasAlive && !byId(r.state, target.id).alive, expected);
                assert.ok(byId(r.state, slayer.id).slayerUsed, 'the shot is spent');
            }),
            RUNS
        );
    });
});

// ---------------------------------------------------------------------------
// P22-P27: day phase and win conditions (Reqs 8.1-8.3, 8.5, 9.1, 9.2)
// ---------------------------------------------------------------------------

/** Remove passives that would end the day or game early (Virgin, Saint). */
function neutralize(state) {
    for (const p of state.players) {
        if (p.role.name === 'Virgin' || p.role.name === 'Saint' || p.role.name === 'Mayor') setRole(p, 'Chef');
    }
    return state;
}

describe('properties: day phase and win conditions', () => {
    it('P22: no player nominates twice and no player is nominated twice per day', () => {
        fc.assert(
            fc.property(genState, fc.array(fc.tuple(fc.nat(), fc.nat()), { maxLength: 25 }), (base, attempts) => {
                let s = atDay(copyAlive(engineFrom(base), base), 1);
                for (const [a, b] of attempts) {
                    const nominator = s.players[a % s.players.length];
                    const nominee = s.players[b % s.players.length];
                    s = engine.dayAction(s, nominator.id, { type: 'nominate', nomineeId: nominee.id }).state;
                }
                const nominators = s.nominatedToday.map((n) => n.nominatorId);
                const nominees = s.nominatedToday.map((n) => n.nomineeId);
                assert.equal(new Set(nominators).size, nominators.length);
                assert.equal(new Set(nominees).size, nominees.length);
                for (const id of nominators) assert.ok(byId(base, id).alive, 'only the living nominate');
            }),
            RUNS
        );
    });

    it('P23: each dead player\'s vote is counted at most once per game', () => {
        fc.assert(
            fc.property(genState, fc.array(fc.nat(), { maxLength: 40 }), (base, voters) => {
                let s = neutralize(atDay(copyAlive(engineFrom(base), base), 1));
                for (const p of s.players) p.ghostVoteUsed = false;
                const living = s.players.filter((p) => p.alive);
                let v = 0;
                for (const nominator of living) {
                    const nominee = living[(living.indexOf(nominator) + 1) % living.length];
                    s = engine.dayAction(s, nominator.id, { type: 'nominate', nomineeId: nominee.id }).state;
                    for (let i = 0; i < 4 && v < voters.length; i++, v++) {
                        const voter = s.players[voters[v] % s.players.length];
                        s = engine.dayAction(s, voter.id, { type: 'vote', nomineeId: nominee.id }).state;
                    }
                }
                s = engine.endDay(s).state;
                const counts = new Map();
                for (const n of s.nominations) {
                    for (const id of n.voters) counts.set(id, (counts.get(id) || 0) + 1);
                }
                for (const p of base.players) {
                    if (!p.alive) assert.ok((counts.get(p.id) || 0) <= 1, `ghost ${p.id} counted twice`);
                }
            }),
            RUNS
        );
    });

    it('P24: the Butler\'s vote is rejected iff their living master has not voted yet', () => {
        fc.assert(
            fc.property(
                genState,
                fc.boolean(),
                fc.boolean(),
                fc.boolean(),
                (base, masterFirst, masterAlive, butlerPoisoned) => {
                    let s = neutralize(atDay(engineFrom(base), 1));
                    const goods = s.players.filter((p) => p.role.team === 'good');
                    fc.pre(goods.length >= 2);
                    const butler = goods[0];
                    setRole(butler, 'Butler');
                    butler.poisonedUntil = butlerPoisoned ? 'day1' : null;
                    const master = s.players.find((p) => p.id !== butler.id);
                    butler.butlerMasterId = master.id;
                    master.alive = masterAlive;
                    const nominator = s.players.find((p) => p.alive && p.id !== master.id);
                    const nominee = s.players.find((p) => p.id !== nominator.id);
                    s = engine.dayAction(s, nominator.id, { type: 'nominate', nomineeId: nominee.id }).state;
                    if (masterFirst) {
                        s = engine.dayAction(s, master.id, { type: 'vote', nomineeId: nominee.id }).state;
                    }
                    const masterVoted = s.currentNomination.voters.includes(master.id);
                    const r = engine.dayAction(s, butler.id, { type: 'vote', nomineeId: nominee.id });
                    const rejected = r.events.some((e) => e.type === 'actionRejected');
                    assert.equal(rejected, !butlerPoisoned && masterAlive && !masterVoted);
                }
            ),
            RUNS
        );
    });

    it('P25: the nominee is executed iff votes >= ceil(alive / 2)', () => {
        fc.assert(
            fc.property(genState, fc.array(fc.nat(), { maxLength: 15 }), fc.nat(), (base, votes, k) => {
                let s = neutralize(atDay(copyAlive(engineFrom(base), base), 1));
                const living = s.players.filter((p) => p.alive);
                const nominator = living[k % living.length];
                const nominee = living[(k + 1) % living.length];
                s = engine.dayAction(s, nominator.id, { type: 'nominate', nomineeId: nominee.id }).state;
                for (const v of votes) {
                    s = engine.dayAction(s, s.players[v % s.players.length].id, { type: 'vote', nomineeId: nominee.id }).state;
                }
                const count = s.currentNomination.voters.length;
                const threshold = Math.ceil(living.length / 2);
                const after = engine.endDay(s).state;
                assert.equal(!byId(after, nominee.id).alive, count >= threshold);
            }),
            RUNS
        );
    });

    it('P26: a Demon death with no eligible Scarlet Woman ends the game for good', () => {
        fc.assert(
            fc.property(genState, (base) => {
                let s = atDay(copyAlive(engineFrom(base), base), 1);
                for (const p of s.players) if (p.role.name === 'Scarlet Woman') setRole(p, 'Baron');
                const r = engine.executePlayer(s, imp(s).id);
                assert.equal(r.state.phase, 'Ended');
                assert.equal(r.state.winCondition.winner, 'good');
                const ended = r.events.find((e) => e.type === 'gameEnded');
                assert.equal(ended.reveal.length, s.players.length, 'full reveal');
            }),
            RUNS
        );
    });

    it('P27: two players alive with at least one evil ends the game for evil', () => {
        fc.assert(
            fc.property(genState, fc.nat(), (base, k) => {
                let s = neutralize(atDay(engineFrom(base), 1));
                const theImp = imp(s);
                const others = s.players.filter((p) => p.id !== theImp.id);
                // Leave the Imp and two others alive, then execute one of them.
                others.forEach((p, i) => (p.alive = i < 2));
                const victim = others[k % 2];
                const r = engine.executePlayer(s, victim.id);
                assert.equal(r.state.phase, 'Ended');
                assert.equal(r.state.winCondition.winner, 'evil');
            }),
            RUNS
        );
    });
});
