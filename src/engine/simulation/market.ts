import { generateAcademyIntake } from '../generation/academy';
import { addDays, toEpochDay } from '../generation/calendar';
import { deriveSeed, mulberry32 } from '../rng';
import type { CareerState } from '../types/career';
import type { Player, PlayerSeasonStats } from '../types/player';
import type { Lineup } from '../types/tactics';
import type { DealKind, MarketAction, MarketState, SquadRole, TransferOffer, TransferTerms } from '../types/market';

export const ROLE_LABELS: Record<SquadRole, string> = { key: 'Referência', starter: 'Titular', rotation: 'Rotação', prospect: 'Promessa' };
export const STATUS_LABELS = {
  club_pending: 'Aguardando clube', club_counter: 'Contraproposta do clube', player_pending: 'Aguardando jogador',
  player_counter: 'Contraproposta do jogador', agreed: 'Chegada agendada', completed: 'Concluída',
  rejected: 'Recusada', withdrawn: 'Retirada', expired: 'Expirada', cancelled: 'Cancelada',
};
const ACTIVE = new Set(['club_pending', 'club_counter', 'player_pending', 'player_counter', 'agreed']);
const ZERO_STATS: PlayerSeasonStats = { appearances: 0, goals: 0, assists: 0, yellowCards: 0, redCards: 0, saves: 0, minutesPlayed: 0 };
const STAT_KEYS = Object.keys(ZERO_STATS) as (keyof PlayerSeasonStats)[];
const ROLES: SquadRole[] = ['prospect', 'rotation', 'starter', 'key'];
const finiteMoney = (n: number) => Number.isSafeInteger(n) && n >= 0 && n <= 1_000_000_000;
const daysUntil = (from: string, to: string) => toEpochDay(to) - toEpochDay(from);

function market(state: CareerState): MarketState {
  if (!state.market) throw new Error('Mercado não inicializado.');
  return state.market;
}
function player(state: CareerState, id: string): Player {
  const value = state.world.players.find(p => p.id === id);
  if (!value) throw new Error('Jogador não encontrado.');
  return value;
}
function club(state: CareerState, id: string) {
  const value = state.world.clubs.find(c => c.id === id);
  if (!value) throw new Error('Clube não encontrado.');
  return value;
}
function nextId(m: MarketState) { return 'market-' + m.nextId++; }
function notify(state: CareerState, message: string) {
  const m = market(state);
  m.notifications.push({ id: nextId(m), date: state.season.currentDate, message, read: false });
  m.notifications = m.notifications.slice(-150);
}
function draft(state: CareerState): CareerState {
  return { ...state, market: structuredClone(market(state)), world: {
    clubs: state.world.clubs.map(c => ({ ...c, squad: [...c.squad], academySquad: [...(c.academySquad ?? [])] })),
    players: state.world.players.map(p => ({ ...p })),
  }, financeLog: [...state.financeLog], season: { ...state.season } };
}

/** Simulated contracts, not real-world salary data. Same generator for new and migrated careers. */
export function initializeMarket(state: CareerState): CareerState {
  if (state.market) return state;
  const date = state.season.currentDate;
  const m: MarketState = {
    version: 1, lastProcessedDate: date, nextId: 1, contracts: {}, listings: {}, offers: [], loans: [],
    shortlist: [], scouting: {}, finances: {}, payments: [], sellOns: [], history: [], notifications: [],
    processedCommands: [], statSpells: [],
    rules: { windows: [{ start: '01-01', end: '03-31' }, { start: '07-01', end: '08-31' }], minSquad: 18, maxSquad: Math.max(40, ...state.world.clubs.map(c => c.squad.length + 5)), precontractDays: 180 },
  };
  const byId = new Map(state.world.players.map(p => [p.id, p]));
  for (const c of state.world.clubs) {
    const weight = c.squad.reduce((sum, id) => sum + Math.pow((byId.get(id)?.strength ?? 40) / 50, 3), 0);
    const payroll = Math.max(12_000, Math.round(c.budget * .018));
    for (const id of [...c.squad, ...(c.academySquad ?? [])]) {
      const p = byId.get(id);
      if (!p) continue;
      const youth = !c.squad.includes(id);
      const rng = mulberry32(deriveSeed(state.seed, 'contract:' + id + ':' + state.season.year));
      const years = p.age > 33 ? 1 : 1 + Math.floor(rng() * 4);
      m.contracts[id] = { playerId: id, clubId: c.id, startDate: date,
        endDate: (state.season.year + years) + '-12-31',
        monthlyWageEur: youth ? 150 : Math.max(250, Math.round(payroll * Math.pow(p.strength / 50, 3) / Math.max(1, weight))),
        role: youth || p.age < 20 ? 'prospect' : p.strength >= 75 ? 'key' : p.strength >= 65 ? 'starter' : 'rotation', youth };
      if (!youth) {
        const competition = state.season.competitions.find(comp => comp.teams.includes(c.id));
        if (competition) m.statSpells.push({ year: state.season.year, competitionId: competition.id, clubId: c.id, playerId: id, stats: { ...p.seasonStats } });
      }
    }
    const totalWages = Object.values(m.contracts).filter(x => x.clubId === c.id).reduce((sum, x) => sum + x.monthlyWageEur, 0);
    m.finances[c.id] = { transferLimitEur: Math.round(c.budget * .6), wageLimitEur: Math.round(totalWages * 1.4),
      commercialIncomeEur: Math.round(totalWages * 1.05), arrearsEur: 0 };
  }
  const freeAgents = Array.from({ length: 5 }, (_, i) => generateAcademyIntake(state.seed, { id: 'free-agent-' + i, reputation: 60 }, state.season.year)).flat().map((p, i) => ({
    ...p, age: 21 + i % 11, birthYear: state.season.year - (21 + i % 11), condition: 100, marketValue: Math.round(Math.pow(p.strength / 50, 4) * 150_000),
  })).filter(p => !byId.has(p.id));
  return { ...state, world: { ...state.world, players: [...state.world.players, ...freeAgents] }, market: m };
}

export function isWindowOpen(state: CareerState, date = state.season.currentDate): boolean {
  const md = date.slice(5);
  return market(state).rules.windows.some(w => md >= w.start && md <= w.end);
}
export function nextArrivalDate(state: CareerState, date = state.season.currentDate): string {
  if (isWindowOpen(state, date)) return date;
  const year = Number(date.slice(0, 4));
  const dates = market(state).rules.windows.flatMap(w => [year + '-' + w.start, (year + 1) + '-' + w.start]).sort();
  const next = dates.find(d => d >= date);
  if (!next) throw new Error('Nenhuma janela configurada.');
  return next;
}
export function monthlyPayroll(state: CareerState, clubId: string): number {
  const m = market(state);
  let total = 0;
  for (const c of Object.values(m.contracts)) {
    const loan = m.loans.find(l => l.playerId === c.playerId);
    if (c.clubId === clubId) total += c.monthlyWageEur - (loan ? Math.round(c.monthlyWageEur * loan.wageSharePercent / 100) : 0);
    if (loan?.borrowingClubId === clubId) total += Math.round(c.monthlyWageEur * loan.wageSharePercent / 100);
  }
  return total;
}
function wageDelta(state: CareerState, offer: TransferOffer): number {
  const old = market(state).contracts[offer.playerId];
  if (offer.kind === 'loan') return Math.round((old?.monthlyWageEur ?? offer.terms.monthlyWageEur) * offer.terms.wageSharePercent / 100);
  const loan = market(state).loans.find(l => l.playerId === offer.playerId && l.borrowingClubId === offer.toClubId);
  const current = old?.clubId === offer.toClubId ? old.monthlyWageEur : loan && old ? Math.round(old.monthlyWageEur * loan.wageSharePercent / 100) : 0;
  return Math.max(0, offer.terms.monthlyWageEur - current);
}
export function marketBudget(state: CareerState, clubId = state.playerClubId, excludingOffer?: string) {
  const m = market(state);
  const cash = club(state, clubId).budget;
  const f = m.finances[clubId];
  const reserved = m.offers.filter(o => o.toClubId === clubId && o.status === 'agreed' && o.id !== excludingOffer);
  const committed = reserved.reduce((s, o) => s + o.terms.feeEur + o.terms.signingBonusEur, 0);
  const returningWages = m.loans.filter(l => l.parentClubId === clubId).reduce((sum, l) => sum + Math.round((m.contracts[l.playerId]?.monthlyWageEur ?? 0) * l.wageSharePercent / 100), 0);
  const futurePayments = m.payments.filter(p => !p.paid && p.fromClubId === clubId).reduce((s, p) => s + p.amountEur, 0);
  return { cash, committed: committed + futurePayments, payroll: monthlyPayroll(state, clubId),
    available: Math.max(0, Math.min(cash - committed - futurePayments - f.arrearsEur, f.transferLimitEur - committed)),
    wageHeadroom: Math.max(0, f.wageLimitEur - monthlyPayroll(state, clubId) - returningWages - reserved.reduce((s, o) => s + wageDelta(state, o), 0)),
    wageLimit: f.wageLimitEur, arrears: f.arrearsEur };
}
export function askingPrice(state: CareerState, playerId: string, kind: DealKind = 'transfer'): number {
  const p = player(state, playerId), m = market(state), c = m.contracts[playerId];
  if (!c || kind === 'renewal' || kind === 'precontract') return 0;
  if (kind === 'loan') return Math.round(p.marketValue * .04);
  const listing = m.listings[playerId];
  if (listing?.status === 'transfer') return listing.askingPriceEur;
  const remaining = daysUntil(state.season.currentDate, c.endDate);
  const factor = remaining < 180 ? .65 : remaining < 365 ? .9 : 1.15;
  const financialPressure = m.finances[c.clubId].arrearsEur > 0 ? .75 : 1;
  return Math.round(p.marketValue * factor * (c.role === 'key' ? 1.2 : 1) * financialPressure);
}
export function expectedWage(state: CareerState, playerId: string): number {
  const p = player(state, playerId);
  return Math.max(300, Math.round((market(state).contracts[playerId]?.monthlyWageEur ?? Math.max(300, p.marketValue * .0015)) * 1.1));
}
export function defaultTerms(state: CareerState, playerId: string, kind: DealKind = 'transfer'): TransferTerms {
  return { feeEur: askingPrice(state, playerId, kind), monthlyWageEur: expectedWage(state, playerId),
    years: player(state, playerId).age > 33 ? 1 : 3, signingBonusEur: expectedWage(state, playerId),
    role: player(state, playerId).age < 21 ? 'prospect' : 'rotation', installments: 0, sellOnPercent: 0,
    loanMonths: 6, wageSharePercent: 100, optionFeeEur: null };
}
export function transferInterest(state: CareerState, playerId: string): string {
  const owner = market(state).contracts[playerId]?.clubId;
  if (!owner) return 'Aberto a propostas';
  const gap = club(state, owner).reputation - club(state, state.playerClubId).reputation;
  return gap > 30 ? 'Prefere um clube de maior reputação' : gap > 10 ? 'Exige uma melhoria salarial significativa' : 'Disposto a negociar salário e papel no elenco';
}
export function releaseCompensation(state: CareerState, playerId: string): number {
  const c = market(state).contracts[playerId];
  return c ? Math.round(Math.max(0, daysUntil(state.season.currentDate, c.endDate)) / 30 * c.monthlyWageEur * .5) : 0;
}
function validateTerms(t: TransferTerms) {
  if (![t.feeEur, t.monthlyWageEur, t.signingBonusEur].every(finiteMoney) || t.monthlyWageEur < 1) throw new Error('Valores financeiros inválidos.');
  if (!Number.isInteger(t.years) || t.years < 1 || t.years > 5 || !ROLES.includes(t.role)) throw new Error('Contrato inválido.');
  if (!Number.isInteger(t.installments) || t.installments < 0 || t.installments > 3 ||
      !Number.isInteger(t.sellOnPercent) || t.sellOnPercent < 0 || t.sellOnPercent > 20 ||
      !Number.isInteger(t.loanMonths) || t.loanMonths < 1 || t.loanMonths > 12 ||
      !Number.isInteger(t.wageSharePercent) || t.wageSharePercent < 0 || t.wageSharePercent > 100 ||
      (t.optionFeeEur !== null && !finiteMoney(t.optionFeeEur))) throw new Error('Cláusulas inválidas.');
}
function canDepart(state: CareerState, playerId: string, clubId: string): boolean {
  const c = club(state, clubId), p = player(state, playerId);
  return c.squad.length > market(state).rules.minSquad &&
    (p.position !== 'GOL' || c.squad.filter(id => player(state, id).position === 'GOL').length > 2);
}
function validateDeal(state: CareerState, o: TransferOffer, financial = false) {
  validateTerms(o.terms);
  const m = market(state), c = m.contracts[o.playerId], p = player(state, o.playerId);
  const buyer = club(state, o.toClubId);
  if (p.retired) throw new Error('Jogador aposentado.');
  if (!['transfer', 'loan', 'renewal', 'precontract'].includes(o.kind)) throw new Error('Tipo de negociação inválido.');
  if (c?.youth) throw new Error('Promova o jogador da base antes de negociar.');
  const expiredPrecontract = o.kind === 'precontract' && o.status === 'agreed' && !c;
  if (!expiredPrecontract && (c?.clubId ?? null) !== o.fromClubId) throw new Error('O vínculo do jogador mudou.');
  if (o.kind === 'renewal') {
    if (!c || c.clubId !== o.toClubId) throw new Error('O jogador não pertence a este clube.');
  } else {
    if (o.fromClubId === o.toClubId) throw new Error('O jogador já pertence ao clube.');
    const reservedSlots = m.offers.filter(other => other.id !== o.id && other.toClubId === buyer.id && other.status === 'agreed' && other.kind !== 'renewal').length;
    const returningLoans = m.loans.filter(l => l.parentClubId === buyer.id).length;
    if (!buyer.squad.includes(p.id) && buyer.squad.length + returningLoans + reservedSlots >= m.rules.maxSquad) throw new Error('Limite de elenco atingido, incluindo chegadas e retornos.');
  }
  const loan = m.loans.find(l => l.playerId === p.id);
  if (loan && !(o.kind === 'transfer' && loan.borrowingClubId === o.toClubId && loan.optionFeeEur !== null && o.terms.feeEur === loan.optionFeeEur))
    throw new Error('Jogador já emprestado.');
  if (o.kind === 'precontract' && !expiredPrecontract && (!c || daysUntil(state.season.currentDate, c.endDate) > m.rules.precontractDays))
    throw new Error('Pré-contrato disponível apenas nos últimos seis meses.');
  if ((o.kind === 'renewal' || o.kind === 'precontract' || !c) && o.terms.feeEur !== 0) throw new Error('Este acordo não tem taxa de transferência.');
  if (o.kind === 'loan') {
    if (!c || daysUntil(state.season.currentDate, c.endDate) < o.terms.loanMonths * 30 + daysUntil(state.season.currentDate, nextArrivalDate(state)))
      throw new Error('O empréstimo ultrapassa o contrato atual.');
    if (o.terms.installments || o.terms.sellOnPercent) throw new Error('Empréstimos não aceitam parcelas ou percentual de venda.');
  }
  if (o.kind !== 'renewal' && o.fromClubId && !loan && o.kind !== 'precontract' && !canDepart(state, p.id, o.fromClubId))
    throw new Error('O clube precisa manter pelo menos 18 jogadores e dois goleiros.');
  if (m.offers.some(other => other.id !== o.id && other.playerId === o.playerId && other.status === 'agreed'))
    throw new Error('O jogador já tem um acordo confirmado.');
  if (financial) {
    const b = marketBudget(state, o.toClubId, o.id);
    if (o.terms.feeEur + o.terms.signingBonusEur > b.available) throw new Error('Orçamento insuficiente para o custo garantido.');
    if (wageDelta(state, o) > b.wageHeadroom) throw new Error('Limite salarial insuficiente.');
  }
}
function logMoney(state: CareerState, clubId: string, amount: number, type: 'transfer' | 'wage' | 'commercial' | 'bonus' | 'loan' | 'termination' | 'installment', description: string) {
  const c = club(state, clubId);
  if (c.budget + amount < 0) throw new Error('Caixa insuficiente.');
  c.budget += amount;
  if (clubId === state.playerClubId) state.financeLog.push({ date: state.season.currentDate, type, amountEur: amount, balanceAfterEur: c.budget, description });
}
function recordHistory(state: CareerState, playerId: string, fromClubId: string | null, toClubId: string | null, kind: string, feeEur = 0) {
  const m = market(state);
  m.history.push({ id: nextId(m), date: state.season.currentDate, playerId, fromClubId, toClubId, kind, feeEur });
  if (fromClubId === state.playerClubId || toClubId === state.playerClubId) notify(state, player(state, playerId).name + ': ' + kind + '.');
}
function cancelRivals(state: CareerState, offer: TransferOffer) {
  for (const other of market(state).offers) if (other.id !== offer.id && other.playerId === offer.playerId && ACTIVE.has(other.status)) {
    other.status = 'cancelled'; other.message = 'O jogador fechou outro acordo.';
    if (other.toClubId === state.playerClubId || other.fromClubId === state.playerClubId) notify(state, player(state, other.playerId).name + ': ' + other.message);
  }
}
function agree(state: CareerState, o: TransferOffer) {
  validateDeal(state, o, true);
  o.status = 'agreed';
  const c = market(state).contracts[o.playerId];
  o.arrivalDate = o.kind === 'renewal' || !c ? state.season.currentDate :
    o.kind === 'precontract' ? nextArrivalDate(state, addDays(c.endDate, 1)) : nextArrivalDate(state);
  o.message = 'Acordo confirmado. Chegada: ' + o.arrivalDate + '.';
  cancelRivals(state, o);
  if (o.toClubId === state.playerClubId || o.fromClubId === state.playerClubId) notify(state, player(state, o.playerId).name + ': ' + o.message);
}
function complete(state: CareerState, o: TransferOffer) {
  const m = market(state);
  try { validateDeal(state, o, true); } catch (error) {
    o.status = 'cancelled'; o.message = error instanceof Error ? error.message : String(error);
    if (o.toClubId === state.playerClubId || o.fromClubId === state.playerClubId) notify(state, o.message);
    return;
  }
  const p = player(state, o.playerId), t = o.terms, old = m.contracts[p.id];
  const buyer = club(state, o.toClubId), seller = o.fromClubId ? club(state, o.fromClubId) : null;
  const parts = t.installments + 1, upfront = Math.ceil(t.feeEur / parts);
  logMoney(state, buyer.id, -upfront, o.kind === 'loan' ? 'loan' : 'transfer', 'Contratação: ' + p.name);
  if (seller && upfront) logMoney(state, seller.id, upfront, o.kind === 'loan' ? 'loan' : 'transfer', 'Saída: ' + p.name);
  if (t.signingBonusEur) logMoney(state, buyer.id, -t.signingBonusEur, 'bonus', 'Luvas: ' + p.name);
  m.finances[buyer.id].transferLimitEur = Math.max(0, m.finances[buyer.id].transferLimitEur - t.feeEur - t.signingBonusEur);
  if (seller) {
    m.finances[seller.id].transferLimitEur += Math.round(t.feeEur * .8);
    let remaining = t.feeEur - upfront;
    for (let n = 1; n <= t.installments; n++) {
      const amountEur = Math.ceil(remaining / (t.installments - n + 1)); remaining -= amountEur;
      m.payments.push({ id: nextId(m), fromClubId: buyer.id, toClubId: seller.id, amountEur, dueDate: addDays(state.season.currentDate, n * 30), paid: false });
    }
    if (o.kind === 'transfer') {
      for (const clause of m.sellOns.filter(s => s.playerId === p.id && s.sellingClubId === seller.id)) {
        const share = Math.floor(t.feeEur * clause.percent / 100);
        if (share) {
          logMoney(state, seller.id, -share, 'transfer', 'Percentual de venda: ' + p.name);
          logMoney(state, clause.beneficiaryClubId, share, 'transfer', 'Percentual de venda: ' + p.name);
        }
      }
      m.sellOns = m.sellOns.filter(s => s.playerId !== p.id);
      if (t.sellOnPercent) m.sellOns.push({ playerId: p.id, beneficiaryClubId: seller.id, sellingClubId: buyer.id, percent: t.sellOnPercent });
    }
  }
  if (o.kind !== 'renewal') {
    for (const c of state.world.clubs) c.squad = c.squad.filter(id => id !== p.id);
    buyer.squad.push(p.id);
  }
  if (o.kind === 'loan' && old) {
    m.loans.push({ id: nextId(m), playerId: p.id, parentClubId: old.clubId, borrowingClubId: buyer.id,
      startDate: state.season.currentDate, endDate: addDays(state.season.currentDate, t.loanMonths * 30),
      wageSharePercent: t.wageSharePercent, optionFeeEur: t.optionFeeEur });
  } else {
    m.loans = m.loans.filter(l => l.playerId !== p.id);
    m.contracts[p.id] = { playerId: p.id, clubId: buyer.id, startDate: state.season.currentDate,
      endDate: o.kind === 'renewal' && old && old.endDate > (Number(state.season.currentDate.slice(0, 4)) + t.years) + '-12-31' ? old.endDate : (Number(state.season.currentDate.slice(0, 4)) + t.years) + '-12-31',
      monthlyWageEur: t.monthlyWageEur, role: t.role, youth: false };
  }
  delete m.listings[p.id];
  p.morale = Math.min(100, p.morale + 5);
  o.status = 'completed'; o.message = 'Acordo concluído.';
  recordHistory(state, p.id, seller?.id ?? null, buyer.id, o.kind, t.feeEur);
}
function respondClub(state: CareerState, o: TransferOffer) {
  try { validateDeal(state, o); } catch (error) {
    o.status = 'rejected'; o.message = error instanceof Error ? error.message : String(error); return;
  }
  const m = market(state);
  if (m.listings[o.playerId]?.status === 'unavailable') { o.status = 'rejected'; o.message = 'O clube não quer negociar.'; return; }
  const price = askingPrice(state, o.playerId, o.kind);
  if (o.terms.feeEur < price * .9) {
    if (o.revisions.length >= 5 || o.terms.feeEur < price * .4) { o.status = 'rejected'; o.message = 'Proposta muito abaixo da avaliação do clube.'; return; }
    o.status = 'club_counter'; o.terms.feeEur = price; o.message = 'O clube solicita uma taxa maior.';
  } else {
    o.status = 'player_pending'; o.message = 'Clube aceitou. Negociando com o jogador.'; o.responseDate = addDays(state.season.currentDate, 1);
  }
}
function respondPlayer(state: CareerState, o: TransferOffer) {
  const c = market(state).contracts[o.playerId];
  const reputationGap = c ? club(state, c.clubId).reputation - club(state, o.toClubId).reputation : 0;
  if (reputationGap > 30 && o.kind !== 'loan') { o.status = 'rejected'; o.message = 'O jogador procura um clube de maior reputação.'; return; }
  const requiredWage = Math.round(expectedWage(state, o.playerId) * (reputationGap > 10 ? 1.2 : 1));
  const requiredRole = c?.role ?? 'rotation';
  const roleTooLow = o.kind !== 'loan' && ROLES.indexOf(o.terms.role) < ROLES.indexOf(requiredRole);
  if (o.kind !== 'loan' && (o.terms.monthlyWageEur < requiredWage || roleTooLow)) {
    if (o.revisions.length >= 5) { o.status = 'rejected'; o.message = 'O jogador encerrou as conversas.'; return; }
    o.status = 'player_counter'; o.terms.monthlyWageEur = Math.max(o.terms.monthlyWageEur, requiredWage);
    if (roleTooLow) o.terms.role = requiredRole;
    o.message = 'O jogador pede salário e papel compatíveis com sua expectativa.';
  } else {
    try { agree(state, o); } catch (error) { o.status = 'rejected'; o.message = error instanceof Error ? error.message : String(error); }
  }
}
function createOffer(state: CareerState, toClubId: string, playerId: string, kind: DealKind, terms: TransferTerms): TransferOffer {
  const m = market(state), c = m.contracts[playerId];
  if (m.offers.some(o => o.playerId === playerId && o.toClubId === toClubId && ACTIVE.has(o.status))) throw new Error('Já existe negociação ativa para este jogador.');
  const o: TransferOffer = { id: nextId(m), playerId, fromClubId: c?.clubId ?? null, toClubId, kind,
    terms: { ...terms }, status: !c || kind === 'renewal' || kind === 'precontract' ? 'player_pending' : 'club_pending',
    createdDate: state.season.currentDate, responseDate: addDays(state.season.currentDate, 1), expiresDate: addDays(state.season.currentDate, 10),
    message: 'Proposta enviada.', revisions: [] };
  validateDeal(state, o, true);
  m.offers.push(o);
  return o;
}

/** Every action is transactional; throwing leaves the incoming state untouched. */
export function applyMarketAction(input: CareerState, action: MarketAction, commandId: string): CareerState {
  const state = draft(input), m = market(state), own = state.playerClubId;
  if (m.processedCommands.includes(commandId)) return input;
  if (action.type === 'offer') createOffer(state, own, action.playerId, action.kind, action.terms);
  else if (action.type === 'respond') {
    const o = m.offers.find(x => x.id === action.offerId);
    if (!o || !ACTIVE.has(o.status)) throw new Error('Negociação não está mais ativa.');
    const buyer = o.toClubId === own, seller = o.fromClubId === own;
    if (!buyer && !seller) throw new Error('Negociação de outro clube.');
    if (action.decision === 'withdraw') {
      if (!buyer || o.status === 'agreed') throw new Error('Acordo confirmado não pode ser retirado.');
      o.status = 'withdrawn'; o.message = 'Proposta retirada.';
    } else if (action.decision === 'reject') {
      if (o.status === 'agreed' || !(buyer && ['club_counter', 'player_counter'].includes(o.status) || seller && o.status === 'club_pending')) throw new Error('Não há resposta pendente.');
      o.status = 'rejected'; o.message = 'Proposta recusada.';
    } else {
      if (seller && !buyer && o.status === 'club_pending') {
        if (action.terms) { validateTerms(action.terms); o.terms = { ...action.terms }; o.status = 'club_counter'; o.responseDate = addDays(state.season.currentDate, 1); }
        else { validateDeal(state, o, true); o.status = 'player_pending'; o.responseDate = addDays(state.season.currentDate, 1); }
      } else if (buyer && ['club_counter', 'player_counter'].includes(o.status)) {
        const stage = o.status;
        if (action.terms) { validateTerms(action.terms); o.terms = { ...action.terms }; }
        validateDeal(state, o, true);
        o.status = stage === 'club_counter' ? 'club_pending' : 'player_pending';
        o.responseDate = addDays(state.season.currentDate, 1);
      } else throw new Error('Não há contraproposta para aceitar.');
      o.revisions.push({ date: state.season.currentDate, terms: { ...o.terms }, message: 'Termos respondidos.' });
      o.expiresDate = addDays(state.season.currentDate, 7);
    }
  } else if (action.type === 'list') {
    if (m.contracts[action.playerId]?.clubId !== own || m.contracts[action.playerId]?.youth) throw new Error('Jogador fora do elenco profissional.');
    if (!finiteMoney(action.askingPriceEur) || !['transfer', 'loan', 'unavailable', 'none'].includes(action.status)) throw new Error('Disponibilidade inválida.');
    if (action.status === 'none') delete m.listings[action.playerId];
    else m.listings[action.playerId] = { status: action.status, askingPriceEur: action.askingPriceEur };
  } else if (action.type === 'shortlist') {
    player(state, action.playerId);
    m.shortlist = m.shortlist.includes(action.playerId) ? m.shortlist.filter(id => id !== action.playerId) : [...m.shortlist, action.playerId];
  } else if (action.type === 'scout') {
    player(state, action.playerId);
    if (!m.scouting[action.playerId]) m.scouting[action.playerId] = { dueDate: addDays(state.season.currentDate, 3) };
  } else if (action.type === 'release') {
    const c = m.contracts[action.playerId];
    if (!c || c.clubId !== own || c.youth || m.loans.some(l => l.playerId === action.playerId) ||
        m.offers.some(o => o.playerId === action.playerId && o.status === 'agreed')) throw new Error('Este contrato não pode ser rescindido agora.');
    if (!canDepart(state, action.playerId, own)) throw new Error('Elenco insuficiente para liberar o jogador.');
    const cost = releaseCompensation(state, action.playerId);
    if (cost > marketBudget(state).available) throw new Error('Caixa insuficiente para indenização.');
    logMoney(state, own, -cost, 'termination', 'Rescisão: ' + player(state, action.playerId).name);
    m.finances[own].transferLimitEur = Math.max(0, m.finances[own].transferLimitEur - cost);
    club(state, own).squad = club(state, own).squad.filter(id => id !== action.playerId);
    delete m.contracts[action.playerId]; delete m.listings[action.playerId];
    for (const o of m.offers.filter(o => o.playerId === action.playerId && ACTIVE.has(o.status))) { o.status = 'cancelled'; o.message = 'Contrato rescindido.'; }
    recordHistory(state, action.playerId, own, null, 'Rescisão', cost);
  } else if (action.type === 'exerciseOption') {
    const loan = m.loans.find(l => l.id === action.loanId);
    if (!loan || loan.borrowingClubId !== own || loan.optionFeeEur === null) throw new Error('Opção indisponível.');
    const o = createOffer(state, own, loan.playerId, 'transfer', { ...action.terms, feeEur: loan.optionFeeEur });
    o.status = 'player_pending';
  } else if (action.type === 'readNotifications') {
    for (const n of m.notifications) n.read = true;
  } else throw new Error('Ação de mercado inválida.');
  m.processedCommands.push(commandId);
  return state;
}


function returnLoan(state: CareerState, loanId: string) {
  const m = market(state), loan = m.loans.find(l => l.id === loanId);
  if (!loan) return;
  const borrower = club(state, loan.borrowingClubId), parent = club(state, loan.parentClubId);
  borrower.squad = borrower.squad.filter(id => id !== loan.playerId);
  if (!parent.squad.includes(loan.playerId)) parent.squad.push(loan.playerId);
  m.loans = m.loans.filter(l => l.id !== loan.id);
  recordHistory(state, loan.playerId, borrower.id, parent.id, 'Retorno de empréstimo');
}
function settleFinances(state: CareerState) {
  const m = market(state);
  // Fixed commercial income does not increase when the manager raises wages.
  for (const c of state.world.clubs) {
    const f = m.finances[c.id];
    logMoney(state, c.id, f.commercialIncomeEur, 'commercial', 'Receitas comerciais mensais');
    const due = monthlyPayroll(state, c.id) + f.arrearsEur;
    const paid = Math.min(c.budget, due);
    logMoney(state, c.id, -paid, 'wage', 'Folha salarial mensal');
    f.arrearsEur = due - paid;
    if (f.arrearsEur && c.id === state.playerClubId) notify(state, 'Salários em atraso. Regularize o caixa para contratar.');
    for (const contract of Object.values(m.contracts).filter(x => x.clubId === c.id && !x.youth)) {
      const p = player(state, contract.playerId);
      if (f.arrearsEur) p.morale = Math.max(0, p.morale - 5);
      const comp = state.season.competitions.find(co => co.teams.includes(c.id));
      const fixtures = comp?.fixtures.flat().filter(f => f.result && f.date >= contract.startDate && [f.homeTeamId, f.awayTeamId].includes(c.id)) ?? [];
      const matches = fixtures.length;
      const appearances = fixtures.filter(f => (f.result?.minutesPlayedByPlayerId[p.id] ?? 0) > 0).length;
      if (daysUntil(contract.startDate, state.season.currentDate) > 60 && matches >= 6 &&
          ['key', 'starter'].includes(contract.role) && appearances / matches < .4 &&
          !m.loans.some(l => l.playerId === p.id)) {
        p.morale = Math.max(0, p.morale - 3);
        if (c.id === state.playerClubId) notify(state, p.name + ' quer mais oportunidades no time.');
      }
    }
  }
}
function cpuRecruitment(state: CareerState) {
  const m = market(state);
  if (!isWindowOpen(state)) return;
  const date = state.season.currentDate;
  const playersById = new Map(state.world.players.map(p => [p.id, p]));
  for (const c of state.world.clubs) {
    if (c.id === state.playerClubId || m.offers.some(o => o.toClubId === c.id && ACTIVE.has(o.status))) continue;
    if (m.history.filter(h => h.toClubId === c.id && h.date.slice(0, 7) === date.slice(0, 7) && ['transfer', 'loan'].includes(h.kind)).length >= 2) continue;
    const squad = c.squad.map(id => playersById.get(id)!).filter(Boolean);
    const counts = new Map<string, number>();
    for (const p of squad) counts.set(p.position, (counts.get(p.position) ?? 0) + 1);
    const b = marketBudget(state, c.id);
    if (b.available <= 0 || b.wageHeadroom <= 0) continue;
    for (const p of squad) if ((counts.get(p.position) ?? 0) > 3 && !m.listings[p.id] && canDepart(state, p.id, c.id)) {
      m.listings[p.id] = { status: p.age < 22 ? 'loan' : 'transfer', askingPriceEur: Math.round(p.marketValue * .85) };
    }
    const candidates = state.world.players.filter(p => {
      const contract = m.contracts[p.id];
      return !p.retired && !contract?.youth && contract?.clubId !== c.id && p.age <= 37 &&
        !m.loans.some(l => l.playerId === p.id) && m.listings[p.id]?.status !== 'unavailable' &&
        !m.offers.some(o => o.playerId === p.id && o.status === 'agreed') &&
        !m.history.some(h => h.playerId === p.id && daysUntil(h.date, date) < 60);
    }).map(p => {
      const current = squad.filter(s => s.position === p.position).sort((a, b) => b.strength - a.strength);
      const depthNeed = current.length < 2 ? 15 : 0;
      const noise = mulberry32(deriveSeed(state.seed, 'target:' + date + ':' + c.id + ':' + p.id))() * 4;
      return { p, score: depthNeed + p.strength - (current[1]?.strength ?? 35) + noise - p.marketValue / Math.max(1, b.available) * 3 };
    }).filter(x => x.score > 3).sort((a, b) => b.score - a.score || a.p.id.localeCompare(b.p.id)).slice(0, 25);
    for (const { p } of candidates) {
      const kind = m.listings[p.id]?.status === 'loan' ? 'loan' : 'transfer';
      const terms = defaultTerms(state, p.id, kind);
      terms.role = m.contracts[p.id]?.role ?? 'rotation';
      try {
        const o = createOffer(state, c.id, p.id, kind, terms);
        if (o.fromClubId === state.playerClubId) notify(state, c.shortName + ' enviou uma proposta por ' + p.name + '.');
        break;
      } catch { /* Try the next affordable, eligible target. */ }
    }
  }
}
function contractLifecycle(state: CareerState) {
  const m = market(state), date = state.season.currentDate;
  for (const loan of [...m.loans]) if (loan.endDate <= date) returnLoan(state, loan.id);
  // Retain retired records so historical matches and awards keep valid references.
  for (const p of state.world.players) if (!p.retired && p.age > 45) {
    const employer = m.contracts[p.id]?.clubId ?? null;
    const loan = m.loans.find(l => l.playerId === p.id);
    if (loan) returnLoan(state, loan.id);
    for (const c of state.world.clubs) { c.squad = c.squad.filter(id => id !== p.id); c.academySquad = (c.academySquad ?? []).filter(id => id !== p.id); }
    p.retired = true;
    delete m.contracts[p.id]; delete m.listings[p.id];
    for (const o of m.offers.filter(o => o.playerId === p.id && ACTIVE.has(o.status))) { o.status = 'cancelled'; o.message = 'Jogador aposentado.'; }
    recordHistory(state, p.id, employer, null, 'Aposentadoria');
  }
  const existingIds = new Set(state.world.players.map(p => p.id));
  for (const c of Object.values(m.contracts)) {
    if (!existingIds.has(c.playerId)) { delete m.contracts[c.playerId]; continue; }
    const remaining = daysUntil(date, c.endDate);
    const hasAgreement = m.offers.some(o => o.playerId === c.playerId && o.status === 'agreed');
    if ([180, 90, 30, 7].includes(remaining) && c.clubId === state.playerClubId)
      notify(state, player(state, c.playerId).name + ': contrato termina em ' + remaining + ' dias.');
    if (remaining <= 90 && remaining >= 0 && c.clubId !== state.playerClubId && !hasAgreement) {
      const p = player(state, c.playerId);
      if (c.youth) c.endDate = (Number(date.slice(0, 4)) + 2) + '-12-31';
      else if ((p.age < 34 || !canDepart(state, c.playerId, c.clubId)) && !m.offers.some(o => o.playerId === p.id && o.toClubId === c.clubId && ACTIVE.has(o.status))) {
        try { createOffer(state, c.clubId, p.id, 'renewal', { ...defaultTerms(state, p.id, 'renewal'), role: c.role }); }
        catch { /* Financial restrictions apply to CPU renewals too. */ }
      }
      else if (!m.listings[p.id]) m.listings[p.id] = { status: 'transfer', askingPriceEur: Math.round(p.marketValue * .6) };
    }
    if (remaining < 0) {
      for (const owner of state.world.clubs) {
        owner.squad = owner.squad.filter(id => id !== c.playerId);
        owner.academySquad = (owner.academySquad ?? []).filter(id => id !== c.playerId);
      }
      delete m.contracts[c.playerId]; delete m.listings[c.playerId];
      for (const o of m.offers.filter(o => o.playerId === c.playerId && ACTIVE.has(o.status) && !(o.kind === 'precontract' && o.status === 'agreed'))) { o.status = 'cancelled'; o.message = 'O contrato expirou. Negocie como jogador livre.'; }
      recordHistory(state, c.playerId, c.clubId, null, 'Fim de contrato');
    }
  }
}
function processDay(state: CareerState) {
  const m = market(state), date = state.season.currentDate;
  contractLifecycle(state);
  for (const payment of m.payments.filter(p => !p.paid && p.dueDate <= date)) {
    if (club(state, payment.fromClubId).budget >= payment.amountEur) {
      logMoney(state, payment.fromClubId, -payment.amountEur, 'installment', 'Parcela de transferência');
      logMoney(state, payment.toClubId, payment.amountEur, 'installment', 'Parcela de transferência');
      payment.paid = true;
    }
  }
  if (date.endsWith('-01')) {
    settleFinances(state);
    for (const p of state.world.players) {
      const anchor = Math.max(1_000, Math.pow(p.strength / 50, 4) * 300_000);
      const age = p.age < 24 ? 1.2 : p.age > 32 ? .7 : 1;
      const upside = 1 + Math.max(0, p.potential - p.strength) / 100;
      const form = 1 + Math.min(.15, p.seasonStats.goals / Math.max(1, p.seasonStats.appearances) * .1);
      if (!p.retired) p.marketValue = Math.round(p.marketValue * .97 + anchor * age * upside * form * .03);
    }
  }
  for (const [id, report] of Object.entries(m.scouting)) if (!report.report && report.dueDate <= date) {
    const p = player(state, id), growth = p.potential - p.strength;
    report.report = p.age > 30 ? 'Experiente; margem de evolução limitada.' : growth > 15 ? 'Boa margem de evolução estimada.' : growth > 5 ? 'Pode evoluir com minutos e treino.' : 'Próximo do nível máximo estimado.';
    notify(state, 'Relatório disponível: ' + p.name + '.');
  }
  if (m.rules.windows.some(w => w.start === date.slice(5))) notify(state, 'Janela de transferências aberta.');
  // Resolve responses and arrivals before expiring offers on the same date.
  const rankedOffers = [...m.offers].sort((a, b) => a.responseDate.localeCompare(b.responseDate) ||
    (b.terms.monthlyWageEur + club(state, b.toClubId).reputation * 100) - (a.terms.monthlyWageEur + club(state, a.toClubId).reputation * 100) || a.id.localeCompare(b.id));
  for (const o of rankedOffers) {
    const oldStatus = o.status;
    if (o.responseDate <= date && o.status === 'club_pending' && o.fromClubId !== state.playerClubId) respondClub(state, o);
    else if (o.responseDate <= date && o.status === 'club_counter' && o.toClubId !== state.playerClubId) {
      try { validateDeal(state, o, true); o.status = 'player_pending'; o.responseDate = addDays(date, 1); }
      catch { o.status = 'rejected'; o.message = 'O comprador não aceita os novos termos.'; }
    } else if (o.responseDate <= date && o.status === 'player_pending') respondPlayer(state, o);
    else if (o.responseDate <= date && o.status === 'player_counter' && o.toClubId !== state.playerClubId) {
      try { agree(state, o); } catch { o.status = 'rejected'; o.message = 'Exigências acima do orçamento.'; }
    }
    if (o.status === 'agreed' && o.arrivalDate && o.arrivalDate <= date) complete(state, o);
    if (ACTIVE.has(o.status) && o.status !== 'agreed' && o.expiresDate <= date) { o.status = 'expired'; o.message = 'O prazo da proposta terminou.'; }
    if (o.status !== oldStatus && (o.toClubId === state.playerClubId || o.fromClubId === state.playerClubId))
      notify(state, player(state, o.playerId).name + ': ' + o.message);
  }
  if (toEpochDay(date) % 7 === 0) cpuRecruitment(state);
  if (m.rules.windows.some(w => w.end === date.slice(5))) notify(state, 'Último dia da janela. Acordos ainda não concluídos terão chegada na próxima janela.');
  m.lastProcessedDate = date;
}

/** Processes every crossed day exactly once, including the offseason. */
export function advanceMarketTo(input: CareerState, targetDate: string, stopForDecision = false): CareerState {
  if (!input.market || input.market.lastProcessedDate >= targetDate) return input;
  const state = draft(input);
  let date = addDays(market(state).lastProcessedDate, 1);
  while (date <= targetDate) {
    state.season.currentDate = date;
    const oldNotifications = market(state).notifications.at(-1)?.id;
    processDay(state);
    if (stopForDecision && market(state).notifications.at(-1)?.id !== oldNotifications && marketNeedsAttention(state)) break;
    date = addDays(date, 1);
  }
  return state;
}
export function marketNeedsAttention(state: CareerState): boolean {
  return market(state).offers.some(o =>
    o.toClubId === state.playerClubId && ['club_counter', 'player_counter'].includes(o.status) ||
    o.fromClubId === state.playerClubId && o.toClubId !== state.playerClubId && o.status === 'club_pending');
}

/** Preserve every valid choice; clear only departed or suspended players. */
export function reconcileMarketLineup(lineup: Lineup, state: CareerState): Lineup {
  const ids = new Set(club(state, state.playerClubId).squad);
  const eligible = new Set(state.world.players.filter(p => ids.has(p.id) && p.suspendedMatches === 0).map(p => p.id));
  const starters = [...new Set(lineup.starters.filter(id => eligible.has(id)))];
  const validTaker = (id: string) => starters.includes(id) ? id : starters[0] ?? '';
  return { ...lineup, starters, captain: validTaker(lineup.captain), penaltyTaker: validTaker(lineup.penaltyTaker), freeKickTaker: validTaker(lineup.freeKickTaker),
    slotAssignments: lineup.slotAssignments ? Object.fromEntries(Object.entries(lineup.slotAssignments).map(([slot, id]) => [slot, id && eligible.has(id) ? id : null])) : undefined };
}

/** Store deltas against the club and competition at match time. */
export function recordMarketStats(m: MarketState | undefined, year: number, competitionId: string, clubs: CareerState['world']['clubs'], before: Player[], after: Player[]): MarketState | undefined {
  if (!m) return m;
  const statSpells = [...m.statSpells];
  const previous = new Map(before.map(p => [p.id, p]));
  const owners = new Map(clubs.flatMap(c => c.squad.map(id => [id, c.id] as const)));
  for (const p of after) {
    const old = previous.get(p.id), clubId = owners.get(p.id);
    if (!old || !clubId || p.seasonStats === old.seasonStats || STAT_KEYS.every(k => p.seasonStats[k] === old.seasonStats[k])) continue;
    const index = statSpells.findIndex(s => s.year === year && s.competitionId === competitionId && s.clubId === clubId && s.playerId === p.id);
    const spell = index < 0 ? { year, competitionId, clubId, playerId: p.id, stats: { ...ZERO_STATS } } : { ...statSpells[index], stats: { ...statSpells[index].stats } };
    if (index < 0) statSpells.push(spell); else statSpells[index] = spell;
    for (const key of STAT_KEYS) spell.stats[key] += p.seasonStats[key] - old.seasonStats[key];
  }
  return { ...m, statSpells };
}
export function competitionStatPlayers(state: CareerState, competitionId: string): Player[] {
  const stats = new Map<string, PlayerSeasonStats>();
  for (const spell of market(state).statSpells.filter(s => s.year === state.season.year && s.competitionId === competitionId)) {
    const total = stats.get(spell.playerId) ?? { ...ZERO_STATS };
    for (const key of STAT_KEYS) total[key] += spell.stats[key];
    stats.set(spell.playerId, total);
  }
  return state.world.players.filter(p => stats.has(p.id)).map(p => ({ ...p, seasonStats: stats.get(p.id)! }));
}
export function synchronizeMarketAcademy(input: CareerState): CareerState {
  if (!input.market) return input;
  const state = draft(input), m = market(state);
  const ids = new Set(state.world.players.map(p => p.id));
  for (const id of Object.keys(m.contracts)) if (!ids.has(id)) delete m.contracts[id];
  for (const c of state.world.clubs) {
    for (const id of c.academySquad ?? []) if (!m.contracts[id]) m.contracts[id] = {
      playerId: id, clubId: c.id, startDate: state.season.currentDate, endDate: (state.season.year + 3) + '-12-31',
      monthlyWageEur: 150, role: 'prospect', youth: true };
    for (const id of c.squad) if (m.contracts[id]?.youth) {
      m.contracts[id].youth = false;
      m.contracts[id].monthlyWageEur = Math.max(300, m.contracts[id].monthlyWageEur);
    }
  }
  return state;
}
