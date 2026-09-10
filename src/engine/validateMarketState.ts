import type { CareerState } from './types/career';

export function validateMarketState(state: CareerState): string[] {
  if (state.market === undefined) return [];
  const errors: string[] = [];
  const fail = (message: string) => errors.push('market: ' + message);
  const money = (n: number) => Number.isSafeInteger(n) && n >= 0;
  const date = (s: string) => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) && Number.isFinite(Date.parse(s + 'T00:00:00Z')) && new Date(s + 'T00:00:00Z').toISOString().slice(0, 10) === s;
  try {
    const m = state.market;
    if (m.version !== 1 || !Number.isSafeInteger(m.nextId) || m.nextId < 1) fail('versão ou sequência inválida');
    if (!date(m.lastProcessedDate) || m.lastProcessedDate > state.season.currentDate) fail('data de processamento inválida');
    const players = new Set(state.world.players.map(p => p.id)), clubs = new Set(state.world.clubs.map(c => c.id));
    const playingClub = new Map<string, string>();
    for (const c of state.world.clubs) {
      for (const id of [...c.squad, ...(c.academySquad ?? [])]) {
        if (playingClub.has(id)) fail('jogador em elencos duplicados: ' + id);
        playingClub.set(id, c.id);
        if (!m.contracts[id]) fail('jogador do elenco sem contrato: ' + id);
      }
      const f = m.finances[c.id];
      if (!f || ![f.transferLimitEur, f.wageLimitEur, f.commercialIncomeEur, f.arrearsEur].every(money)) fail('finanças inválidas: ' + c.id);
    }
    const loanIds = new Set<string>();
    for (const l of m.loans) {
      if (loanIds.has(l.playerId)) fail('empréstimo duplicado');
      loanIds.add(l.playerId);
      if (!players.has(l.playerId) || !clubs.has(l.parentClubId) || !clubs.has(l.borrowingClubId) || l.parentClubId === l.borrowingClubId ||
          m.contracts[l.playerId]?.clubId !== l.parentClubId || playingClub.get(l.playerId) !== l.borrowingClubId) fail('vínculo de empréstimo inválido');
      if (!date(l.startDate) || !date(l.endDate) || l.endDate < l.startDate || l.endDate > m.contracts[l.playerId]?.endDate) fail('datas do empréstimo inválidas');
      if (!Number.isInteger(l.wageSharePercent) || l.wageSharePercent < 0 || l.wageSharePercent > 100 || l.optionFeeEur !== null && !money(l.optionFeeEur)) fail('termos do empréstimo inválidos');
    }
    for (const [id, c] of Object.entries(m.contracts)) {
      if (id !== c.playerId || !players.has(id) || !clubs.has(c.clubId)) fail('referência de contrato inválida');
      if (!money(c.monthlyWageEur) || c.monthlyWageEur < 1 || !date(c.startDate) || !date(c.endDate) || c.endDate < c.startDate) fail('termos do contrato inválidos');
      if (!['key', 'starter', 'rotation', 'prospect'].includes(c.role) || typeof c.youth !== 'boolean') fail('papel do contrato inválido');
      const playing = m.loans.find(l => l.playerId === id)?.borrowingClubId ?? c.clubId;
      if (playingClub.get(id) !== playing) fail('contrato sem elenco correspondente: ' + id);
    }
    const agreed = new Set<string>(), offerIds = new Set<string>();
    for (const o of m.offers) {
      if (offerIds.has(o.id)) fail('oferta duplicada');
      offerIds.add(o.id);
      if (!players.has(o.playerId) || !clubs.has(o.toClubId) || o.fromClubId !== null && !clubs.has(o.fromClubId)) fail('referência de oferta inválida');
      if (!['transfer', 'loan', 'renewal', 'precontract'].includes(o.kind) || !['club_pending', 'club_counter', 'player_pending', 'player_counter', 'agreed', 'completed', 'rejected', 'withdrawn', 'expired', 'cancelled'].includes(o.status)) fail('estado de oferta inválido');
      if (![o.createdDate, o.responseDate, o.expiresDate].every(date) || o.arrivalDate !== undefined && !date(o.arrivalDate)) fail('data de oferta inválida');
      if (o.status === 'agreed') {
        if (agreed.has(o.playerId) || !o.arrivalDate) fail('acordo conflitante ou sem chegada');
        agreed.add(o.playerId);
      }
      const t = o.terms;
      if (![t.feeEur, t.monthlyWageEur, t.signingBonusEur].every(money) || !Number.isInteger(t.years) || t.years < 1 || t.years > 5 ||
          !Number.isInteger(t.installments) || t.installments < 0 || t.installments > 3 ||
          !Number.isInteger(t.sellOnPercent) || t.sellOnPercent < 0 || t.sellOnPercent > 20 ||
          !Number.isInteger(t.loanMonths) || t.loanMonths < 1 || t.loanMonths > 12 ||
          !Number.isInteger(t.wageSharePercent) || t.wageSharePercent < 0 || t.wageSharePercent > 100 ||
          !['key', 'starter', 'rotation', 'prospect'].includes(t.role) || t.optionFeeEur !== null && !money(t.optionFeeEur)) fail('termos de oferta inválidos');
      if (!Array.isArray(o.revisions)) fail('histórico de oferta inválido');
    }
    for (const p of m.payments) if (!clubs.has(p.fromClubId) || !clubs.has(p.toClubId) || !money(p.amountEur) || !date(p.dueDate) || typeof p.paid !== 'boolean') fail('parcela inválida');
    for (const clause of m.sellOns) if (!players.has(clause.playerId) || !clubs.has(clause.sellingClubId) || !clubs.has(clause.beneficiaryClubId) ||
      !Number.isInteger(clause.percent) || clause.percent < 0 || clause.percent > 20) fail('cláusula de venda inválida');
    for (const [id, l] of Object.entries(m.listings)) if (!players.has(id) || !['transfer', 'loan', 'unavailable'].includes(l.status) || !money(l.askingPriceEur)) fail('listagem inválida');
    if (!Array.isArray(m.shortlist) || m.shortlist.some(id => !players.has(id))) fail('lista de interesse inválida');
    for (const [id, report] of Object.entries(m.scouting)) if (!players.has(id) || !date(report.dueDate)) fail('observação inválida');
    for (const spell of m.statSpells) if (!players.has(spell.playerId) || !clubs.has(spell.clubId) ||
      !Number.isInteger(spell.year) || !Object.values(spell.stats).every(money)) fail('estatística histórica inválida');
    for (const h of m.history) if (!players.has(h.playerId) || h.fromClubId !== null && !clubs.has(h.fromClubId) || h.toClubId !== null && !clubs.has(h.toClubId) || !date(h.date) || !money(h.feeEur)) fail('histórico inválido');
    if (!Array.isArray(m.notifications) || !Array.isArray(m.processedCommands)) fail('notificações ou comandos inválidos');
    const r = m.rules;
    if (!r.windows.length || r.windows.some(w => !date('2028-' + w.start) || !date('2028-' + w.end) || w.start > w.end) ||
      !Number.isInteger(r.minSquad) || r.minSquad < 11 || !Number.isInteger(r.maxSquad) || r.maxSquad < r.minSquad ||
      !Number.isInteger(r.precontractDays) || r.precontractDays < 0) fail('regras inválidas');
  } catch { fail('estrutura incompleta ou inválida'); }
  return errors;
}
