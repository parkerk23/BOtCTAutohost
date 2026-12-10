/**
 * Unit tests for registration.js (Reqs 4.4, 5.1, 5.2, 5.3, 5.4).
 *
 * Property tests P13–P16 (state-based, via the shared generators) are
 * implemented in task 6.3; this file covers the per-rule examples and a
 * small standalone property on poison inversion.
 */

'use strict';

const fc = require('fast-check');
const registration = require('../registration.js');
const { registersAs, isEvil, isGood, isDemonRegistering } = registration;

function makePlayer(id, roleName, team, extra = {}) {
    return Object.assign(
        {
            id,
            name: id,
            seat: 1,
            alive: true,
            role: { name: roleName, team },
            poisonedUntilDay: null,
        },
        extra
    );
}

const IMP = makePlayer('imp', 'Imp', 'evil');
const POISONER = makePlayer('poisoner', 'Poisoner', 'evil');
const SPY = makePlayer('spy', 'Spy', 'evil');
const RECLUSE = makePlayer('recluse', 'Recluse', 'good');
const EMPATH = makePlayer('empath', 'Empath', 'good');
const WASHERWOMAN = makePlayer('ww', 'Washerwoman', 'good');
const SAINT = makePlayer('saint', 'Saint', 'good');

const CLEAN_STATE = { phase: 'Day', day: 1, night: 1, redHerringId: 'saint' };

describe('registration base team', () => {
    it('a Townsfolk registers as good to any asker', () => {
        assert.equal(registersAs(EMPATH, 'good', 'Chef', CLEAN_STATE), true);
        assert.equal(registersAs(EMPATH, 'evil', 'Empath', CLEAN_STATE), false);
    });

    it('the Imp registers as evil and as the Demon to any asker', () => {
        assert.equal(registersAs(IMP, 'evil', 'Chef', CLEAN_STATE), true);
        assert.equal(registersAs(IMP, 'Demon', 'Fortune Teller', CLEAN_STATE), true);
        assert.equal(registersAs(IMP, 'Demon', 'Slayer', CLEAN_STATE), true);
        assert.equal(registersAs(IMP, 'Minion', 'Investigator', CLEAN_STATE), false);
    });

    it('a Minion registers as a Minion to the Investigator', () => {
        assert.equal(registersAs(POISONER, 'Minion', 'Investigator', CLEAN_STATE), true);
        assert.equal(registersAs(POISONER, 'Demon', 'Fortune Teller', CLEAN_STATE), false);
    });
});

describe('Recluse misregistration (Req 5.1)', () => {
    it('registers as evil to evil-checking info abilities', () => {
        assert.equal(registersAs(RECLUSE, 'evil', 'Chef', CLEAN_STATE), true);
        assert.equal(registersAs(RECLUSE, 'evil', 'Empath', CLEAN_STATE), true);
    });

    it('registers as a Minion to the Investigator', () => {
        assert.equal(registersAs(RECLUSE, 'Minion', 'Investigator', CLEAN_STATE), true);
        assert.equal(registersAs(RECLUSE, 'Demon', 'Investigator', CLEAN_STATE), false);
    });

    it('registers as the Demon to the Fortune Teller and the Slayer', () => {
        assert.equal(registersAs(RECLUSE, 'Demon', 'Fortune Teller', CLEAN_STATE), true);
        assert.equal(registersAs(RECLUSE, 'Demon', 'Slayer', CLEAN_STATE), true);
        assert.equal(registersAs(RECLUSE, 'Demon', 'Empath', CLEAN_STATE), false);
    });

    it('keeps its true good/Outsider nature to good-checking abilities', () => {
        assert.equal(registersAs(RECLUSE, 'good', 'Washerwoman', CLEAN_STATE), true);
        assert.equal(registersAs(RECLUSE, 'Townsfolk', 'Washerwoman', CLEAN_STATE), false);
        assert.equal(registersAs(RECLUSE, 'Outsider', 'Librarian', CLEAN_STATE), true);
    });

    it('may register as a Townsfolk to the Virgin (Req 5.4)', () => {
        assert.equal(registersAs(RECLUSE, 'Townsfolk', 'Virgin', CLEAN_STATE), true);
        assert.equal(registersAs(RECLUSE, 'good', 'Virgin', CLEAN_STATE), true);
    });
});

describe('Spy misregistration (Req 5.2)', () => {
    it('registers as good to info abilities', () => {
        assert.equal(registersAs(SPY, 'good', 'Chef', CLEAN_STATE), true);
        assert.equal(registersAs(SPY, 'good', 'Empath', CLEAN_STATE), true);
        assert.equal(registersAs(SPY, 'evil', 'Investigator', CLEAN_STATE), false);
    });

    it('registers as a Townsfolk to Townsfolk-checkers and an Outsider to the Librarian', () => {
        assert.equal(registersAs(SPY, 'Townsfolk', 'Washerwoman', CLEAN_STATE), true);
        assert.equal(registersAs(SPY, 'Townsfolk', 'Virgin', CLEAN_STATE), true);
        assert.equal(registersAs(SPY, 'Outsider', 'Librarian', CLEAN_STATE), true);
        assert.equal(registersAs(SPY, 'Minion', 'Investigator', CLEAN_STATE), false);
    });

    it('does not register as the Demon to the Fortune Teller', () => {
        assert.equal(registersAs(SPY, 'Demon', 'Fortune Teller', CLEAN_STATE), false);
    });

    it('is truly evil for team checks (win conditions)', () => {
        assert.equal(isEvil(SPY), true);
        assert.equal(isGood(SPY), false);
    });
});

describe('red herring (Req 5.3)', () => {
    const STATE_RH_SAINT = CLEAN_STATE; // redHerringId: 'saint'

    it('the red herring registers as the Demon to the Fortune Teller only', () => {
        assert.equal(registersAs(SAINT, 'Demon', 'Fortune Teller', STATE_RH_SAINT), true);
        assert.equal(registersAs(SAINT, 'Demon', 'Slayer', STATE_RH_SAINT), false);
        assert.equal(registersAs(SAINT, 'Demon', 'Empath', STATE_RH_SAINT), false);
        assert.equal(registersAs(SAINT, 'Demon', 'Chef', STATE_RH_SAINT), false);
    });

    it('other good players are not the red herring', () => {
        assert.equal(registersAs(EMPATH, 'Demon', 'Fortune Teller', STATE_RH_SAINT), false);
    });

    it('a good player is never truly evil or a Minion', () => {
        assert.equal(isEvil(SAINT), false);
        assert.equal(registersAs(SAINT, 'evil', 'Investigator', STATE_RH_SAINT), false);
    });
});

describe('poison inversion (Req 4.4)', () => {
    function poisoned(player) {
        return Object.assign({}, player, { poisonedUntilDay: 1 });
    }
    const DAY1 = { phase: 'Day', day: 1, night: 1, redHerringId: 'saint' };

    it('a poisoned good player registers as evil to info abilities', () => {
        const p = poisoned(EMPATH);
        assert.equal(registersAs(p, 'evil', 'Chef', DAY1), true);
        assert.equal(registersAs(p, 'evil', 'Empath', DAY1), true);
    });

    it('a poisoned Imp registers as good and not as the Demon to the Fortune Teller', () => {
        const p = poisoned(IMP);
        assert.equal(registersAs(p, 'good', 'Empath', DAY1), true);
        assert.equal(registersAs(p, 'Demon', 'Fortune Teller', DAY1), false);
        assert.equal(registersAs(p, 'Imp', 'Fortune Teller', DAY1), false);
    });

    it('a poisoned Minion does not register as a Minion to the Investigator', () => {
        const p = poisoned(POISONER);
        assert.equal(registersAs(p, 'Minion', 'Investigator', DAY1), false);
        assert.equal(registersAs(p, 'good', 'Investigator', DAY1), true);
    });

    it('poison does not invert registration for non-info askers (Virgin)', () => {
        const p = poisoned(WASHERWOMAN);
        assert.equal(registersAs(p, 'Townsfolk', 'Virgin', DAY1), true);
    });

    it('expired poison does not invert (day 2 with poison until day 1)', () => {
        const p = poisoned(EMPATH);
        const day2 = { phase: 'Day', day: 2, night: 2, redHerringId: 'saint' };
        assert.equal(registersAs(p, 'evil', 'Chef', day2), false);
    });
});

describe('isDemonRegistering helper', () => {
    it('true for the Imp, the Recluse (demon-checking), and the red herring to the FT', () => {
        assert.equal(isDemonRegistering(IMP, 'Fortune Teller', CLEAN_STATE), true);
        assert.equal(isDemonRegistering(RECLUSE, 'Slayer', CLEAN_STATE), true);
        assert.equal(isDemonRegistering(SAINT, 'Fortune Teller', CLEAN_STATE), true);
        assert.equal(isDemonRegistering(SAINT, 'Slayer', CLEAN_STATE), false);
    });
});

describe('property: poison inversion for info askers (subset of P13)', () => {
    const roleArb = fc.constantFrom(
        { name: 'Empath', team: 'good' },
        { name: 'Washerwoman', team: 'good' },
        { name: 'Recluse', team: 'good' },
        { name: 'Saint', team: 'good' },
        { name: 'Poisoner', team: 'evil' },
        { name: 'Spy', team: 'evil' },
        { name: 'Imp', team: 'evil' }
    );
    const askerArb = fc.constantFrom(
        'Washerwoman', 'Librarian', 'Investigator', 'Chef', 'Empath',
        'Fortune Teller', 'Undertaker', 'Spy', 'Ravenkeeper'
    );

    it('a poisoned player registers as the opposite team to info abilities', () => {
        fc.assert(
            fc.property(roleArb, askerArb, (role, asker) => {
                const player = makePlayer('p', role.name, role.team);
                const clean = registersAs(player, role.team, asker, CLEAN_STATE);
                const state = { phase: 'Day', day: 1, night: 1, redHerringId: null };
                const poisonedPlayer = Object.assign({}, player, { poisonedUntilDay: 1 });
                const opposite = role.team === 'good' ? 'evil' : 'good';
                // Recluse/Spy overlays already shift the team, so only
                // assert inversion where the clean answer matched the true
                // team; otherwise the overlay team must equal the inverted
                // true team for info askers.
                if (clean) {
                    assert.equal(
                        registersAs(poisonedPlayer, opposite, asker, state),
                        true,
                        `${role.name} poisoned should register ${opposite} to ${asker}`
                    );
                } else {
                    // Overlay player: poison direction coincides with the
                    // overlay, so the inverted team must hold.
                    assert.equal(
                        registersAs(poisonedPlayer, opposite, asker, state),
                        true,
                        `${role.name} (overlay) poisoned should register ${opposite} to ${asker}`
                    );
                }
            }),
            { numRuns: 200 }
        );
    });
});

describe('poison field formats', () => {
    it("supports the design/generator 'dayN' string form (poisonedUntil)", () => {
        const p = Object.assign({}, EMPATH, { poisonedUntilDay: null, poisonedUntil: 'day1' });
        const day1 = { phase: 'Day', day: 1, night: 1, redHerringId: 'saint' };
        const day2 = { phase: 'Day', day: 2, night: 2, redHerringId: 'saint' };
        assert.equal(registersAs(p, 'evil', 'Chef', day1), true);
        assert.equal(registersAs(p, 'evil', 'Chef', day2), false);
    });
});
