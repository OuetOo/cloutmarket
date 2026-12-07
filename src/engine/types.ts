// Pure engine types. All money is integer millipoints (1 point = 1000 mp).
// Prices are integer cents of a point (1..99).

export type Outcome = 'YES' | 'NO';
export type Side = 'BUY' | 'SELL';
export type OrderType = 'LIMIT' | 'MARKET';
export type OrderStatus = 'OPEN' | 'FILLED' | 'CANCELLED';
export type MarketStatus = 'OPEN' | 'PAUSED' | 'CLOSED' | 'PROPOSED' | 'RESOLVED' | 'CANCELLED';
export type Resolution = 'YES' | 'NO' | 'CANCELLED';
export type TradeKind = 'TRANSFER_YES' | 'TRANSFER_NO' | 'MINT' | 'MERGE';

export interface Account {
  id: string;
  available: number;
  locked: number;
  banned?: boolean;
}

export interface Market {
  id: string;
  status: MarketStatus;
  collateral: number;
  closeAt: number; // epoch ms
  feeBps: number;
  insiderSensitive: boolean;
  restrictedUserIds: string[];
  lastPrice: number | null; // YES cents
  resolution: Resolution | null;
}

export interface Position {
  userId: string;
  marketId: string;
  outcome: Outcome;
  shares: number; // includes lockedShares
  lockedShares: number; // offered in open SELL orders
  costBasis: number; // mp paid for the shares still held (fees excluded)
  realizedPnl: number; // mp
}

export interface Order {
  id: string;
  seq: number;
  userId: string;
  marketId: string;
  outcome: Outcome;
  side: Side;
  type: OrderType;
  price: number; // own-outcome cents (limit price; 99/1 bound for market orders)
  qty: number;
  remaining: number;
  lockedFunds: number; // mp still reserved for this order (BUY limit only)
  status: OrderStatus;
  createdAt: number;
}

export interface Trade {
  id: string;
  marketId: string;
  price: number; // YES cents
  qty: number;
  kind: TradeKind;
  takerOrderId: string;
  makerOrderId: string;
  takerUserId: string;
  makerUserId: string;
  takerOutcome: Outcome;
  takerSide: Side;
  fee: number;
  createdAt: number;
}

export interface LedgerEntry {
  id: string;
  txId: string;
  account: string;
  delta: number;
  reason: string;
  userId: string | null;
  marketId: string | null;
  ref: string | null;
  createdAt: number;
}

export interface PnlEvent {
  userId: string;
  marketId: string;
  amount: number;
  createdAt: number;
}

export interface SystemBalances {
  platform: number; // platform:fees
  issuance: number; // system:issuance (≤ 0)
}

export interface ExchangeState {
  accounts: Map<string, Account>;
  markets: Map<string, Market>;
  positions: Map<string, Position>; // key = posKey(userId, marketId, outcome)
  orders: Map<string, Order>;
  system: SystemBalances;
  nextSeq: number;
  // Outputs of operations since the state was created / loaded.
  ledger: LedgerEntry[];
  trades: Trade[];
  pnlEvents: PnlEvent[];
  dirty: {
    accounts: Set<string>;
    markets: Set<string>;
    positions: Set<string>;
    orders: Set<string>;
    system: boolean;
  };
}

export interface PlaceOrderInput {
  userId: string;
  marketId: string;
  outcome: Outcome;
  side: Side;
  type: OrderType;
  price?: number; // required for LIMIT
  qty: number;
}

export class EngineError extends Error {
  constructor(
    public code: string,
    message: string,
  ) {
    super(message);
    this.name = 'EngineError';
  }
}

export const posKey = (userId: string, marketId: string, outcome: Outcome) =>
  `${userId}:${marketId}:${outcome}`;

export function emptyState(): ExchangeState {
  return {
    accounts: new Map(),
    markets: new Map(),
    positions: new Map(),
    orders: new Map(),
    system: { platform: 0, issuance: 0 },
    nextSeq: 1,
    ledger: [],
    trades: [],
    pnlEvents: [],
    dirty: {
      accounts: new Set(),
      markets: new Set(),
      positions: new Set(),
      orders: new Set(),
      system: false,
    },
  };
}
