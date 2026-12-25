"use client";

import { RefreshCw } from "lucide-react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { useAction } from "@/hooks/use-action";
import type { CukcukSyncResult } from "@/lib/cukcuk/sync";
import { syncCukcukAction } from "@/server-actions/cukcuk.actions";

function summary({ counts, more }: CukcukSyncResult): string {
  const parts = [
    counts.created ? `${counts.created} hóa đơn mới` : "",
    counts.updated ? `${counts.updated} đã sửa` : "",
    counts.cancelled ? `${counts.cancelled} đã hủy` : "",
    counts.linked ? `${counts.linked} đã nhập từ trước` : "",
  ].filter(Boolean);
  return `${parts.length ? `Đã lấy ${parts.join(", ")}.` : "Không có hóa đơn mới."}${more ? " Vẫn còn, bấm lần nữa để lấy tiếp." : ""}`;
}

export function CukcukSyncButton() {
  const router = useRouter();
  const { execute, pending } = useAction<void, CukcukSyncResult>(syncCukcukAction, {
    successMessage: summary,
    onSuccess: (r) => {
      if (r.errors.length) {
        toast.error(`${r.errors.length} hóa đơn chưa ghi được`, {
          description: r.errors.slice(0, 3).map((e) => `${e.ref_no}: ${e.message}`).join(" · "),
        });
      }
      router.refresh();
    },
  });
  return (
    <Button type="button" variant="outline" size="sm" disabled={pending} onClick={() => execute()}>
      <RefreshCw className={pending ? "size-4 animate-spin" : "size-4"} />
      {pending ? "Đang đồng bộ…" : "Đồng bộ CukCuk"}
    </Button>
  );
}
