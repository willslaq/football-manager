# Transfer system

The Mercado tab supports purchases, sales, free agents, renewals, pre-contracts, loans, purchase options, shortlists, scouting, availability and transfer history. Club and player responses are separate, arrive through the game calendar, and survive saving and loading.

## Game rules

- Simulated transfer windows: January–March and July–August, inclusive. These are configurable game defaults, not a claim to reproduce current federation regulations.
- Negotiations continue outside windows. Permanent transfers and loans wait for an eligible arrival date; free agents and renewals can complete immediately after agreement.
- Pre-contract eligibility starts 180 days before expiry. Offers normally receive a response after one day and expire after ten days; revisions allow seven days.
- The squad minimum for voluntary departures is 18, with two goalkeepers protected. Capacity starts at the larger of 40 or the largest imported squad plus five; existing saves are not forced to discard players.
- Contract terms include monthly wages, role, one–five years and signing bonuses. End dates use December 31; the UI's total wage cost is an estimate.
- Permanent fees support up to three monthly installments and a 0–20% share of the next gross sale.
- Loans last one–twelve 30-day months, split wages, and may include a purchase option. Options require player agreement. Loan return dates and parent wage obligations remain reserved.
- Existing domestic suspensions carry with the player across Série A/B until served; a transfer never clears cards.
- Retired players remain in the save for match/history references. The current game age ceiling is 45.
- CPU clubs evaluate depth, improvement, age, value and affordability weekly during windows. CPU contract renewals use the same offer and affordability checks.
- Potential remains hidden. Scout reports take three days and give qualitative estimates.

## Finances

Money remains in EUR internally and uses the existing fixed BRL display conversion. Cash, transfer allocation and wage capacity are distinct. Agreed deals reserve full guaranteed fees and bonuses; unpaid installments remain liabilities. Every arrival rechecks ownership, roster capacity and affordability before changing state.

Payroll and fixed commercial income are processed monthly. Initial payroll is scaled to club resources and commercial revenue is fixed from that initial payroll, rather than rising automatically with new wages. Unpaid wages become arrears and restrict recruitment. Signing costs, wages, commercial revenue, loans, installments and termination costs appear in the finance ledger.

## Integration

- Domain types: src/engine/types/market.ts
- Simulation and selectors: src/engine/simulation/market.ts
- Validation: src/engine/validateMarketState.ts
- UI: src/ui/screens/Market.tsx and Market.css
- Commands: marketAction in the worker protocol and career store
- Time: advanceCalendar processes intervening market dates; the last match is committed before sweeping future events.
- Rollover: January 1 is playable, and fixtures use the promoted/relegated clubs.
- Statistics: club/competition spells preserve attribution when a player moves.

## Save compatibility

CareerState.market is optional only for pre-feature saves. The worker's setCareer migration calls the same deterministic initializer as a fresh career, anchored to the saved date, without retroactive transactions. Generated initial free agents have stable IDs. IndexedDB, JSON and cloud loads all pass through this worker path.

## Verification

Run the normal source tests with `vitest run src`, TypeScript/build and oxlint. Market tests cover permanent deals, counters, competing bids, reservations, installments, sell-on clauses, loans/options/returns, renewals, expiry, pre-contracts, invalid commands, migration, statistics and three playable seasons. The benchmark directory is excluded.

Browser smoke coverage uses the local app to load a stripped legacy save through IndexedDB and the worker, sign a free agent from the UI, save/reload the completed deal, and check desktop/mobile layouts.
