import type { PlayerSeasonStats } from './player';

export type SquadRole = 'key' | 'starter' | 'rotation' | 'prospect';
export type DealKind = 'transfer' | 'loan' | 'renewal' | 'precontract';
export type OfferStatus = 'club_pending' | 'club_counter' | 'player_pending' | 'player_counter' | 'agreed' | 'completed' | 'rejected' | 'withdrawn' | 'expired' | 'cancelled';

export interface Contract {
  playerId: string;
  clubId: string;
  startDate: string;
  endDate: string;
  monthlyWageEur: number;
  role: SquadRole;
  youth: boolean;
}

export interface TransferTerms {
  feeEur: number;
  monthlyWageEur: number;
  years: number;
  signingBonusEur: number;
  role: SquadRole;
  installments: number;
  sellOnPercent: number;
  loanMonths: number;
  wageSharePercent: number;
  optionFeeEur: number | null;
}

export interface TransferOffer {
  id: string;
  playerId: string;
  fromClubId: string | null;
  toClubId: string;
  kind: DealKind;
  status: OfferStatus;
  terms: TransferTerms;
  createdDate: string;
  responseDate: string;
  expiresDate: string;
  arrivalDate?: string;
  message: string;
  revisions: { date: string; terms: TransferTerms; message: string }[];
}

export interface Loan {
  id: string;
  playerId: string;
  parentClubId: string;
  borrowingClubId: string;
  startDate: string;
  endDate: string;
  wageSharePercent: number;
  optionFeeEur: number | null;
}

export interface MarketState {
  version: 1;
  lastProcessedDate: string;
  nextId: number;
  contracts: Record<string, Contract>;
  listings: Record<string, { status: 'transfer' | 'loan' | 'unavailable'; askingPriceEur: number }>;
  offers: TransferOffer[];
  loans: Loan[];
  shortlist: string[];
  scouting: Record<string, { dueDate: string; report?: string }>;
  finances: Record<string, { transferLimitEur: number; wageLimitEur: number; commercialIncomeEur: number; arrearsEur: number }>;
  payments: { id: string; fromClubId: string; toClubId: string; amountEur: number; dueDate: string; paid: boolean }[];
  sellOns: { playerId: string; beneficiaryClubId: string; sellingClubId: string; percent: number }[];
  history: { id: string; date: string; playerId: string; fromClubId: string | null; toClubId: string | null; kind: string; feeEur: number }[];
  notifications: { id: string; date: string; message: string; read: boolean }[];
  processedCommands: string[];
  rules: { windows: { start: string; end: string }[]; minSquad: number; maxSquad: number; precontractDays: number };
  statSpells: { year: number; competitionId: string; clubId: string; playerId: string; stats: PlayerSeasonStats }[];
}

export type MarketAction =
  | { type: 'offer'; playerId: string; kind: DealKind; terms: TransferTerms }
  | { type: 'respond'; offerId: string; decision: 'accept' | 'reject' | 'withdraw'; terms?: TransferTerms }
  | { type: 'list'; playerId: string; status: 'transfer' | 'loan' | 'unavailable' | 'none'; askingPriceEur: number }
  | { type: 'shortlist'; playerId: string }
  | { type: 'scout'; playerId: string }
  | { type: 'release'; playerId: string }
  | { type: 'exerciseOption'; loanId: string; terms: TransferTerms }
  | { type: 'readNotifications' };
