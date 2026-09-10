import { useState } from 'react';
import { useCareerStore } from '../../store/careerStore';
import { POSITIONS } from '../../engine/types/player';
import type { CareerState } from '../../engine/types/career';
import type { DealKind, TransferOffer, TransferTerms } from '../../engine/types/market';
import { defaultTerms, expectedWage, transferInterest, isWindowOpen, marketBudget, nextArrivalDate, releaseCompensation, ROLE_LABELS, STATUS_LABELS } from '../../engine/simulation/market';
import { brlFromEur, eurFromBRL, formatEurBRL } from '../utils';
import { Button, Card } from '../components';
import './Market.css';

const KIND_LABELS: Record<DealKind, string> = { transfer: 'Compra definitiva', loan: 'Empréstimo', renewal: 'Renovação', precontract: 'Pré-contrato' };
const TABS = ['Buscar jogadores', 'Lista de interesse', 'Negociações', 'Meu elenco', 'Histórico'] as const;
type Tab = typeof TABS[number];
type Editor = { playerId: string; kind: DealKind; offerId?: string; loanId?: string };
const dateLabel = (iso: string) => new Date(iso + 'T00:00:00Z').toLocaleDateString('pt-BR', { timeZone: 'UTC' });

function TermsForm({ state, editor, onClose }: { state: CareerState; editor: Editor; onClose: () => void }) {
  const action = useCareerStore(s => s.marketAction);
  const loading = useCareerStore(s => s.loading);
  const offer = state.market!.offers.find(o => o.id === editor.offerId);
  const [terms, setTerms] = useState<TransferTerms>(() => offer ? { ...offer.terms } : defaultTerms(state, editor.playerId, editor.kind));
  const p = state.world.players.find(p => p.id === editor.playerId)!;
  const submitted = !offer && state.market!.offers.some(o => o.playerId === editor.playerId && o.toClubId === state.playerClubId && ['club_pending', 'club_counter', 'player_pending', 'player_counter', 'agreed'].includes(o.status));
  const loan = state.market!.loans.find(l => l.id === editor.loanId);
  const effective = loan ? { ...terms, feeEur: loan.optionFeeEur ?? 0 } : terms;
  const guaranteed = effective.feeEur + effective.signingBonusEur;
  const monthly = editor.kind === 'loan' ? Math.round((state.market!.contracts[p.id]?.monthlyWageEur ?? terms.monthlyWageEur) * terms.wageSharePercent / 100) : terms.monthlyWageEur;
  const fullCost = guaranteed + monthly * (editor.kind === 'loan' ? terms.loanMonths : terms.years * 12);
  function money(key: 'feeEur' | 'monthlyWageEur' | 'signingBonusEur', label: string, disabled = false) {
    return <label>{label}<input type="number" min={key === 'monthlyWageEur' ? 6 : 0} step="6" required disabled={disabled}
      value={brlFromEur(effective[key])} onChange={e => setTerms(t => ({ ...t, [key]: Math.round(eurFromBRL(Number(e.target.value))) }))} /></label>;
  }
  return <Card className="market__editor">
    <div className="market__row"><h2>{offer ? 'Responder proposta' : KIND_LABELS[editor.kind]}</h2><Button size="sm" onClick={onClose}>Fechar</Button></div>
    <p>{p.name} · {p.position} · {p.age} anos</p>
    <form onSubmit={e => {
      e.preventDefault();
      if (editor.loanId) action({ type: 'exerciseOption', loanId: editor.loanId, terms: effective });
      else if (editor.offerId) action({ type: 'respond', offerId: editor.offerId, decision: 'accept', terms: effective });
      else action({ type: 'offer', playerId: p.id, kind: editor.kind, terms: effective });
    }}>
      <div className="market__form">
        {money('feeEur', 'Taxa (R$)', !!loan || ['renewal', 'precontract'].includes(editor.kind) || !state.market!.contracts[p.id])}
        {editor.kind !== 'loan' && money('monthlyWageEur', 'Salário mensal (R$)')}
        {money('signingBonusEur', 'Luvas (R$)')}
        {editor.kind !== 'loan' && <label>Duração (anos)<input type="number" min="1" max="5" required value={terms.years} onChange={e => setTerms(t => ({ ...t, years: Number(e.target.value) }))} /></label>}
        <label>Papel no elenco<select aria-label="Papel no elenco" value={terms.role} onChange={e => setTerms(t => ({ ...t, role: e.target.value as TransferTerms['role'] }))}>
          {Object.entries(ROLE_LABELS).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
        </select></label>
        {editor.kind === 'transfer' && <>
          <label>Parcelas após a entrada<select value={terms.installments} onChange={e => setTerms(t => ({ ...t, installments: Number(e.target.value) }))}>
            {[0, 1, 2, 3].map(n => <option key={n} value={n}>{n === 0 ? 'À vista' : n + ' mensais'}</option>)}
          </select></label>
          <label>Percentual da próxima venda<input type="number" min="0" max="20" required value={terms.sellOnPercent} onChange={e => setTerms(t => ({ ...t, sellOnPercent: Number(e.target.value) }))} /></label>
        </>}
        {editor.kind === 'loan' && <>
          <label>Duração (meses de 30 dias)<input type="number" min="1" max="12" required value={terms.loanMonths} onChange={e => setTerms(t => ({ ...t, loanMonths: Number(e.target.value) }))} /></label>
          <label>Salário pago pelo destino (%)<input type="number" min="0" max="100" required value={terms.wageSharePercent} onChange={e => setTerms(t => ({ ...t, wageSharePercent: Number(e.target.value) }))} /></label>
          <label>Opção de compra (R$, vazio = sem opção)<input type="number" min="0" step="6" value={terms.optionFeeEur === null ? '' : brlFromEur(terms.optionFeeEur)} onChange={e => setTerms(t => ({ ...t, optionFeeEur: e.target.value === '' ? null : Math.round(eurFromBRL(Number(e.target.value))) }))} /></label>
        </>}
      </div>
      <div className="market__cost">
        <span>Taxa + luvas <strong>{formatEurBRL(guaranteed)}</strong></span>
        <span>Entrada <strong>{formatEurBRL(Math.ceil(effective.feeEur / (terms.installments + 1)) + terms.signingBonusEur)}</strong></span>
        <span>Salário mensal <strong>{formatEurBRL(monthly)}</strong></span>
        <span>Custo estimado do vínculo <strong>{formatEurBRL(fullCost)}</strong></span>
      </div>
      {submitted && <p role="status">Proposta enviada. Acompanhe a resposta em Negociações.</p>}
      <p className="market__muted">A taxa total fica comprometida ao fechar o acordo, mesmo com parcelas. O jogador ainda precisa aceitar o contrato.</p>
      <Button type="submit" disabled={loading || submitted}>{loading ? 'Enviando…' : offer ? 'Enviar termos revisados' : 'Enviar proposta'}</Button>
    </form>
  </Card>;
}

export function Market() {
  const state = useCareerStore(s => s.career);
  const action = useCareerStore(s => s.marketAction);
  const loading = useCareerStore(s => s.loading);
  const error = useCareerStore(s => s.error);
  const advance = useCareerStore(s => s.advanceTime);
  const [tab, setTab] = useState<Tab>('Buscar jogadores');
  const [query, setQuery] = useState('');
  const [position, setPosition] = useState('');
  const [clubFilter, setClubFilter] = useState('');
  const [availability, setAvailability] = useState('');
  const [maxAge, setMaxAge] = useState('');
  const [maxPrice, setMaxPrice] = useState('');
  const [maxWage, setMaxWage] = useState('');
  const [sort, setSort] = useState('strength');
  const [selected, setSelected] = useState<string | null>(null);
  const [editor, setEditor] = useState<Editor | null>(null);
  const [releaseId, setReleaseId] = useState<string | null>(null);
  const [asking, setAsking] = useState('');
  const [limit, setLimit] = useState(50);
  if (!state?.market) return <p>Carregando mercado…</p>;
  const m = state.market, own = state.playerClubId, budget = marketBudget(state);
  const clubName = (id: string | null) => state.world.clubs.find(c => c.id === id)?.shortName ?? 'Sem clube';
  const playerName = (id: string) => state.world.players.find(p => p.id === id)?.name ?? id;
  const selectedPlayer = state.world.players.find(p => p.id === selected);
  const contract = selected ? m.contracts[selected] : undefined;
  const owned = contract?.clubId === own;
  const selectedLoan = m.loans.find(l => l.playerId === selected);
  const ownOffers = m.offers.filter(o => o.toClubId === own || o.fromClubId === own).slice().reverse();
  const attentionCount = ownOffers.filter(o => o.toClubId === own && ['club_counter', 'player_counter'].includes(o.status) || o.fromClubId === own && o.toClubId !== own && o.status === 'club_pending').length;
  const matchToday = state.season.competitions.some(c => c.fixtures.some(r => r.some(f => !f.result && f.date === state.season.currentDate && [f.homeTeamId, f.awayTeamId].includes(own))));
  const list = state.world.players.filter(p => {
    const c = m.contracts[p.id];
    if (p.retired || c?.youth) return false;
    if (tab === 'Meu elenco' && c?.clubId !== own && !m.loans.some(l => l.playerId === p.id && l.borrowingClubId === own)) return false;
    if (tab === 'Lista de interesse' && !m.shortlist.includes(p.id)) return false;
    return (!query || p.name.toLocaleLowerCase('pt-BR').includes(query.toLocaleLowerCase('pt-BR'))) &&
      (!position || p.position === position || p.secondaryPositions.includes(position as typeof p.position)) &&
      (!clubFilter || c?.clubId === clubFilter) && (!maxAge || p.age <= Number(maxAge)) &&
      (!maxPrice || p.marketValue <= eurFromBRL(Number(maxPrice))) &&
      (!maxWage || expectedWage(state, p.id) <= eurFromBRL(Number(maxWage))) &&
      (!availability || availability === 'free' && !c ||
        availability === 'expiring' && !!c && c.endDate <= (state.season.year + '-12-31') ||
        m.listings[p.id]?.status === availability);
  }).sort((a, b) => sort === 'value' ? a.marketValue - b.marketValue : sort === 'age' ? a.age - b.age : b.strength - a.strength);
  function openEditor(playerId: string, kind: DealKind, offerId?: string, loanId?: string) { setEditor({ playerId, kind, offerId, loanId }); }
  function offerCard(o: TransferOffer) {
    const incoming = o.fromClubId === own && o.toClubId !== own;
    const canRespond = incoming ? o.status === 'club_pending' : ['club_counter', 'player_counter'].includes(o.status);
    return <Card className="market__offer" key={o.id}>
      <div className="market__row"><button className="market__player-link" onClick={() => { setSelected(o.playerId); setAsking(String(brlFromEur(m.listings[o.playerId]?.askingPriceEur ?? state!.world.players.find(p => p.id === o.playerId)!.marketValue))); setReleaseId(null); setTab('Buscar jogadores'); }}>{playerName(o.playerId)}</button><span className="market__tag">{STATUS_LABELS[o.status]}</span></div>
      <p>{clubName(o.fromClubId)} → {clubName(o.toClubId)} · {KIND_LABELS[o.kind]}</p>
      <p>{formatEurBRL(o.terms.feeEur)} + {formatEurBRL(o.terms.signingBonusEur)} em luvas · {formatEurBRL(o.terms.monthlyWageEur)}/mês · {ROLE_LABELS[o.terms.role]}</p>
      <p className="market__muted">{o.message} {o.arrivalDate ? 'Chegada: ' + dateLabel(o.arrivalDate) : 'Prazo: ' + dateLabel(o.expiresDate)}</p>
      <div className="market__actions">
        {canRespond && <>
          <Button size="sm" disabled={loading} onClick={() => action({ type: 'respond', offerId: o.id, decision: 'accept' })}>Aceitar termos</Button>
          <Button size="sm" disabled={loading} onClick={() => openEditor(o.playerId, o.kind, o.id)}>Contrapropor</Button>
          <Button size="sm" disabled={loading} onClick={() => action({ type: 'respond', offerId: o.id, decision: 'reject' })}>Recusar</Button>
        </>}
        {!incoming && ['club_pending', 'club_counter', 'player_pending', 'player_counter'].includes(o.status) && <Button size="sm" disabled={loading} onClick={() => action({ type: 'respond', offerId: o.id, decision: 'withdraw' })}>Retirar</Button>}
      </div>
      {o.revisions.length > 0 && <details><summary>Histórico da negociação ({o.revisions.length})</summary>{o.revisions.map((r, i) => <p key={i}>{dateLabel(r.date)} · {formatEurBRL(r.terms.feeEur)} · {formatEurBRL(r.terms.monthlyWageEur)}/mês · {r.message}</p>)}</details>}
    </Card>;
  }
  return <section className="market">
    <header className="market__row">
      <div><span className="eyebrow">Central de recrutamento</span><h1>Mercado de transferências</h1><p className="market__muted">{dateLabel(state.season.currentDate)} · {isWindowOpen(state) ? 'Janela aberta' : 'Janela fechada · próxima abertura ' + dateLabel(nextArrivalDate(state))}</p></div>
      <Button disabled={loading || matchToday || state.season.state === 'finished'} onClick={advance}>{loading ? 'Processando…' : 'Avançar calendário'}</Button>
    </header>
    {matchToday && <p className="market__muted">Dia de jogo: dispute a partida na tela Início para continuar o calendário.</p>}
    <div className="market__budgets">{[
      ['Caixa', budget.cash], ['Disponível para contratar', budget.available], ['Compromissos', budget.committed], ['Folha mensal', budget.payroll], ['Espaço salarial mensal', budget.wageHeadroom],
    ].map(([label, value]) => <Card key={label}><span className="market__muted">{label}</span><strong>{formatEurBRL(Number(value))}</strong></Card>)}</div>
    {budget.arrears > 0 && <p className="error-banner">Salários em atraso: {formatEurBRL(budget.arrears)}.</p>}
    {error && <p role="alert" className="error-banner">{error}</p>}
    <nav className="market__tabs" aria-label="Seções do mercado">{TABS.map(t => <button key={t} aria-current={tab === t ? 'page' : undefined} onClick={() => { setTab(t); setLimit(50); }}>{t}{t === 'Negociações' && attentionCount > 0 ? ' (' + attentionCount + ')' : ''}</button>)}</nav>
    {editor && <TermsForm key={editor.playerId + editor.kind + (editor.offerId ?? '') + (editor.loanId ?? '')} state={state} editor={editor} onClose={() => setEditor(null)} />}
    {tab === 'Negociações' ? <div className="market__offers">{ownOffers.length ? ownOffers.map(offerCard) : <Card>Nenhuma negociação. Busque um jogador ou coloque alguém à venda.</Card>}</div> :
      tab === 'Histórico' ? <Card><h2>Movimentações do mercado</h2><div className="market__table-wrap"><table><thead><tr><th>Data</th><th>Jogador</th><th>Origem</th><th>Destino</th><th>Operação</th><th>Taxa</th></tr></thead><tbody>
        {m.history.slice().reverse().map(h => <tr key={h.id}><td>{dateLabel(h.date)}</td><td>{playerName(h.playerId)}</td><td>{clubName(h.fromClubId)}</td><td>{clubName(h.toClubId)}</td><td>{KIND_LABELS[h.kind as DealKind] ?? h.kind}</td><td>{formatEurBRL(h.feeEur)}</td></tr>)}
      </tbody></table></div>{!m.history.length && <p>Nenhuma movimentação concluída.</p>}</Card> :
      <div className="market__layout"><Card>
        <div className="market__filters">
          <label>Nome<input value={query} placeholder="Buscar jogador" onChange={e => setQuery(e.target.value)} /></label>
          <label>Posição<select value={position} onChange={e => setPosition(e.target.value)}><option value="">Todas</option>{POSITIONS.map(p => <option key={p}>{p}</option>)}</select></label>
          <label>Clube<select value={clubFilter} onChange={e => setClubFilter(e.target.value)}><option value="">Todos</option>{state.world.clubs.map(c => <option key={c.id} value={c.id}>{c.shortName}</option>)}</select></label>
          <label>Disponibilidade<select aria-label="Disponibilidade" value={availability} onChange={e => setAvailability(e.target.value)}><option value="">Todas</option><option value="free">Sem contrato</option><option value="transfer">À venda</option><option value="loan">Para empréstimo</option><option value="expiring">Contrato termina neste ano</option></select></label>
          <label>Idade máxima<input type="number" min="15" value={maxAge} onChange={e => setMaxAge(e.target.value)} /></label>
          <label>Valor máximo (R$)<input type="number" min="0" value={maxPrice} onChange={e => setMaxPrice(e.target.value)} /></label>
          <label>Salário esperado até (R$)<input type="number" min="0" value={maxWage} onChange={e => setMaxWage(e.target.value)} /></label>
          <label>Ordenar<select value={sort} onChange={e => setSort(e.target.value)}><option value="strength">Maior força</option><option value="value">Menor valor</option><option value="age">Mais jovens</option></select></label>
        </div>
        <p className="market__muted">{list.length} jogadores encontrados</p>
        <div className="market__table-wrap"><table><thead><tr><th>Jogador</th><th>Pos.</th><th>Idade</th><th>Força</th><th>Clube</th><th>Valor</th></tr></thead><tbody>{list.slice(0, limit).map(p =>
          <tr key={p.id} className={p.id === selected ? 'market__selected' : ''}><td><button className="market__player-link" onClick={() => { setSelected(p.id); setAsking(String(brlFromEur(m.listings[p.id]?.askingPriceEur ?? p.marketValue))); setReleaseId(null); }}>{m.shortlist.includes(p.id) ? '★ ' : ''}{p.name}</button></td><td>{p.position}</td><td>{p.age}</td><td>{p.strength}</td><td>{clubName(m.contracts[p.id]?.clubId ?? null)}</td><td>{formatEurBRL(p.marketValue)}</td></tr>
        )}</tbody></table></div>
        {!list.length && <p>Nenhum jogador corresponde aos filtros.</p>}
        {list.length > limit && <Button size="sm" onClick={() => setLimit(n => n + 50)}>Mostrar mais 50</Button>}
      </Card>
      <Card className="market__detail">{selectedPlayer ? <>
        <span className="eyebrow">{selectedPlayer.position} · {selectedPlayer.nationality}</span><h2>{selectedPlayer.name}</h2>
        <p>{selectedPlayer.age} anos · Força {selectedPlayer.strength} · Moral {selectedPlayer.morale}</p>
        <p>{clubName(contract?.clubId ?? null)}{contract ? ' · contrato até ' + dateLabel(contract.endDate) : ' · livre para assinar'}</p>
        {contract && <p>{formatEurBRL(contract.monthlyWageEur)}/mês · {ROLE_LABELS[contract.role]}</p>}
        <p className="market__muted">Interesse estimado: {transferInterest(state, selectedPlayer.id)}.</p>
        <p>Salário esperado: {formatEurBRL(expectedWage(state, selectedPlayer.id))}/mês</p>
        {selectedLoan && <p>Emprestado ao {clubName(selectedLoan.borrowingClubId)} até {dateLabel(selectedLoan.endDate)}.</p>}
        <p className="market__muted">{m.scouting[selectedPlayer.id]?.report ?? (m.scouting[selectedPlayer.id] ? 'Relatório previsto para ' + dateLabel(m.scouting[selectedPlayer.id].dueDate) : 'Solicite um relatório para avaliar a evolução estimada.')}</p>
        <div className="market__actions">
          <Button size="sm" disabled={loading} onClick={() => action({ type: 'shortlist', playerId: selectedPlayer.id })}>{m.shortlist.includes(selectedPlayer.id) ? 'Remover da lista' : 'Acompanhar'}</Button>
          <Button size="sm" disabled={loading || !!m.scouting[selectedPlayer.id]} onClick={() => action({ type: 'scout', playerId: selectedPlayer.id })}>Observar</Button>
          {!owned && !selectedLoan && <><Button size="sm" onClick={() => openEditor(selectedPlayer.id, 'transfer')}>Contratar</Button>
            {contract && <><Button size="sm" onClick={() => openEditor(selectedPlayer.id, 'loan')}>Empréstimo</Button>
              <Button size="sm" onClick={() => openEditor(selectedPlayer.id, 'precontract')}>Pré-contrato</Button></>}</>}
          {owned && !selectedLoan && <Button size="sm" onClick={() => openEditor(selectedPlayer.id, 'renewal')}>Renovar</Button>}
          {selectedLoan?.borrowingClubId === own && selectedLoan.optionFeeEur !== null && <Button size="sm" onClick={() => openEditor(selectedPlayer.id, 'transfer', undefined, selectedLoan.id)}>Comprar por {formatEurBRL(selectedLoan.optionFeeEur)}</Button>}
        </div>
        {owned && !selectedLoan && <>
          <label>Preço pedido (R$)<input type="number" min="0" step="6" value={asking} onChange={e => setAsking(e.target.value)} /></label>
          <label>Disponibilidade<select disabled={loading} value={m.listings[selectedPlayer.id]?.status ?? 'none'} onChange={e => action({ type: 'list', playerId: selectedPlayer.id, status: e.target.value as 'transfer' | 'loan' | 'unavailable' | 'none', askingPriceEur: Math.round(eurFromBRL(Number(asking))) })}>
            <option value="none">Aberto a propostas</option><option value="transfer">À venda</option><option value="loan">Para empréstimo</option><option value="unavailable">Indisponível</option>
          </select></label>
          <Button size="sm" disabled={loading} onClick={() => action({ type: 'list', playerId: selectedPlayer.id, status: m.listings[selectedPlayer.id]?.status ?? 'transfer', askingPriceEur: Math.round(eurFromBRL(Number(asking))) })}>Salvar preço</Button>
          {releaseId === selectedPlayer.id ? <div className="market__cost"><p>Rescindir o contrato de {selectedPlayer.name} custa {formatEurBRL(releaseCompensation(state, selectedPlayer.id))}. O jogador ficará livre.</p><Button disabled={loading} onClick={() => { action({ type: 'release', playerId: selectedPlayer.id }); setReleaseId(null); }}>Confirmar rescisão</Button><Button size="sm" onClick={() => setReleaseId(null)}>Cancelar</Button></div> :
            <Button size="sm" onClick={() => setReleaseId(selectedPlayer.id)}>Ver rescisão</Button>}
        </>}
      </> : <><h2>Perfil do jogador</h2><p className="market__muted">Selecione um nome para ver o contrato, acompanhar ou iniciar uma negociação.</p></>}</Card></div>}
    <details className="market__news"><summary>Notícias do mercado ({m.notifications.filter(n => !n.read).length} novas)</summary>
      <Button size="sm" disabled={loading} onClick={() => action({ type: 'readNotifications' })}>Marcar como lidas</Button>
      {m.notifications.slice().reverse().map(n => <p key={n.id}>{dateLabel(n.date)} · {n.message}</p>)}
    </details>
  </section>;
}
