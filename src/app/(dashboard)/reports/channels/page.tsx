import Link from "next/link";
import { CukcukSyncButton } from "@/components/orders/cukcuk-sync-button";
import { DateRangeFilter, EmptyState, Forbidden, PageHeader } from "@/components/shared";
import { Button } from "@/components/ui/button";
import { Table, TableBody, TableCell, TableFooter, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { requireAuth } from "@/lib/auth";
import { formatDate, formatPercent, formatVND, formatVNDCompact } from "@/lib/format";
import { getCukcukSyncState, getSalesByChannel } from "@/lib/queries/channels.queries";
import { addDaysISO, getAppTimezone, localTodayISO } from "@/lib/queries/orders.queries";
import { cn } from "@/lib/utils";
import { SALES_CHANNELS, SALES_CHANNEL_LABELS, type SalesChannelKey, type SalesChannelRow } from "@/types/cukcuk";

export const metadata = { title: "Doanh thu theo nhóm | Restaurant ERP" };
export const dynamic = "force-dynamic";

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const COLORS: Record<SalesChannelKey, string> = {
  omakase: "bg-rose-600",
  takeaway: "bg-sky-600",
  alacarte: "bg-emerald-600",
  drink: "bg-amber-500",
};

type Totals = Pick<SalesChannelRow, "gross" | "net" | "cogs" | "costed_net">;
const total = (rows: SalesChannelRow[]): Totals =>
  rows.reduce<Totals>(
    (s, r) => ({ gross: s.gross + r.gross, net: s.net + r.net, cogs: s.cogs + r.cogs, costed_net: s.costed_net + r.costed_net }),
    { gross: 0, net: 0, cogs: 0, costed_net: 0 }
  );
const share = (part: number, whole: number) => (whole > 0 ? formatPercent((part / whole) * 100, 0) : "–");

/** % giá vốn chỉ tính trên các món đã có định lượng, tránh thấp giả khi thiếu công thức. */
function CostCell({ t }: { t: Totals }) {
  if (t.costed_net <= 0) return <span className="text-muted-foreground">Chưa có</span>;
  const pct = (t.cogs / t.costed_net) * 100;
  return (
    <span className={cn("font-medium", pct > 35 ? "text-red-600" : pct >= 30 ? "text-amber-600" : "text-emerald-600")}>
      {formatPercent(pct, 0)}
    </span>
  );
}

export default async function ChannelsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { role, authorized } = await requireAuth(["owner", "manager"]);
  if (!authorized) return <Forbidden requiredRoles={["owner", "manager"]} currentRole={role} />;

  const params = await searchParams;
  const pick = (v: string | string[] | undefined) => {
    const s = Array.isArray(v) ? v[0] : v;
    return s && DATE_RE.test(s) ? s : undefined;
  };
  const timeZone = await getAppTimezone();
  const today = localTodayISO(timeZone);
  const from = pick(params.from) ?? pick(params.to) ?? today;
  const to = pick(params.to) ?? (pick(params.from) ? today : from);

  const [rows, sync] = await Promise.all([getSalesByChannel(from, to), getCukcukSyncState()]);
  const all = total(rows);
  const oneDay = from === to;
  const days = [...new Set(rows.map((r) => r.sale_date))].sort().reverse();
  const dayLink = (d: string) => `/reports/channels?from=${d}&to=${d}`;

  return (
    <div className="space-y-6">
      <PageHeader
        title="Doanh thu theo nhóm"
        description={oneDay ? `Ngày ${formatDate(from)}` : `Từ ${formatDate(from)} đến ${formatDate(to)}`}
        actions={<CukcukSyncButton />}
      />

      <p className="text-sm text-muted-foreground">
        {sync.lastOk
          ? `CukCuk cập nhật lúc ${new Intl.DateTimeFormat("vi-VN", { timeZone, hour: "2-digit", minute: "2-digit", day: "2-digit", month: "2-digit" }).format(new Date(sync.lastOk))}.`
          : "Chưa đồng bộ CukCuk lần nào."}
        {sync.more && " Đang lấy dần hóa đơn cũ, số liệu chưa đủ."}
        {sync.error && <span className="font-medium text-red-600"> {sync.error}</span>}
        {sync.failedInvoices > 0 && (
          <span className="font-medium text-red-600"> {sync.failedInvoices} hóa đơn chưa ghi được.</span>
        )}
      </p>

      {oneDay && (
        <div className="flex gap-2">
          <Button asChild variant="outline" size="sm">
            <Link href={dayLink(addDaysISO(from, -1))}>← Ngày trước</Link>
          </Button>
          {from < today && (
            <Button asChild variant="outline" size="sm">
              <Link href={dayLink(addDaysISO(from, 1))}>Ngày sau →</Link>
            </Button>
          )}
        </div>
      )}
      <DateRangeFilter key={`${from}:${to}`} from={from} to={to} idPrefix="channels" />

      {rows.length === 0 ? (
        <EmptyState title="Chưa có doanh thu" description="Không có đơn hoàn tất trong khoảng ngày này." />
      ) : (
        <>
          <section className="space-y-3 rounded-lg border bg-card p-4">
            <p className="text-3xl font-semibold tabular-nums">{formatVND(all.gross)}</p>
            <p className="text-sm text-muted-foreground">Gồm thuế, đã trừ giảm giá</p>
            <div className="flex h-10 overflow-hidden rounded" aria-hidden>
              {SALES_CHANNELS.map((c) => {
                const t = total(rows.filter((r) => r.channel === c));
                return <div key={c} className={COLORS[c]} style={{ width: `${all.gross > 0 ? (t.gross / all.gross) * 100 : 0}%` }} />;
              })}
            </div>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Nhóm</TableHead>
                  <TableHead className="text-right">Doanh thu</TableHead>
                  <TableHead className="text-right">Tỷ lệ</TableHead>
                  <TableHead className="text-right">% cost</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {SALES_CHANNELS.map((c) => {
                  const t = total(rows.filter((r) => r.channel === c));
                  return (
                    <TableRow key={c}>
                      <TableCell>
                        <span className={cn("mr-2 inline-block size-3 rounded-sm", COLORS[c])} />
                        {SALES_CHANNEL_LABELS[c]}
                      </TableCell>
                      <TableCell className="text-right tabular-nums">{formatVNDCompact(t.gross)}</TableCell>
                      <TableCell className="text-right tabular-nums">{share(t.gross, all.gross)}</TableCell>
                      <TableCell className="text-right tabular-nums">
                        <CostCell t={t} />
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
              <TableFooter>
                <TableRow>
                  <TableCell>Tổng</TableCell>
                  <TableCell className="text-right tabular-nums">{formatVNDCompact(all.gross)}</TableCell>
                  <TableCell />
                  <TableCell className="text-right tabular-nums">
                    <CostCell t={all} />
                  </TableCell>
                </TableRow>
              </TableFooter>
            </Table>
            <p className="text-sm text-muted-foreground">
              % cost tính trên doanh thu chưa thuế của món đã có định lượng và giá vốn, hiện là {share(all.costed_net, all.net)} doanh thu.
            </p>
          </section>

          {!oneDay && (
            <section className="rounded-lg border bg-card p-4">
              <h2 className="mb-2 text-lg font-semibold">Từng ngày</h2>
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Ngày</TableHead>
                    <TableHead className="text-right">Tổng</TableHead>
                    {SALES_CHANNELS.map((c) => (
                      <TableHead key={c} className="text-right">
                        {SALES_CHANNEL_LABELS[c]}
                      </TableHead>
                    ))}
                    <TableHead className="text-right">% cost</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {days.map((d) => {
                    const dayRows = rows.filter((r) => r.sale_date === d);
                    const t = total(dayRows);
                    return (
                      <TableRow key={d}>
                        <TableCell>
                          <Link href={dayLink(d)} className="underline underline-offset-4">
                            {formatDate(d)}
                          </Link>
                        </TableCell>
                        <TableCell className="text-right font-medium tabular-nums">{formatVNDCompact(t.gross)}</TableCell>
                        {SALES_CHANNELS.map((c) => (
                          <TableCell key={c} className="text-right tabular-nums">
                            {share(total(dayRows.filter((r) => r.channel === c)).gross, t.gross)}
                          </TableCell>
                        ))}
                        <TableCell className="text-right tabular-nums">
                          <CostCell t={t} />
                        </TableCell>
                      </TableRow>
                    );
                  })}
                </TableBody>
              </Table>
            </section>
          )}
        </>
      )}
    </div>
  );
}
