"use client";

import {
  AlertTriangle,
  ArrowDownToLine,
  ArrowUpFromLine,
  Bell,
  Check,
  Newspaper,
  ShieldCheck,
  Trash2,
  TrendingUp,
  type LucideIcon,
} from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { useNotifications } from "@/lib/hooks/use-notifications";
import {
  relativeTime,
  type NotificationIcon,
  type NotificationItem,
} from "@/lib/notifications";
import { cn } from "@/lib/utils";

const icons: Record<NotificationIcon, LucideIcon> = {
  shield: ShieldCheck,
  check: Check,
  trend: TrendingUp,
  news: Newspaper,
  deposit: ArrowDownToLine,
  withdraw: ArrowUpFromLine,
  alert: AlertTriangle,
};

function itemTime(item: NotificationItem): string {
  if (item.createdAt !== null) {
    return relativeTime(item.createdAt);
  }
  return item.timeLabel ?? "";
}

export function NotificationsPanel({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const { items, unread, unreadIds, markRead, markAllRead, remove, removeAll } =
    useNotifications();

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent side="right" className="w-[min(90vw,24rem)] gap-0 p-0">
        <SheetHeader className="border-b border-line p-5 pr-12">
          <div className="flex items-center justify-between gap-3">
            <SheetTitle>Notifications</SheetTitle>
            <Badge variant="outline" className="text-[9px]">
              {unread} unread
            </Badge>
          </div>
          <SheetDescription className="text-xs">
            Deposits, withdrawals, and account updates.
          </SheetDescription>
        </SheetHeader>

        <div className="flex-1 overflow-y-auto">
          {items.length === 0 ? (
            <p className="px-5 py-12 text-center text-[13px] text-muted-foreground">
              No notifications.
            </p>
          ) : (
            <ul className="divide-y divide-line/60">
              {items.map((item) => (
                <NotificationRow
                  key={item.id}
                  item={item}
                  Icon={icons[item.icon]}
                  isRead={!unreadIds.includes(item.id)}
                  onMarkRead={markRead}
                  onRemove={remove}
                />
              ))}
            </ul>
          )}
        </div>

        <div className="flex gap-2 border-t border-line p-4">
          <Button
            type="button"
            variant="outline"
            className="flex-1"
            onClick={markAllRead}
            disabled={unread === 0}
          >
            <Bell aria-hidden="true" />
            {unread === 0 ? "All caught up" : "Mark all as read"}
          </Button>
          <Button
            type="button"
            variant="ghost"
            onClick={removeAll}
            disabled={items.length === 0}
            aria-label="Delete all notifications"
          >
            <Trash2 aria-hidden="true" />
            Clear
          </Button>
        </div>
      </SheetContent>
    </Sheet>
  );
}

function NotificationRow({
  item,
  Icon,
  isRead,
  onMarkRead,
  onRemove,
}: {
  item: NotificationItem;
  Icon: LucideIcon;
  isRead: boolean;
  onMarkRead: (id: string) => void;
  onRemove: (id: string) => void;
}) {
  return (
    <li
      className={cn(
        "flex gap-3 p-4 transition-colors",
        !isRead && "bg-primary/[0.04]",
      )}
    >
      <span
        className={cn(
          "mt-0.5 grid h-8 w-8 shrink-0 place-items-center rounded-lg border bg-panel-soft",
          item.tone === "error"
            ? "border-loss/30 text-loss"
            : item.tone === "success"
              ? "border-gain/30 text-gain"
              : "border-line text-brand",
        )}
      >
        <Icon className="h-3.5 w-3.5" aria-hidden="true" />
      </span>
      <div className="min-w-0 flex-1">
        <div className="flex items-start justify-between gap-2">
          <p className="text-[13px] font-semibold">{item.title}</p>
          <button
            type="button"
            onClick={() => onRemove(item.id)}
            aria-label={`Delete ${item.title} notification`}
            className="mt-0.5 rounded p-1 text-muted-foreground transition-colors hover:bg-foreground/[0.05] hover:text-loss"
          >
            <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
        </div>
        <p className="mt-0.5 text-[11px] leading-relaxed text-muted-foreground">
          {item.body}
        </p>
        <div className="mt-2 flex items-center justify-between gap-2">
          <span className="text-[10px] text-muted-foreground">
            {itemTime(item)}
          </span>
          {!isRead ? (
            <button
              type="button"
              onClick={() => onMarkRead(item.id)}
              className="text-[10px] font-semibold text-brand transition-colors hover:text-brand/80"
            >
              Mark as read
            </button>
          ) : (
            <span className="text-[10px] text-muted-foreground">Read</span>
          )}
        </div>
      </div>
    </li>
  );
}
