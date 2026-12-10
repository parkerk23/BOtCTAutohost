# Requirements Document

## Introduction

The BOtCTAutohost web application already automates hosting of Blood on the Clocktower (Trouble Brewing) games. This feature makes the automated host rules-accurate: every character ability resolves the way the official rules intend, information gathered by players is always consistent with the true game state (or deliberately false when poison is in effect), and the code base is cleaned of duplicated logic that currently causes silent dead code and contradictory behavior.

The scope is limited to the Trouble Brewing script already defined in `roles.js` (15 character set currently implemented) and role-ability correctness. Broader features (reconnect handling, persistence, new scripts) are out of scope.

## Glossary

- **Autohost**: The web server (`index.js`, `game.js`) that runs the game without a human storyteller.
- **Player**: A connected participant, represented by `player.js`.
- **Grimoire**: The full game state: every player's character, alive/dead status, and active effects.
- **Registration**: What a player "registers as" to an information ability. The Recluse may register as evil, a Minion, or the Demon; the Spy may register as good, a Townsfolk, or an Outsider; a poisoned player registers as the opposite team to info-gathering abilities.
- **Red Herring**: The good player randomly chosen at game start that registers as the Demon to the Fortune Teller.
- **Poison**: The Poisoner's effect on a chosen player, lasting from the night it is applied through the following day.
- **Starpass**: The Imp killing itself, turning a living Minion into the new Imp.
- **Night Order**: The official ordering in which characters act or receive information each night (first night and other nights differ).
- **Info Ability**: An ability that reveals game information (Washerwoman, Librarian, Investigator, Chef, Empath, Fortune Teller, Undertaker, Spy, Ravenkeeper).
- **Traveler/Script**: Out of scope concepts; only the built-in Trouble Brewing set is supported.

## Requirements

### Requirement 1: Elimination of duplicated game logic

**User Story:** As a developer, I want each game rule to have exactly one implementation, so that fixes land in the version of the method that actually runs.

#### Acceptance Criteria

1.1 THE Autohost SHALL contain at most one definition of each method on the `Game` class (no duplicate `handleVote`, `handlePlayerDeath`, `dayPhase`, `handleFortuneTellerInvestigation`, or `checkWinCondition` implementations).

1.2 WHEN duplicate method definitions are removed, THEN THE Autohost SHALL preserve the behavior that the last (currently effective) definition provided for that method, except where another requirement changes that behavior.

### Requirement 2: Truthful first-night information

**User Story:** As a good player with a starting-info character, I want the information I receive to be consistent with the actual game state, so that I can reason about the game correctly.

#### Acceptance Criteria

2.1 WHEN the Washerwoman receives information, THEN THE Autohost SHALL name one of the two revealed players as an in-play Townsfolk, and SHALL also state which Townsfolk character one of them is.

2.2 WHEN the Librarian receives information, THEN THE Autohost SHALL either name one of two revealed players as an in-play Outsider with the character stated, or state that zero Outsiders are in play, and each non-Outsider revealed player SHALL be labeled with a wrong (not-in-play or good) character.

2.3 WHEN the Investigator receives information, THEN THE Autohost SHALL name one of two revealed players as an in-play Minion with the character stated, or state that zero Minions are in play, and each non-Minion revealed player SHALL be labeled with a wrong character.

2.4 WHEN the Chef receives their count, THEN THE Autohost SHALL count adjacent pairs of evil players in the actual seating order (including the pair spanning the last and first seats).

2.5 WHEN any starting-info character is poisoned, THEN THE Autohost SHALL provide false information instead of true information.

### Requirement 3: Ongoing nightly information abilities

**User Story:** As a player with a nightly info character, I want correct nightly results, so that deductions across days remain valid.

#### Acceptance Criteria

3.1 WHEN the Empath receives their count, THEN THE Autohost SHALL count evil-registering living players adjacent to the Empath in seating order (skipping dead players when counting neighbors).

3.2 WHEN the Fortune Teller investigates two players, THEN THE Autohost SHALL answer YES if either target registers as the Demon (Demon, Recluse-when-registering-Demon, or the Red Herring) and NO otherwise.

3.3 WHEN the Undertaker receives information, THEN THE Autohost SHALL state the character of the player executed the previous day, or state that no execution occurred.

3.4 WHEN the Spy acts, THEN THE Autohost SHALL show the true grimoire (all characters, statuses, and tokens).

3.5 WHEN any ongoing info character (Empath, Fortune Teller, Undertaker, Spy, Ravenkeeper) is poisoned, THEN THE Autohost SHALL provide false information instead of true information.

### Requirement 4: Poison semantics

**User Story:** As the Poisoner, I want my poison to disable the target's ability for the night and following day, so that my role functions as written.

#### Acceptance Criteria

4.1 WHEN the Poisoner selects a target, THEN THE Autohost SHALL apply poison to that player starting that night and lasting through the following day, clearing it at the start of the next night.

4.2 WHILE a player is poisoned, THE Autohost SHALL treat their ability as disabled, including passive abilities (Soldier's protection, Mayor's death redirection, Virgin's trigger).

4.3 WHEN the Poisoner selects a target on a night, THEN THE Autohost SHALL resolve the poison before any later-acting character's ability that night, per the official night order.

4.4 WHEN a poisoned player is targeted by an info ability, THEN THE Autohost SHALL make that player register as the opposite team to that info ability.

### Requirement 5: Registration rules

**User Story:** As the Recluse or Spy, I want my misregistration to fool information abilities, so that my character works as written.

#### Acceptance Criteria

5.1 WHEN an info ability checks the Recluse, THEN THE Autohost SHALL allow the Recluse to register as evil, as a Minion, and as the Demon (randomly or by storyteller-configured default).

5.2 WHEN an info ability checks the Spy, THEN THE Autohost SHALL allow the Spy to register as good, as a Townsfolk, and as an Outsider.

5.3 WHEN the game starts, THEN THE Autohost SHALL choose exactly one good player as the Fortune Teller's Red Herring, and that player SHALL register as the Demon only to the Fortune Teller.

5.4 WHEN the Virgin's nomination trigger checks the nominator, THEN THE Autohost SHALL apply registration rules (a Recluse nominating the Virgin may register as a Townsfolk and be executed).

### Requirement 6: Night phase engine

**User Story:** As a player, I want night prompts to arrive in the official night order, so that the game pacing matches a real storyteller.

#### Acceptance Criteria

6.1 WHEN the first night begins, THEN THE Autohost SHALL wake characters in the official first-night order (minion info, demon info, then starting-info and night-action characters in order).

6.2 WHEN any later night begins, THEN THE Autohost SHALL wake characters in the official other-nights order, skipping first-night-only characters.

6.3 WHEN a character is dead or their ability is one-shot and already used, THEN THE Autohost SHALL skip their night wake-up.

6.4 WHEN all living characters' night choices are collected, THEN THE Autohost SHALL resolve them in night order and then advance to the day phase.

### Requirement 7: Death-triggered abilities

**User Story:** As a player whose character reacts to death, I want the trigger to fire at the correct moment, so that the game state stays accurate.

#### Acceptance Criteria

7.1 WHEN the Ravenkeeper dies at night, THEN THE Autohost SHALL wake them that same night to choose a player and learn that player's true character (or a false one if the Ravenkeeper is poisoned).

7.2 WHEN the Imp starpasses (kills itself), THEN THE Autohost SHALL pick one living Minion to become the new Imp, notify that player of their new character, and the old Imp SHALL die.

7.3 WHEN the Scarlet Woman is alive, is a Minion, and the Demon dies while 5 or more players live, THEN THE Autohost SHALL immediately turn the Scarlet Woman into the new Demon (Imp).

7.4 WHEN the (unpoisoned) Mayor is killed at night, THEN THE Autohost SHALL kill a different randomly chosen living player instead of the Mayor.

7.5 WHEN the Slayer uses their once-per-game day ability, THEN THE Autohost SHALL kill the target only if the target registers as the Demon, and a poisoned Slayer SHALL never kill.

### Requirement 8: Day phase, nominations, and voting

**User Story:** As a player, I want nominations, votes, and executions to follow the rules, so that day play is fair.

#### Acceptance Criteria

8.1 WHEN the day phase begins, THEN THE Autohost SHALL allow each living player to make at most one nomination and each player to be nominated at most once per day.

8.2 WHEN a vote is called, THEN THE Autohost SHALL count the hands of living players and the single ghost vote of each dead player that still has one.

8.3 WHEN the Butler's chosen master has not voted in the current nomination, THEN THE Autohost SHALL reject the Butler's vote (a dead master lifts the restriction).

8.4 WHEN the (unpoisoned) Virgin is nominated for the first time by a player registering as a Townsfolk, THEN THE Autohost SHALL immediately execute the nominator.

8.5 WHEN a nomination receives at least half of the alive players' votes (ghost votes included in the threshold), THEN THE Autohost SHALL execute the nominee at the end of the day.

8.6 WHEN the Saint is executed, THEN THE Autohost SHALL end the game with an evil victory.

### Requirement 9: Win conditions

**User Story:** As a player, I want the game to end exactly when a team has won, so that outcomes are correct.

#### Acceptance Criteria

9.1 WHEN the last Demon dies, THEN THE Autohost SHALL end the game with a good victory (unless a Scarlet Woman immediately becomes the Demon).

9.2 WHEN only two players remain alive and at least one is evil, THEN THE Autohost SHALL end the game with an evil victory.

9.3 WHEN the Mayor is alive, exactly 3 players remain alive, and no execution occurred that day, THEN THE Autohost SHALL end the game with a good victory.

9.4 WHEN the game ends, THEN THE Autohost SHALL reveal all players' characters to everyone.

## Requirements Coverage Notes

- Out of scope: additional scripts (Bad Moon Rising, Sects & Violets), custom scripts, persistence across server restarts, reconnection, spectators, chat.
- The roles available in `roles.js` (Trouble Brewing subset: 13 Townsfolk/Outsider entries plus Poisoner, Spy, Baron, Scarlet Woman, Imp) define the character set this spec covers; the missing Trouble Brewing characters are not added by this feature.
