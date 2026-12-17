"use client";

import { Bot, Eye, Flame, Frown } from "lucide-react";
import { getState, useStore } from "@/lib/store";
import type { Conversation } from "@/lib/types";
import { Avatar, cx, relTime, useNow } from "@/components/ui";
import { formatPhone, initials } from "@/lib/format";
import { SlaChip } from "./sla";

export type InboxView = "live" | "mine" | "unassigned" | "all" | "bot" | "resolved";

export const VIEWS: { id: InboxView; label: string }[] = [
  { id: "live", label: "All chats" },
  { id: "unassigned", label: "Queue" },
  { id: "mine", label: "Mine" },
  { id: "all", label: "With agents" },
  { id: "bot", label: "With bot" },
  { id: "resolved", label: "Resolved" },
];

const priorityRank = { urgent: 0, high: 1, normal: 2, low: 3 } as const;

export function inView(c: Conversation, view: InboxView, me: string | undefined) {
  switch (view) {
    case "live":
      return c.status !== "resolved";
    case "mine":
      return (c.status === "open" || c.status === "pending") && c.assignee_id === me;
    case "unassigned":
      return c.status === "open" && !c.assignee_id;
    case "all": // "With agents"
      return c.status === "open" || c.status === "pending";
    case "bot":
      return c.status === "bot";
    case "resolved":
      return c.status === "resolved";
  }
}

export function filterConversations(s: ReturnType<typeof getState>, view: InboxView, mvno: string, query: string) {
  const q = query.trim().toLowerCase();
  const me = s.me?.id;
  const out: Conversation[] = [];
  for (const c of s.conversations.values()) {
    if (!inView(c, view, me)) continue;
    if (mvno !== "all" && c.mvno_id !== mvno) continue;
    if (q) {
      const contact = s.contacts.get(c.contact_id);
      const hay = `${contact?.name ?? ""} ${contact?.wa_id ?? ""} ${c.subject ?? ""} ${c.last_message_preview ?? ""} ${c.ticket_no ? `#${c.ticket_no}` : ""}`.toLowerCase();
      if (!hay.includes(q)) continue;
    }
    out.push(c);
  }
  // The queue is triaged: urgency first, then oldest waiting. Other views: most recent first.
  if (view === "unassigned") {
    out.sort(
      (a, b) =>
        priorityRank[a.priority] - priorityRank[b.priority] ||
        (a.sla_due_at ?? a.last_message_at).localeCompare(b.sla_due_at ?? b.last_message_at),
    );
  } else out.sort((a, b) => b.last_message_at.localeCompare(a.last_message_at));
  return out;
}

export function ConversationList(props: { list: Conversation[]; view: InboxView; selected: string | null; onSelect: (id: string) => void }) {
  const now = useNow(10_000);
  const s = useStore((s) => s);
  const multi = s.mvnos.size > 1;
  const viewers = new Map<string, string[]>();
  for (const p of s.presence.values()) {
    if (p.viewing && p.user_id !== s.me?.id) viewers.set(p.viewing, [...(viewers.get(p.viewing) ?? []), p.name]);
  }

  return (
    <aside className="card flex w-full shrink-0 flex-col overflow-hidden tab:w-[320px]">
      <div className="flex items-center justify-between px-5 pt-4 pb-2">
        <span className="text-[15px] font-medium text-muted">{VIEWS.find((v) => v.id === props.view)?.label}</span>
        <span className="text-[14px] text-muted tabular-nums">{props.list.length}</span>
      </div>
      <ul className="flex-1 overflow-y-auto px-2.5 pb-2.5">
        {props.list.length === 0 && (
          <li className="p-8 text-center text-sm text-muted">{props.view === "unassigned" ? "Queue is clear" : "Nothing here"}</li>
        )}
        {props.list.map((c) => {
          const contact = s.contacts.get(c.contact_id);
          const mvno = s.mvnos.get(c.mvno_id);
          const assignee = c.assignee_id ? s.profiles.get(c.assignee_id) : null;
          const watching = viewers.get(c.id);
          const active = c.id === props.selected;
          return (
            <li key={c.id}>
              <button
                onClick={() => props.onSelect(c.id)}
                aria-current={active ? "true" : undefined}
                className={cx("tab-label flex w-full gap-3 rounded-[18px] px-3 py-3 text-left", active ? "bg-sunk" : "hover:bg-sunk/60")}
              >
                <Avatar name={contact?.name ?? contact?.wa_id ?? "?"} size={42} />
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-1.5">
                    <span className="truncate text-[15px] font-bold">{contact?.name ?? (contact ? formatPhone(contact.wa_id) : "…")}</span>
                    {c.priority === "urgent" && <Flame className="size-3.5 shrink-0 text-priority" aria-label="Urgent" />}
                    <span className="ml-auto shrink-0 text-[12px] text-muted tabular-nums">{relTime(c.last_message_at, now)}</span>
                  </div>
                  <div className="mt-0.5 flex items-center gap-1.5">
                    {c.status === "bot" && <Bot className="size-3.5 shrink-0 text-muted" aria-label="With bot" />}
                    <span className={cx("truncate text-[14px]", c.unread_count ? "font-medium text-ink" : "text-muted")}>
                      {c.subject ?? c.last_message_preview ?? "…"}
                    </span>
                    {c.unread_count > 0 && (
                      <span className="ml-auto grid h-5 min-w-5 shrink-0 place-items-center rounded-full bg-unread px-1 text-[11px] font-bold text-white">
                        {c.unread_count}
                      </span>
                    )}
                  </div>
                  <div className="mt-1 flex items-center gap-2 text-[12px] text-muted">
                    {mvno && multi && <span className="truncate">{mvno.name}</span>}
                    {c.ticket_no && <span>#{c.ticket_no}</span>}
                    {(c.priority === "high" || c.priority === "urgent") && (
                      <span className="font-bold text-priority">{c.priority === "urgent" ? "Urgent" : "High"}</span>
                    )}
                    {c.sentiment === "negative" && <Frown className="size-3.5 shrink-0 text-priority" aria-label="Negative sentiment" />}
                    {c.status === "open" && <SlaChip conversation={c} now={now} compact />}
                    {c.csat_score && <span>★ {c.csat_score}</span>}
                    <span className="ml-auto flex shrink-0 items-center gap-1.5">
                      {watching && (
                        <span className="flex items-center gap-0.5" title={`${watching.join(", ")} viewing`}>
                          <Eye className="size-3.5" /> {watching.length}
                        </span>
                      )}
                      {assignee && (
                        <span className="rounded-full bg-on px-1.5 text-[11px] leading-[18px] font-bold text-onink" title={`Assigned to ${assignee.full_name}`}>
                          {initials(assignee.full_name)}
                        </span>
                      )}
                    </span>
                  </div>
                </div>
              </button>
            </li>
          );
        })}
      </ul>
    </aside>
  );
}
