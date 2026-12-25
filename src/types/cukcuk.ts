export const SALES_CHANNELS = ["omakase", "takeaway", "alacarte", "drink"] as const;
export type SalesChannelKey = (typeof SALES_CHANNELS)[number];

export const SALES_CHANNEL_LABELS: Record<SalesChannelKey, string> = {
  omakase: "Omakase",
  takeaway: "Takeaway",
  alacarte: "À la carte",
  drink: "Đồ uống",
};

export interface SalesChannelRow {
  sale_date: string;
  channel: SalesChannelKey;
  /** Gồm thuế. */
  gross: number;
  /** Chưa thuế, đã trừ giảm giá. */
  net: number;
  cogs: number;
  /** Phần doanh thu chưa thuế của các món đã có giá vốn. */
  costed_net: number;
}

export interface CukcukSyncState {
  lastOk: string | null;
  error: string | null;
  more: boolean;
  failedInvoices: number;
}
