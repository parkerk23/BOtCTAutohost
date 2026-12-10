# Design Document

## Overview

The current `game.js` mixes rules, socket emission, and phase control in one class, with duplicated methods overriding each other. The redesign separates a **pure rules engine** (no sockets, fully unit-testable) from a thin **Socket.IO adapter**. Ability correctness is achieved through two central mechanisms the codebase lacks:

1. A **registration layer** that answers "what does this player register as, to this ability, right now?" — solving Recluse/Spy misregistration, red herrings, and poison inversion in one place.
2. A **night-order engine** driven by data tables (first night vs. other nights) that collects choices, then resolves them in order.

Key decisions:

| Decision | Choice | Rationale |
|---|---|---|
| Engine purity | Pure functions over a plain `GameState` object, returning `{state, events}` | Enables property-based testing without sockets or timers |
| Registration mode | Per-player registration is computed, not stored | Registration is query-dependent (differs by asking ability and poison state) |
| Night resolution | Collect-then-resolve in night order | Guarantees Poisoner acts before info abilities see the world |
| False info under poison | Compute info against an *inverted* view of the poisoned player | Deterministic, always-false info without ad-hoc randomness |
| PBT library | fast-check | Mature JS property-testing library, runs via `node test.js` |
| Scope guard | Trouble Brewing characters already in `roles.js` only | Matches the approved requirements |

## Architecture

```mermaid
flowchart TD
    subgraph Adapter
        IDX[index.js Socket.IO] --> GM[GameManager]
    end
    subgraph Engine
        GM --> ENG[engine.js - phase machine, resolveNight, resolveDay]
        ENG --> REG[registration.js]
        ENG --> INFO[info.js - info ability results]
        ENG --> ORD[nightOrder.js - first/other night tables]
        ENG --> WIN[win.js - win conditions]
    end
    GM --> CL[clients host/player]
    ENG --> ST[GameState]
```

- `GameManager` (new, in `game.js`): owns sockets, maps socket ids to players, translates engine events into `io.emit` calls, and forwards player choices into the engine.
- `engine.js`: `startGame(state)`, `beginNight(state)`, `collectNightChoice(state, playerId, choice)`, `resolveNight(state) -> {state, events}`, `resolveNomination`, `resolveVote`, `executePlayer(state, playerId, cause) -> {state, events}`, `endDay`.
- Events are plain objects (`{type: 'wake', playerId, reason}`, `{type: 'info', playerId, payload}`, `{type: 'death', playerId, cause}`, ...). The adapter routes private events to a single socket, public ones to the room.

## Components and Interfaces

- `engine.js` (new): phase machine and rule resolution.
  - `startGame(state)`
  - `beginNight(state) -> {state, events}`
  - `collectNightChoice(state, playerId, choice) -> {state, events}`
  - `resolveNight(state) -> {state, events}`
  - `resolveNomination(state, nominatorId, nomineeId) -> {state, events}`
  - `resolveVote(state, voterId, nomineeId) -> {state, events}`
  - `executePlayer(state, playerId, cause) -> {state, events}`
  - `endDay(state) -> {state, events}`
- `registration.js` (new): `registersAs(player, teamOrRole, asker) -> boolean`, `isEvil(player)`, `isDemonRegistering(player, asker)`.
- `info.js` (new): `washerwomanInfo(state, askerId)`, `librarianInfo`, `investigatorInfo`, `chefInfo`, `empathInfo`, `fortuneTellerInfo(state, askerId, target1, target2)`, `undertakerInfo`, `spyGrimoire`, `ravenkeeperInfo`.
- `nightOrder.js` (new): `FIRST_NIGHT`, `OTHER_NIGHTS` ordered character lists, `nightSequenceFor(state)`.
- `win.js` (new): `checkWinCondition(state) -> winCondition | null`.
- `GameManager` (in `game.js`, rewritten): owns sockets, room, player joining, translating engine events to `io` emissions, and forwarding player choices to the engine.
- `index.js` (modified): routes a single `nightChoice`/`dayAction` typed payload to `GameManager` instead of per-role handlers.
- `public/host.html`, `public/player.html` (modified): consume the new event vocabulary (`wake`, `info`, `actionRejected`, `playerDied`, `gameEnded` with reveal payload).

## Data Models

`GameState` (plain object, serializable):

```
{
  players: [{
    id, name, seat, alive,
    role: {name, team},          // team: 'good' | 'evil' derived from Roles
    poisonedUntil: 'day1' | null,
    slayerUsed: false, virginTriggered: false,
    ghostVoteUsed: false,
    butlerMasterId: null
  }],
  day: 1, phase: 'Lobby'|'Night'|'Day'|'Ended',
  redHerringId,
  nightActions: {monkProtect, impTarget, poisonerTarget, ftTargets, butlerMaster},
  nominatedToday: [ids], executedToday: null,
  pastExecutions: [{playerId, roleName, day}]
}
```

- `redHerringId` is selected at role assignment from good players (Req 5.3).
- Poison lifecycle (Req 4.1): set `poisonedUntil = 'day' + N` during night N's resolution; cleared at the start of night N+1 unless re-applied.

## Registration Layer (`registration.js`)

Single entry point used by every info ability:

```
registersAs(player, teamOrRole, asker) -> boolean
```

Rules encoded:
- Base: team from `role.team`.
- Poisoned target (visible to an info ability running after poison application): registers as the opposite team (Req 4.4).
- Recluse: registers as evil / Minion / Demon when the asker is an evil-checking or demon-checking info ability (Req 5.1).
- Spy: registers as good / Townsfolk / Outsider to info abilities (Req 5.2).
- Red herring: registers as the Demon *only* to the Fortune Teller (Req 5.3).

Because Recluse/Spy outcomes can vary, the engine uses a deterministic default (Recluse always registers evil to evil-checkers; Spy always good) with the choice made at query time. This keeps the engine pure and testable; a random mode can layer on later.

## Night Order (`nightOrder.js`)

Two ordered lists of character names (first night; other nights), matching official Trouble Brewing. `resolveNight`:

1. For each living character in table order, emit a `wake`/`info`/`choose` event; skip dead or spent characters (Req 6.3).
2. Choices already collected are applied **in table order** at resolution: Poisoner first, so later info runs against the poisoned state (Reqs 4.3, 6.1, 6.2).
3. Deaths, Mayor redirection (before death applies, Req 7.4), Ravenkeeper wake (same night, Req 7.1), Scarlet Woman check (at demon death, Req 7.3), and starpass (Req 7.2) run at kill resolution time.
4. After all table entries, transition to Day (Req 6.4).

## Info Abilities (`info.js`)

Each ability is a pure function `(state, askerId, choices) -> payload`:

- **Washerwoman/Librarian/Investigator** (first night, Req 2.1–2.3): pick a real in-play character of the right team; the named player plus one bluff player are revealed; the bluff player is *labeled* with a wrong character from the same team category. Zero-in-play branch for Librarian/Investigator states "zero in play".
- **Chef** (Req 2.4): count circular adjacent evil-registering pairs.
- **Empath** (Req 3.1): nearest living neighbors, counted via registration layer.
- **Fortune Teller** (Req 3.2): YES iff either target `registersAs(..., 'Demon', asker)`.
- **Undertaker** (Req 3.3): `pastExecutions` last entry or "no execution".
- **Spy** (Req 3.4): full grimoire snapshot.
- **Ravenkeeper** (Req 7.1): target's true role, or inverted when the Ravenkeeper is poisoned.

**False info under poison** (Reqs 2.5, 3.5): when the asker is poisoned, compute the same function against a *transformed view* of the state in which the asker's own relevant registration inputs are inverted (e.g., Empath counts good-as-evil; Fortune Teller answers the opposite of the truthful answer; Spy sees a scrambled grimoire). The transformation is deterministic so "false" is guaranteed, not random.

## Day, Voting, and Execution

- Nomination constraints (Req 8.1): `nominatedToday` guards; each nominator and nominee once per day.
- Votes (Req 8.2): living players vote; dead players spend a single `ghostVoteUsed` token.
- Butler (Req 8.3): vote rejected while alive master hasn't voted in the current nomination; dead master lifts the restriction.
- Virgin (Reqs 5.4, 8.4): on first nomination of the Virgin, if the nominator `registersAs('Townsfolk', Virgin)` and the Virgin is not poisoned, the nominator is executed immediately.
- Execution (Req 8.5): at day end, a nominee with votes ≥ `ceil(aliveCount / 2)` is executed; Saint execution ends the game (Req 8.6); Undertaker feed records it.
- Mayor win (Req 9.3): alive Mayor, 3 alive, no execution → good wins at day end.

## Win Conditions (`win.js`)

Checked after every death event and at day end:

- Demon death → good wins **unless** Scarlet Woman converts first (order: SW conversion is part of the death event, so the check sees the new demon) (Reqs 7.3, 9.1).
- Alive evil ≥ 2 players total remaining → specifically: only 2 players alive with ≥1 evil → evil wins (Req 9.2).
- Saint execution (Req 8.6), Mayor condition (Req 9.3).
- On game end, emit `gameEnded` including every player's character (Req 9.4).

## Adapter Changes (`index.js`, `game.js`)

- `Game` class is reduced to `GameManager`: socket bookkeeping, room joins, and event routing. All rules calls delegate to `engine.js`. Duplicate methods are deleted (Req 1.1); the surviving behavior is the last-definition behavior as corrected by this spec (Req 1.2).
- The per-role socket handlers (`imp-kill-player`, etc.) are replaced by a single `nightChoice` / `dayAction` message with a typed payload, routed through `GameManager`.

## Error Handling

- Out-of-turn choices (wrong phase, wrong night-order slot, dead actor) are rejected with a private `actionRejected` event and no state change.
- Unknown role names in night tables are skipped with a server log warning.
- If a night choice never arrives (disconnected player), the engine proceeds with a default action (no target) after all other entries resolve, so the phase never deadlocks.

## Testing Strategy

- **Unit (example-based)**: night-order sequences (6.1, 6.2), Virgin trigger scenarios (5.4, 8.4), Saint execution (8.6), Mayor 3-alive win (9.3), game-end reveal (9.4), deduplication static check (1.1), behavior-preservation regressions (1.2), poison ordering example (4.3), Ravenkeeper timing (7.1), phase advance (6.4).
- **Property-based (fast-check, 200 iterations each)**: correctness properties below.
- **Integration/smoke**: a scripted end-to-end game run against the engine (no sockets) covering night→day→night→execution→game end; a manual socket smoke test run by the user.

## Correctness Properties

Each property is implemented one-to-one as a fast-check test; all run with `fc.assert(..., {numRuns: 200})`.

### Property 1: Washerwoman truthfulness

For every generated 9-player state, the Washerwoman's payload names one of the two revealed players as the stated in-play Townsfolk, and the other player is not that character. **Validates: Requirements 2.1**

### Property 2: Librarian truthfulness

For every generated state, the Librarian's payload either states zero Outsiders are in play (iff true) or names an in-play Outsider among the pair, with the bluff player labeled a character they are not. **Validates: Requirements 2.2**

### Property 3: Investigator truthfulness

For every generated state, the Investigator's payload either states zero Minions in play (iff true) or names an in-play Minion among the pair with a wrong bluff label. **Validates: Requirements 2.3**

### Property 4: Chef count equals reference

For every generated seating order, the Chef count equals an independently computed circular adjacent-evil-pair count over the same state. **Validates: Requirements 2.4**

### Property 5: Poisoned starting info is false

For every generated state where a starting-info character is poisoned, the payload differs from the payload computed for the same unpoisoned state (via the inverted-view transformation). **Validates: Requirements 2.5**

### Property 6: Empath reference equivalence

For every generated state, the Empath count equals the reference count of evil-registering living neighbors computed through an independent registration implementation. **Validates: Requirements 3.1**

### Property 7: Fortune Teller equivalence

For every generated state and pair of distinct targets, FT's answer is YES iff at least one target registers as the Demon (Imp, Recluse-demon, or red herring). **Validates: Requirements 3.2**

### Property 8: Undertaker reports last execution

For every generated execution history, the Undertaker payload names the last executed player's character, or "no execution" when the history is empty. **Validates: Requirements 3.3**

### Property 9: Spy sees true grimoire

For every generated state, the Spy payload equals a full snapshot of players' roles, aliveness, and effects. **Validates: Requirements 3.4**

### Property 10: Poisoned ongoing info is false

For every generated state where Empath/FT/Undertaker/Spy/Ravenkeeper is poisoned, the payload differs from the truthful payload. **Validates: Requirements 3.5**

### Property 11: Poison lifecycle

For every generated poison application on night N, the target is poisoned at day N and unpoisoned at the start of night N+1 (unless re-poisoned). **Validates: Requirements 4.1**

### Property 12: Poison disables passives

For every generated state where Soldier/Mayor/Virgin is poisoned, the demon kill kills the Soldier, the Mayor redirect does not fire, and the Virgin trigger does not fire; unpoisoned, each fires. **Validates: Requirements 4.2**

### Property 13: Poison inverts registration

For every generated poisoned player and info asker, the player registers as the opposite team to that asker. **Validates: Requirements 4.4**

### Property 14: Recluse misregistration

For every generated state with a Recluse, every evil-checking info ability sees the Recluse as evil/minion/demon. **Validates: Requirements 5.1**

### Property 15: Spy misregistration

For every generated state with a Spy, every good-checking info ability sees the Spy as good. **Validates: Requirements 5.2**

### Property 16: Red herring exclusivity

For every generated state, exactly one good player registers as the Demon to the Fortune Teller, and no ability other than the FT sees them as the Demon. **Validates: Requirements 5.3**

### Property 17: Night skip invariant

For every generated state, no wake event is emitted for a dead or spent (Slayer-used, first-night-done) character. **Validates: Requirements 6.3**

### Property 18: Starpass validity

For every generated state where the Imp starpasses, exactly one living Minion becomes the Imp and the old Imp is dead. **Validates: Requirements 7.2**

### Property 19: Scarlet Woman trigger

For every generated demon death, the Scarlet Woman becomes the Imp iff she is alive, a Minion, and ≥5 players live at that moment. **Validates: Requirements 7.3**

### Property 20: Mayor redirection

For every generated night kill of an unpoisoned Mayor with ≥2 other living players, the Mayor survives and exactly one other living player dies. **Validates: Requirements 7.4**

### Property 21: Slayer correctness

For every generated Slayer shot, the target dies iff the Slayer is unpoisoned, the shot is unused, and the target registers as the Demon. **Validates: Requirements 7.5**

### Property 22: Nomination limits

For every generated sequence of valid nomination attempts in a day, no player nominates twice and no player is nominated twice. **Validates: Requirements 8.1**

### Property 23: Ghost vote once

For every generated vote sequence, each dead player's vote is counted at most once. **Validates: Requirements 8.2**

### Property 24: Butler restriction

For every generated vote sequence, the Butler's vote is rejected iff the master is alive and has not voted in the current nomination. **Validates: Requirements 8.3**

### Property 25: Execution threshold

For every generated vote tally, the nominee is executed iff votes (including ghost votes) ≥ ceil(alive/2). **Validates: Requirements 8.5**

### Property 26: Demon death ends game

For every generated demon death with no eligible Scarlet Woman, the game ends with a good victory immediately. **Validates: Requirements 9.1**

### Property 27: Evil parity win

For every generated state with 2 alive players and ≥1 evil, the game ends with an evil victory. **Validates: Requirements 9.2**
