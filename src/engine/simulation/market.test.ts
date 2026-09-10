import { describe, expect, it } from 'vitest';
import { createBrasileiraoCareer } from '../generation/career';
import { addDays } from '../generation/calendar';
import { validateCareerState } from '../validateCareerState';
import { importCareerFromJSON, exportCareerToJSON } from '../../persistence/serialize';
import { initializeMarket, applyMarketAction, advanceMarketTo, defaultTerms, marketBudget, monthlyPayroll, reconcileMarketLineup, recordMarketStats, competitionStatPlayers } from './market';
import { advanceCalendar, advanceRound, startMatchDay } from './season';
import { startNewSeason } from './seasonLifecycle';
import { pickAutoLineup } from './autoLineup';
import type { CareerState } from '../types/career';
import type { DealKind, TransferTerms } from '../types/market';

function setup(date = '2026-07-05') {
  const state = createBrasileiraoCareer(91, { id: 't', name: 'Teste' }, 'palmeiras');
  state.season.currentDate = date;
  state.market!.lastProcessedDate = date;
  // Keep tests focused on a single deal; CPU rosters still obey real market rules.
  for (const c of state.world.clubs) {
    state.market!.finances[c.id].transferLimitEur = c.id === state.playerClubId ? 50_000_000 : 0;
    state.market!.finances[c.id].wageLimitEur = 10_000_000;
    if (c.id === state.playerClubId) c.budget = 80_000_000;
  }
  const seller = state.world.clubs.find(c => c.id !== state.playerClubId && c.squad.length > 20)!;
  const id = seller.squad.find(id => state.world.players.find(p => p.id === id)!.position !== 'GOL')!;
  state.world.players.find(p => p.id === id)!.marketValue = 100_000;
  return { state, id, seller: seller.id };
}
function bid(state: CareerState, id: string, kind: DealKind = 'transfer', changes: Partial<TransferTerms> = {}) {
  return applyMarketAction(state, { type: 'offer', playerId: id, kind, terms: { ...defaultTerms(state, id, kind), role: 'key', ...changes } }, 'bid-' + state.market!.nextId);
}
function advance(state: CareerState, days = 3) { return advanceMarketTo(state, addDays(state.season.currentDate, days)); }
function own(state: CareerState) { return state.world.clubs.find(c => c.id === state.playerClubId)!; }

describe('transfer system', () => {
  it('backfills a serialized old save deterministically without retroactive charges', () => {
    const { state } = setup();
    delete state.market;
    const loaded = importCareerFromJSON(exportCareerToJSON(state));
    const a = initializeMarket(loaded), b = initializeMarket(loaded);
    expect(a).toEqual(b);
    expect(a.financeLog).toEqual(loaded.financeLog);
    expect(a.world.clubs).toEqual(loaded.world.clubs);
    expect(initializeMarket(a)).toBe(a);
    expect(validateCareerState(a).errors).toEqual([]);
    const target = a.world.players.find(p => !a.market!.contracts[p.id])!;
    expect(advance(bid(a, target.id), 2).market!.contracts[target.id].clubId).toBe(a.playerClubId);
  });

  it('completes a permanent transfer once and preserves the input', () => {
    const { state, id, seller } = setup();
    const before = structuredClone(state);
    const offered = bid(state, id);
    const next = advance(offered);
    expect(state).toEqual(before);
    expect(next.market!.offers[0].status).toBe('completed');
    expect(next.market!.contracts[id].clubId).toBe(state.playerClubId);
    expect(own(next).squad).toContain(id);
    expect(next.world.clubs.find(c => c.id === seller)!.squad).not.toContain(id);
    expect(next.market!.history.filter(h => h.playerId === id && h.kind === 'transfer')).toHaveLength(1);
    expect(advanceMarketTo(next, next.season.currentDate)).toBe(next);
    expect(validateCareerState(next).errors).toEqual([]);
  });

  it('requires an explicit answer to a counteroffer', () => {
    const { state, id } = setup();
    let next = advance(bid(state, id, 'transfer', { feeEur: 65_000 }), 1);
    const o = next.market!.offers[0];
    expect(o.status).toBe('club_counter');
    next = applyMarketAction(next, { type: 'respond', offerId: o.id, decision: 'accept' }, 'counter');
    next = advance(next);
    expect(next.market!.offers[0].status).toBe('completed');
    expect(next.market!.offers[0].revisions).toHaveLength(1);
  });

  it('reserves full commitments outside windows and prevents double spending', () => {
    const { state, id, seller } = setup('2026-09-10');
    let next = advance(bid(state, id), 3);
    expect(next.market!.offers[0].status).toBe('agreed');
    expect(next.market!.offers[0].arrivalDate).toBe('2027-01-01');
    expect(next.world.clubs.find(c => c.id === seller)!.squad).toContain(id);
    expect(marketBudget(next).committed).toBeGreaterThan(0);
    const secondId = next.world.clubs.find(c => c.id === seller)!.squad.find(p => p !== id && next.world.players.find(x => x.id === p)!.position !== 'GOL')!;
    next.world.clubs.find(c => c.id === next.playerClubId)!.budget = marketBudget(next).committed;
    expect(() => bid(next, secondId)).toThrow('Orçamento');
    next = advanceMarketTo(next, '2027-01-01');
    expect(['completed', 'cancelled']).toContain(next.market!.offers[0].status);
    expect(next.world.clubs.every(c => c.budget >= 0)).toBe(true);
  });

  it('cancels an agreed arrival if funds disappear and releases reservations', () => {
    const { state, id } = setup('2026-06-27');
    let next = advance(bid(state, id), 2);
    expect(next.market!.offers[0].status).toBe('agreed');
    own(next).budget = 0;
    next.market!.finances[next.playerClubId].commercialIncomeEur = 0;
    next = advanceMarketTo(next, '2026-07-01');
    expect(next.market!.offers[0].status).toBe('cancelled');
    expect(marketBudget(next).committed).toBe(0);
    expect(own(next).squad).not.toContain(id);
  });

  it('makes commands idempotent and refuses unrelated clubs or invalid money', () => {
    const { state, id } = setup();
    const action = { type: 'shortlist' as const, playerId: id };
    const next = applyMarketAction(state, action, 'same-command');
    expect(applyMarketAction(next, action, 'same-command')).toBe(next);
    expect(() => applyMarketAction(state, { type: 'release', playerId: id }, 'release')).toThrow();
    expect(() => bid(state, id, 'transfer', { feeEur: NaN })).toThrow();
    expect(() => bid(state, id, 'transfer', { monthlyWageEur: -1 })).toThrow();
    expect(state.market!.offers).toHaveLength(0);
  });

  it('accounts for installments and pays each once', () => {
    const { state, id } = setup();
    let next = advance(bid(state, id, 'transfer', { installments: 3 }));
    const payments = next.market!.payments.filter(p => p.fromClubId === state.playerClubId);
    expect(payments).toHaveLength(3);
    const fee = next.market!.offers[0].terms.feeEur;
    expect(payments.reduce((s, p) => s + p.amountEur, 0) + Math.ceil(fee / 4)).toBe(fee);
    next = advanceMarketTo(next, payments[2].dueDate);
    expect(next.market!.payments.filter(p => p.fromClubId === state.playerClubId).every(p => p.paid)).toBe(true);
    const logLength = next.financeLog.length;
    expect(advanceMarketTo(next, next.season.currentDate).financeLog).toHaveLength(logLength);
    expect(validateCareerState(next).errors).toEqual([]);
  });

  it('splits loan wages and restores ownership on return', () => {
    const { state, id, seller } = setup();
    const salary = state.market!.contracts[id].monthlyWageEur;
    const before = monthlyPayroll(state, state.playerClubId);
    let next = advance(bid(state, id, 'loan', { loanMonths: 1, wageSharePercent: 50 }));
    expect(next.market!.contracts[id].clubId).toBe(seller);
    expect(monthlyPayroll(next, state.playerClubId)).toBe(before + Math.round(salary * .5));
    const loan = next.market!.loans.find(l => l.playerId === id)!;
    expect(loan).toBeDefined();
    next = advanceMarketTo(next, loan.endDate);
    expect(next.market!.loans).toHaveLength(0);
    expect(own(next).squad).not.toContain(id);
    expect(next.world.clubs.find(c => c.id === seller)!.squad).toContain(id);
    expect(validateCareerState(next).errors).toEqual([]);
  });

  it('exercises a loan option through player negotiation', () => {
    const { state, id } = setup();
    let next = advance(bid(state, id, 'loan', { optionFeeEur: 90_000 }));
    const loan = next.market!.loans[0];
    next = applyMarketAction(next, { type: 'exerciseOption', loanId: loan.id, terms: { ...defaultTerms(next, id), role: 'key' } }, 'option');
    next = advance(next, 2);
    expect(next.market!.contracts[id].clubId).toBe(state.playerClubId);
    expect(next.market!.loans).toHaveLength(0);
    expect(own(next).squad.filter(p => p === id)).toHaveLength(1);
  });

  it('releases expired contracts and honors pre-contracts after expiration', () => {
    const { state, id, seller } = setup('2026-12-20');
    state.market!.contracts[id].endDate = '2026-12-31';
    let next = advance(bid(state, id, 'precontract'), 2);
    expect(next.market!.offers[0].status).toBe('agreed');
    next = advanceMarketTo(next, '2027-01-01');
    expect(next.market!.offers[0].status).toBe('completed');
    expect(next.market!.contracts[id].clubId).toBe(state.playerClubId);
    expect(next.market!.history.some(h => h.playerId === id && h.fromClubId === seller && h.toClubId === state.playerClubId)).toBe(true);
    expect(validateCareerState(next).errors).toEqual([]);
  });

  it('renews without shortening an existing contract and allows paid release', () => {
    const { state } = setup();
    const id = own(state).squad.find(id => state.world.players.find(p => p.id === id)!.position !== 'GOL')!;
    state.market!.contracts[id].endDate = '2030-12-31';
    let next = advance(bid(state, id, 'renewal', { years: 1 }), 2);
    expect(next.market!.contracts[id].endDate).toBe('2030-12-31');
    next = applyMarketAction(next, { type: 'release', playerId: id }, 'release');
    expect(next.market!.contracts[id]).toBeUndefined();
    expect(own(next).squad).not.toContain(id);
    expect(next.financeLog.some(t => t.type === 'termination' && t.amountEur < 0)).toBe(true);
    expect(validateCareerState(next).errors).toEqual([]);
  });

  it('retains statistics in their original competition after a move', () => {
    const { state, id, seller } = setup();
    const p = state.world.players.find(p => p.id === id)!;
    const comp = state.season.competitions.find(c => c.teams.includes(seller))!;
    const after = state.world.players.map(x => x.id === id ? { ...x, seasonStats: { ...x.seasonStats, goals: x.seasonStats.goals + 3 } } : x);
    state.market = recordMarketStats(state.market, state.season.year, comp.id, state.world.clubs, state.world.players, after);
    state.world.players = after;
    const next = advance(bid(state, id));
    expect(competitionStatPlayers(next, comp.id).find(x => x.id === id)!.seasonStats.goals).toBe(p.seasonStats.goals + 3);
  });

  it('clears departed lineup choices and rejects invalid match rosters', () => {
    const { state, id } = setup();
    const ids = own(state).squad.slice(0, 11);
    const lineup = { starters: ids, formation: '4-4-2' as const, captain: ids[0], penaltyTaker: ids[0], freeKickTaker: ids[0], slotAssignments: { a: ids[0], b: ids[1] } };
    const next = structuredClone(state);
    own(next).squad = own(next).squad.filter(x => x !== ids[0]);
    const clean = reconcileMarketLineup(lineup, next);
    expect(clean.starters).not.toContain(ids[0]);
    expect(clean.slotAssignments!.a).toBeNull();
    expect(clean.slotAssignments!.b).toBe(ids[1]);
    expect(() => startMatchDay(state, { playerLineup: { ...lineup, starters: [id, ...ids.slice(1)] }, playerTactics: { formation: '4-4-2', style: 'balanced' } })).toThrow('fora do clube');
  });

  it('validates malformed market data rather than accepting broken saves', () => {
    const { state } = setup();
    state.market!.contracts = null as unknown as NonNullable<CareerState['market']>['contracts'];
    expect(validateCareerState(state).valid).toBe(false);
  });

  it('processes the offseason and starts in January so winter recruitment is playable', () => {
    const { state } = setup('2026-12-15');
    state.season.state = 'finished';
    const next = startNewSeason(state);
    expect(next.season.currentDate).toBe('2027-01-01');
    expect(next.market!.lastProcessedDate).toBe('2027-01-01');
    expect(next.financeLog.some(t => t.type === 'wage')).toBe(true);
  });

  it('stops calendar advancement for a market response without skipping fixtures', () => {
    let state = createBrasileiraoCareer(91, { id: 't', name: 'X' }, 'palmeiras');
    const ownClub = own(state);
    const ids = pickAutoLineup(state.world.players.filter(p => ownClub.squad.includes(p.id)), '4-4-2').map(p => p.id);
    const target = state.world.players.find(p => !state.market!.contracts[p.id])!;
    state = bid(state, target.id, 'transfer', { monthlyWageEur: 1 });
    const result = advanceCalendar(state, { playerLineup: { starters: ids, formation: '4-4-2', captain: ids[0], penaltyTaker: ids[0], freeKickTaker: ids[0] }, playerTactics: { formation: '4-4-2', style: 'balanced' } });
    expect(result.nextState.market!.offers[0].status).toBe('player_counter');
    expect(result.nextState.season.currentDate).toBe(addDays(state.season.currentDate, 1));
  });
});


describe('market across seasons', () => {
  it('keeps three seasons playable, solvent, serializable and active for CPU clubs', () => {
    let state = createBrasileiraoCareer(11, { id: 't', name: 'Long career' }, 'palmeiras');
    for (const c of Object.values(state.market!.contracts)) if (c.clubId === state.playerClubId) c.endDate = '2035-12-31';
    for (let year = 0; year < 3; year++) {
      let steps = 0;
      while (state.season.state !== 'finished') {
        if (++steps > 200) throw new Error('Calendar failed to finish');
        for (const o of state.market!.offers.filter(o => o.fromClubId === state.playerClubId && o.toClubId !== state.playerClubId && o.status === 'club_pending'))
          state = applyMarketAction(state, { type: 'respond', offerId: o.id, decision: 'reject' }, 'reject-' + o.id);
        const ids = pickAutoLineup(state.world.players.filter(p => own(state).squad.includes(p.id)), '4-4-2').map(p => p.id);
        state = advanceRound(state, { playerTactics: { formation: '4-4-2', style: 'balanced' },
          playerLineup: { starters: ids, formation: '4-4-2', captain: ids[0], penaltyTaker: ids[0], freeKickTaker: ids[0] } });
      }
      expect(validateCareerState(state).errors).toEqual([]);
      state = startNewSeason(state);
      expect(validateCareerState(state).errors).toEqual([]);
      expect(state.world.clubs.every(c => c.budget >= 0 && c.squad.length >= 11)).toBe(true);
      expect(Object.values(state.market!.finances).filter(f => f.arrearsEur === 0).length).toBeGreaterThanOrEqual(30);
      state = importCareerFromJSON(exportCareerToJSON(state));
    }
    expect(state.market!.history.filter(h => h.kind === 'transfer' || h.kind === 'loan').length).toBeGreaterThan(0);
  }, 60000);
});


describe('market conflicts and liabilities', () => {
  it('chooses one of competing offers and cancels the loser', () => {
    const { state, id } = setup();
    let next = bid(state, id);
    const rival = next.world.clubs.find(c => c.id !== next.playerClubId && c.id !== next.market!.contracts[id].clubId)!;
    next.market!.finances[rival.id].transferLimitEur = 10_000_000;
    rival.budget = 20_000_000;
    const ownId = next.playerClubId;
    next = bid({ ...next, playerClubId: rival.id }, id, 'transfer', { monthlyWageEur: 50_000 });
    next = { ...next, playerClubId: ownId };
    next = advance(next);
    const offers = next.market!.offers.filter(o => o.playerId === id);
    expect(offers.filter(o => o.status === 'completed')).toHaveLength(1);
    expect(offers.filter(o => o.status === 'cancelled')).toHaveLength(1);
    expect(next.market!.contracts[id].clubId).toBe(rival.id);
    expect(validateCareerState(next).errors).toEqual([]);
  });

  it('splits a sell-on payment without creating or losing transfer money', () => {
    const { state, id, seller } = setup();
    const beneficiary = state.world.clubs.find(c => ![seller, state.playerClubId].includes(c.id))!;
    state.market!.sellOns.push({ playerId: id, sellingClubId: seller, beneficiaryClubId: beneficiary.id, percent: 20 });
    const beforeSeller = state.world.clubs.find(c => c.id === seller)!.budget;
    const beforeBeneficiary = beneficiary.budget;
    const next = advance(bid(state, id, 'transfer', { installments: 3 }));
    const fee = next.market!.offers[0].terms.feeEur;
    expect(next.world.clubs.find(c => c.id === beneficiary.id)!.budget - beforeBeneficiary).toBe(Math.floor(fee * .2));
    expect(next.world.clubs.find(c => c.id === seller)!.budget - beforeSeller).toBe(Math.ceil(fee / 4) - Math.floor(fee * .2));
    expect(validateCareerState(next).errors).toEqual([]);
  });

  it('expires unanswered offers and rejects invalid loan dates', () => {
    const { state, id } = setup();
    let next = advance(bid(state, id, 'transfer', { feeEur: 65_000 }), 1);
    next = advanceMarketTo(next, next.market!.offers[0].expiresDate);
    expect(next.market!.offers[0].status).toBe('expired');
    expect(marketBudget(next).committed).toBe(0);
    state.market!.contracts[id].endDate = addDays(state.season.currentDate, 10);
    expect(() => bid(state, id, 'loan', { loanMonths: 6 })).toThrow('ultrapassa');
  });
});
