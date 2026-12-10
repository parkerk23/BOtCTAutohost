# Implementation Plan: Role Ability Correctness

## Overview

This plan implements the pure rules engine designed in design.md: registration layer, night-order engine, truthful/poisoned info abilities, correct death triggers, voting and win conditions, 27 property-based tests, and the Socket.IO adapter rework that removes duplicated game logic. All work is JavaScript (CommonJS) in the existing Express/Socket.IO project; property tests use fast-check with 200 runs each.

## Notes

- Keep `roles.js` as the character data source; do not add new characters.
- The engine must stay socket-free so tests run headless via `npm test`.
- Each property test maps one-to-one to a design property (P1–P27).
- Task 8.4 is optional and may be skipped without affecting correctness.

## Tasks

Implementation language: JavaScript (Node.js, CommonJS, existing Express/Socket.IO stack). Property tests use fast-check.

- [x] 1.1 Install fast-check (`npm install fast-check`), set the `test` script in `package.json` to run `node test.js --run`, and replace the placeholder `test.js` with a minimal runner that exits nonzero on failure. _Requirements: 1.2_

- [x] 2.1 Create `engine.js` with the `GameState` factory: players (id, name, seat, alive, role, team, poison fields, per-character flags, ghost vote token), day, phase, red herring id, night actions, nomination tracking, past executions; and `beginNight`/phase helpers that clear poison per the lifecycle. _Requirements: 4.1, 5.3_
- [x] 2.2 Create `registration.js` implementing `registersAs(player, teamOrRole, asker)` covering base team, poison inversion, Recluse, Spy, and Fortune Teller-only red herring, plus `isEvil`/`isDemonRegistering` helpers; refactor all evil checks to use it. _Requirements: 4.4, 5.1, 5.2, 5.3_
- [x] 2.3 Create `nightOrder.js` with `FIRST_NIGHT` and `OTHER_NIGHTS` ordered lists and `nightSequenceFor(state)` that skips dead/spent characters. _Requirements: 6.1, 6.2, 6.3_
- [x] 2.4 Write fast-check state generators (random 5–10 player Trouble Brewing states: roles, seats, alive set, poison, red herring) in a shared test helper. _Requirements: 2.1–2.5, 3.1–3.5_

- [x] 3.1 Implement first-night info in `info.js`: Washerwoman, Librarian (with zero-outsider branch), Investigator (with zero-minion branch), Chef (circular adjacent evil pairs), each reading through the registration layer. _Requirements: 2.1, 2.2, 2.3, 2.4_
- [x] 3.2 Implement ongoing info in `info.js`: Empath (nearest living neighbors), Fortune Teller (two targets, YES iff demon-registering), Undertaker (last execution or none), Spy (true grimoire snapshot), Ravenkeeper (learned character). _Requirements: 3.1, 3.2, 3.3, 3.4, 7.1_
- [x] 3.3 Implement the inverted-view transformation so poisoned info characters receive deterministic false info, applied to all five starting-info and five ongoing-info functions. _Requirements: 2.5, 3.5, 4.2_

- [x] 4.1 Implement night resolution in `engine.js`: collect choices via `collectNightChoice` (out-of-turn rejected), then `resolveNight` applying them in night order with poison first, then advance to Day. _Requirements: 4.3, 6.1, 6.2, 6.4_
- [x] 4.2 Implement the kill-resolution chain: Monk protection and Soldier invulnerability (poison-sensitive), Imp kill, Imp starpass (one living Minion becomes Imp), Scarlet Woman conversion at demon death with ≥5 alive, Mayor redirection for unpoisoned Mayor, and the same-night Ravenkeeper wake. _Requirements: 4.2, 7.1, 7.2, 7.3, 7.4_
- [x] 4.3 Implement the Slayer day action: once per game, target dies only if registering as the Demon and the Slayer is unpoisoned. _Requirements: 7.5_

- [x] 5.1 Implement day mechanics in `engine.js`: nomination limits (once per nominator/nominee per day), voting with living votes plus single ghost vote per dead player, Butler restriction (alive master must vote first), and Virgin first-nomination trigger using nominator registration. _Requirements: 8.1, 8.2, 8.3, 5.4, 8.4_
- [x] 5.2 Implement `endDay`: execution at votes ≥ ceil(alive/2) (ghost votes counted), Saint execution loss, Undertaker feed, and `win.js` win checks after every death and at day end (demon death with SW exception, 2-alive evil parity, Mayor 3-alive no-execution, full character reveal on game end). _Requirements: 8.5, 8.6, 9.1, 9.2, 9.3, 9.4_

- [x] 6.1 Write property tests P1–P5 (Washerwoman, Librarian, Investigator truthfulness; Chef reference count; poisoned starting info false) against the shared generators, 200 runs each. _Requirements: 2.1, 2.2, 2.3, 2.4, 2.5_
- [x] 6.2 Write property tests P6–P10 (Empath, Fortune Teller, Undertaker, Spy reference equivalence; poisoned ongoing info false). _Requirements: 3.1, 3.2, 3.3, 3.4, 3.5_
- [x] 6.3 Write property tests P11–P16 (poison lifecycle, poison disables passives, registration inversion, Recluse/Spy misregistration, red herring exclusivity). _Requirements: 4.1, 4.2, 4.4, 5.1, 5.2, 5.3_
- [x] 6.4 Write property tests P17–P21 (night skip invariant, starpass validity, Scarlet Woman trigger, Mayor redirection, Slayer correctness). _Requirements: 6.3, 7.2, 7.3, 7.4, 7.5_
- [x] 6.5 Write property tests P22–P27 (nomination limits, ghost vote once, Butler restriction, execution threshold, demon-death good win, evil parity win). _Requirements: 8.1, 8.2, 8.3, 8.5, 9.1, 9.2_
- [x] 6.6 Run the full property suite; fix engine code until all properties pass. _Requirements: 2.1–9.2_

- [x] 7.1 Rewrite `game.js` as `GameManager`: delete all duplicated methods (static check: at most one definition per method name), keep the effective last-definition behaviors except where corrected, and route all rules through the engine, translating engine events (`wake`, `info`, `playerDied`, `actionRejected`, `gameEnded`) into socket emissions. _Requirements: 1.1, 1.2_
- [x] 7.2 Replace the per-role socket handlers in `index.js` with typed `nightChoice`/`dayAction` payloads routed through `GameManager`, keeping room join/leave and game-code lookup. _Requirements: 6.4_
- [x] 7.3 Update `public/host.html` and `public/player.html` to consume the new event vocabulary (night prompts in order, info payloads, rejection notices, game-end reveal). _Requirements: 6.1, 9.4_

- [x] 8.1 Write example tests: first-night and other-nights wake sequences, poison-before-info ordering, Virgin/Recluse nominator execution, Saint execution end, Mayor 3-alive end, game-end reveal payload, and a static no-duplicate-method check over `game.js`/`engine.js`. _Requirements: 1.1, 4.3, 5.4, 6.1, 6.2, 8.4, 8.6, 9.3, 9.4_
- [x] 8.2 Write a scripted end-to-end integration test driving the engine through night 1, day 1 (nomination/vote/execution), night 2, and a game end, asserting event order and final state. _Requirements: 6.4, 8.5, 9.1_
- [ ] 8.3 Run the full suite (`npm test`) and fix all failures; then run the server and one host plus five player browser sessions to smoke-test a complete game. _Requirements: 1.1–9.4_
  - Done: `npm test` green (159 tests); server smoke-tested with one host + five scripted socket.io clients over 5 complete games (0 private-event leaks).
  - Remaining: a manual pass in real browsers (`/host` plus five `/` tabs) to check the page UI.

- [x] 8.4 Add a random-mode flag for Recluse/Spy registration choices (random per query) behind an option, default off. _Requirements: 5.1, 5.2_

## Checkpoints

- After 2.4: generators usable, engine skeleton compiles.
- After 5.2: full engine complete and unit-runnable.
- After 6.6: all 27 properties green.
- After 8.3: full suite green and smoke test passed.

## Task Dependency Graph

```json
{
  "waves": [
    { "id": 0, "tasks": ["1.1"] },
    { "id": 1, "tasks": ["2.1", "2.2", "2.3", "2.4"] },
    { "id": 2, "tasks": ["3.1", "3.2", "3.3"] },
    { "id": 3, "tasks": ["4.1", "4.2", "4.3"] },
    { "id": 4, "tasks": ["5.1", "5.2"] },
    { "id": 5, "tasks": ["6.1", "6.2", "6.3", "6.4", "6.5"] },
    { "id": 6, "tasks": ["6.6"] },
    { "id": 7, "tasks": ["7.1", "7.2", "7.3"] },
    { "id": 8, "tasks": ["8.1", "8.2"] },
    { "id": 9, "tasks": ["8.3", "8.4"] }
  ]
}
```
