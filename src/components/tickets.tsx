"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import { Bot, CheckCircle2, ChevronDown, Clock3, Inbox, Loader2, Megaphone, MessageSquareText, Search, Send, Sparkles, Ticket, X } from "lucide-react";
import { supabaseBrowser } from "@/lib/supabase/client";
import { upsertConversation, useStore } from "@/lib/store";
import type { Contact, Conversation, ConversationStatus, Message, Priority } from "@/lib/types";
import { PageHeader } from "./app-shell";
import { useWorkspace } from "./workspace";
import { api, Avatar, Badge, cx, Empty, relTime, Segmented, StatCard, useNow } from "./ui";
import { SlaChip } from "./inbox/sla";
import { MessageBubble } from "./inbox/message-bubble";
import { formatPhone } from "@/lib/format";
import { EscalateDialog, type VtigerInfo } from "./escalate";

type Row = Conversation & { contact: Pick<Contact, "name" | "wa_id"> | null };

const STATUS_LABEL: Record<ConversationStatus, string> = { bot: "With bot", open: "Open", pending: "Pending", resolved: "Resolved" };
// Status colours: open = queue/warn, pending and bot = violet, resolved = neutral.
const statusTone = { bot: "violet", open: "amber", pending: "violet", resolved: "neutral" } as const;
const prioTone = { low: "neutral", normal: "neutral", high: "amber", urgent: "amber" } as const;

const sel = "h-11 appearance-none rounded-full bg-card pr-9 pl-4 text-[15px] font-medium shadow-(--shadow) outline-none";

type StatusFilter = "active" | ConversationStatus | "all";
const STATUS_FILTERS: { id: StatusFilter; label: string }[] = [
  { id: "active", label: "All active" },
  { id: "open", label: "Open" },
  { id: "pending", label: "Pending" },
  { id: "bot", label: "With bot" },
  { id: "resolved", label: "Resolved" },
  { id: "all", label: "Everything" },
];

function PillSelect({ value, onChange, label, children }: { value: string; onChange: (v: string) => void; label: string; children: React.ReactNode }) {
  return (
    <span className="relative">
      <select value={value} onChange={(e) => onChange(e.target.value)} aria-label={label} className={sel}>
        {children}
      </select>
      <ChevronDown className="pointer-events-none absolute top-1/2 right-3.5 size-4 -translate-y-1/2 text-muted" />
    </span>
  );
}

/** Headline counts for the current tenant filter (independent of the table filters). */
function useTicketStats(mvno: string, version: number) {
  const [stats, setStats] = useState({ open: 0, unassigned: 0, breached: 0, resolvedToday: 0 });
  useEffect(() => {
    const supabase = supabaseBrowser();
    const base = () => {
      let q = supabase.from("conversations").select("id", { count: "exact", head: true }).not("ticket_no", "is", null);
      if (mvno !== "all") q = q.eq("mvno_id", mvno);
      return q;
    };
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const nowIso = new Date().toISOString();
    void Promise.all([
      base().in("status", ["open", "pending"]),
      base().eq("status", "open").is("assignee_id", null),
      base().eq("status", "open").is("first_response_at", null).lt("sla_due_at", nowIso),
      base().eq("status", "resolved").gte("resolved_at", today.toISOString()),
    ]).then(([a, b, c, d]) => setStats({ open: a.count ?? 0, unassigned: b.count ?? 0, breached: c.count ?? 0, resolvedToday: d.count ?? 0 }));
  }, [mvno, version]);
  return stats;
}

export function TicketsView() {
  const { onEvent } = useWorkspace();
  const now = useNow(30_000);
  const s = useStore((s) => s);
  const mvnos = [...s.mvnos.values()];
  const [rows, setRows] = useState<Row[] | null>(null);
  const [status, setStatus] = useState<StatusFilter>("active");
  const [priority, setPriority] = useState<"all" | Priority>("all");
  const [mvno, setMvno] = useState("all");
  const [assignee, setAssignee] = useState("all");
  const [q, setQ] = useState("");
  const [version, setVersion] = useState(0);
  const [openId, setOpenId] = useState<string | null>(() => (typeof window === "undefined" ? null : new URLSearchParams(window.location.search).get("t")));
  const stats = useTicketStats(mvno, version);

  const load = useCallback(async () => {
    let query = supabaseBrowser()
      .from("conversations")
      .select("*, contact:contacts(name, wa_id)")
      .not("ticket_no", "is", null)
      .order("last_message_at", { ascending: false })
      .limit(500);
    if (status === "active") query = query.neq("status", "resolved");
    else if (status !== "all") query = query.eq("status", status);
    if (priority !== "all") query = query.eq("priority", priority);
    if (mvno !== "all") query = query.eq("mvno_id", mvno);
    if (assignee === "none") query = query.is("assignee_id", null);
    else if (assignee !== "all") query = query.eq("assignee_id", assignee);
    const { data } = await query;
    setRows((data ?? []) as Row[]);
    setVersion((v) => v + 1);
  }, [status, priority, mvno, assignee]);

  useEffect(() => {
    let t = setTimeout(() => void load(), 0);
    const off = onEvent((table) => {
      if (table !== "conversations") return;
      clearTimeout(t);
      t = setTimeout(() => void load(), 400);
    });
    return () => {
      off();
      clearTimeout(t);
    };
  }, [load, onEvent]);

  const shown = useMemo(() => {
    const term = q.trim().toLowerCase().replace(/^#/, "");
    if (!rows) return [];
    return rows.filter(
      (r) => !term || `${r.ticket_no} ${r.subject ?? ""} ${r.last_message_preview ?? ""} ${r.contact?.name ?? ""} ${r.contact?.wa_id ?? ""}`.toLowerCase().includes(term),
    );
  }, [rows, q]);

  const open = (id: string | null) => {
    setOpenId(id);
    const url = new URL(window.location.href);
    if (id) url.searchParams.set("t", id);
    else url.searchParams.delete("t");
    window.history.replaceState(null, "", url);
  };

  const people = [...s.profiles.values()].sort((a, b) => a.full_name.localeCompare(b.full_name));
  const multi = mvnos.length > 1;

  return (
    <div className="flex h-full flex-col overflow-y-auto px-3 pb-4 tab:pr-5 tab:pl-0">
      <PageHeader
        title="Tickets"
        subtitle="Chats that needed a person: handed over by the bot or assigned to an agent."
        actions={
          <Link href="/inbox?view=unassigned" className="flex h-11 items-center gap-2 rounded-full bg-on px-5 text-[15px] font-bold text-onink hover:bg-on/85">
            <Inbox className="size-4" /> Open queue
          </Link>
        }
      />

      <div className="mb-4 grid grid-cols-2 gap-3.5 mid:grid-cols-4">
        <StatCard inverted label="Open tickets" value={stats.open} hint="Open and pending" />
        <StatCard label="Waiting in queue" value={stats.unassigned} hint="Open, nobody assigned" />
        <StatCard label="SLA breached" value={stats.breached} hint="No first reply in time" />
        <StatCard label="Resolved today" value={stats.resolvedToday} hint="Since midnight" />
      </div>

      <div className="mb-4 flex flex-wrap items-center gap-2.5">
        <label className="flex h-11 w-full items-center gap-2.5 rounded-full bg-card px-4 shadow-(--shadow) sm:w-[300px]">
          <Search className="size-4 shrink-0 text-muted" />
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Ticket #, customer, number, subject" aria-label="Search tickets" className="w-full bg-transparent text-[15px] outline-none placeholder:text-muted" />
        </label>
        <PillSelect value={priority} onChange={(v) => setPriority(v as typeof priority)} label="Priority">
          <option value="all">Any priority</option>
          <option value="urgent">Urgent</option>
          <option value="high">High</option>
          <option value="normal">Normal</option>
          <option value="low">Low</option>
        </PillSelect>
        <PillSelect value={assignee} onChange={setAssignee} label="Assignee">
          <option value="all">Anyone</option>
          <option value="none">Unassigned</option>
          {people.map((p) => (
            <option key={p.id} value={p.id}>
              {p.full_name}
            </option>
          ))}
        </PillSelect>
        {multi && (
          <PillSelect value={mvno} onChange={setMvno} label="Tenant">
            <option value="all">All tenants</option>
            {mvnos.map((m) => (
              <option key={m.id} value={m.id}>
                {m.name}
              </option>
            ))}
          </PillSelect>
        )}
        <Segmented tone="on" label="Ticket status" className="min-w-0 flex-1" value={status} onChange={setStatus} options={STATUS_FILTERS} />
      </div>

      <section className="card flex min-h-[320px] flex-1 flex-col overflow-hidden">
        <div className="flex items-center justify-between px-5 pt-4 pb-2">
          <span className="text-[17px] font-bold">{STATUS_FILTERS.find((f) => f.id === status)?.label}</span>
          <span className="text-[14px] text-muted tabular-nums">{rows ? `${shown.length} ticket${shown.length === 1 ? "" : "s"}` : ""}</span>
        </div>
        {!rows ? (
          <div className="grid flex-1 place-items-center">
            <Loader2 className="size-5 animate-spin text-muted" />
          </div>
        ) : !shown.length ? (
          <Empty icon={<Ticket className="size-6" />} title="No tickets match" hint="Try another filter." />
        ) : (
          <div className="min-h-0 flex-1 overflow-auto px-2 pb-2">
            <table className="w-full min-w-[960px] text-[14px]">
              <thead className="sticky top-0 z-10 bg-card text-left text-[13px] font-bold text-muted">
                <tr>
                  {["Ticket", "Subject", "Customer", ...(multi ? ["Tenant"] : []), "Priority", "Status", "Assignee", "SLA", "Updated"].map((h) => (
                    <th key={h} className="border-b border-line px-3 py-3 font-bold whitespace-nowrap">
                      {h}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {shown.map((r) => {
                  const who = r.assignee_id ? s.profiles.get(r.assignee_id) : null;
                  return (
                    <tr
                      key={r.id}
                      onClick={() => open(r.id)}
                      onKeyDown={(e) => (e.key === "Enter" || e.key === " ") && (e.preventDefault(), open(r.id))}
                      tabIndex={0}
                      aria-label={`Ticket ${r.ticket_no}`}
                      className={cx("tab-label cursor-pointer border-b border-line outline-none last:border-0 focus-visible:bg-sunk", openId === r.id ? "bg-sunk" : "hover:bg-sunk/60")}
                    >
                      <td className="px-3 py-3.5 font-bold whitespace-nowrap tabular-nums">#{r.ticket_no}</td>
                      <td className="max-w-80 px-3 py-3.5">
                        <div className="truncate font-medium">{r.subject ?? <span className="text-muted">{r.last_message_preview ?? "–"}</span>}</div>
                      </td>
                      <td className="px-3 py-3.5">
                        <div className="flex items-center gap-2.5">
                          <Avatar name={r.contact?.name ?? r.contact?.wa_id ?? "?"} size={30} />
                          <div className="min-w-0">
                            <div className="truncate font-semibold">{r.contact?.name ?? "Unknown"}</div>
                            <div className="text-[12px] text-muted">{r.contact ? formatPhone(r.contact.wa_id) : ""}</div>
                          </div>
                        </div>
                      </td>
                      {multi && <td className="px-3 py-3.5 whitespace-nowrap text-muted">{s.mvnos.get(r.mvno_id)?.name}</td>}
                      <td className="px-3 py-3.5">
                        <Badge tone={prioTone[r.priority]}>{r.priority[0].toUpperCase() + r.priority.slice(1)}</Badge>
                      </td>
                      <td className="px-3 py-3.5">
                        <Badge tone={statusTone[r.status]}>{STATUS_LABEL[r.status]}</Badge>
                      </td>
                      <td className="px-3 py-3.5 whitespace-nowrap">{who ? who.full_name : <span className="text-muted">–</span>}</td>
                      <td className="px-3 py-3.5">{r.status === "open" ? <SlaChip conversation={r} now={now} compact /> : <span className="text-muted">–</span>}</td>
                      <td className="px-3 py-3.5 whitespace-nowrap text-muted">{relTime(r.last_message_at, now)}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {openId && <TicketDrawer id={openId} onClose={() => open(null)} onChanged={load} />}
    </div>
  );
}

function TicketDrawer({ id, onClose, onChanged }: { id: string; onClose: () => void; onChanged: () => void }) {
  const now = useNow(30_000);
  const { onEvent } = useWorkspace();
  const s = useStore((s) => s);
  const [t, setT] = useState<Row | null>(null);
  const [messages, setMessages] = useState<Message[] | null>(null);
  const [view, setView] = useState<"activity" | "transcript">("activity");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [escalating, setEscalating] = useState(false);

  const load = useCallback(async () => {
    const supabase = supabaseBrowser();
    const [{ data: conv }, { data: msgs }] = await Promise.all([
      supabase.from("conversations").select("*, contact:contacts(name, wa_id)").eq("id", id).single(),
      supabase.from("messages").select("*").eq("conversation_id", id).order("created_at").limit(1000),
    ]);
    setT(conv as Row);
    setMessages((msgs ?? []) as Message[]);
  }, [id]);

  useEffect(() => {
    let tm = setTimeout(() => void load(), 0);
    const off = onEvent((table, rec) => {
      if ((table === "conversations" && rec.id === id) || (table === "messages" && rec.conversation_id === id)) {
        clearTimeout(tm);
        tm = setTimeout(() => void load(), 250);
      }
    });
    const esc = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", esc);
    return () => {
      off();
      clearTimeout(tm);
      window.removeEventListener("keydown", esc);
    };
  }, [id, load, onEvent, onClose]);

  async function act(body: Record<string, unknown>, label: string) {
    setBusy(label);
    setError(null);
    try {
      const { conversation } = await api<{ conversation: Conversation }>(`/api/conversations/${id}/actions`, body);
      upsertConversation(conversation);
      await load();
      onChanged();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(null);
    }
  }

  async function setStatus(next: ConversationStatus) {
    if (!t || next === t.status) return;
    if (next === "resolved") return act({ action: "resolve", csat: true }, next);
    if (next === "pending") return act({ action: "pending" }, next);
    if (next === "bot") return act({ action: "return_to_bot" }, next);
    return act({ action: "reopen" }, next);
  }

  async function addNote() {
    if (!note.trim()) return;
    setBusy("note");
    try {
      await api(`/api/conversations/${id}/messages`, { text: note, internal: true });
      setNote("");
      await load();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(null);
    }
  }

  const team = t ? s.memberships.filter((m) => m.mvno_id === t.mvno_id).map((m) => s.profiles.get(m.user_id)).filter((p) => !!p) : [];
  const mins = (a: string | null, b: string | null) => (a && b ? Math.max(0, Math.round((+new Date(b) - +new Date(a)) / 60000)) : null);
  const fmt = (iso: string | null) => (iso ? new Date(iso).toLocaleString("en-GB", { dateStyle: "medium", timeStyle: "short" }) : "–");
  const timeline = (messages ?? []).filter((m) => m.type === "event" || m.is_internal);
  const breached = t?.sla_due_at && (t.first_response_at ? +new Date(t.first_response_at) : now) > +new Date(t.sla_due_at);

  // Portal to <body>: the app's main area is its own stacking layer, so a drawer rendered
  // inside it would sit under the top navbar.
  return createPortal(
    <div className="fixed inset-0 z-60 flex justify-end bg-black/25" onClick={onClose}>
      <aside
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-label="Ticket details"
        className="relative m-2 flex h-[calc(100%-1rem)] w-full max-w-140 flex-col overflow-hidden rounded-3xl bg-card shadow-2xl"
      >
        {!t ? (
          <div className="grid flex-1 place-items-center">
            <Loader2 className="size-5 animate-spin text-muted" />
          </div>
        ) : (
          <>
            <header className="border-b border-line px-6 pt-4 pb-5">
              {/* Toolbar row: identity left, actions right, never overlapping the title */}
              <div className="flex items-center gap-2">
                <span className="rounded-full bg-sunk px-2.5 py-1 text-xs font-semibold tabular-nums">{t.ticket_no ? `#${t.ticket_no}` : "Bot chat"}</span>
                <span className="inline-flex items-center gap-1.5 text-xs text-muted">
                  <span className="size-2 rounded-full" style={{ background: s.mvnos.get(t.mvno_id)?.brand_color }} />
                  {s.mvnos.get(t.mvno_id)?.name}
                </span>
                <Badge tone={prioTone[t.priority]} className="capitalize">
                  {t.priority}
                </Badge>
                <div className="ml-auto flex items-center gap-1">
                  <button
                    onClick={() => setEscalating(true)}
                    className="flex items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-medium ring-1 ring-black/10 transition hover:bg-sunk"
                    title="Email this ticket to the team that needs to act on it"
                  >
                    <Megaphone className="size-3.5" /> Escalate
                  </button>
                  <Link
                    href={`/inbox?c=${t.id}`}
                    className="flex items-center gap-1.5 rounded-full bg-on px-3.5 py-1.5 text-xs font-medium text-onink transition hover:bg-on/85"
                  >
                    <MessageSquareText className="size-3.5" /> Reply
                  </Link>
                  <button onClick={onClose} className="grid size-8 place-items-center rounded-full text-muted transition hover:bg-sunk hover:text-ink" aria-label="Close" title="Close (Esc)">
                    <X className="size-4.5" />
                  </button>
                </div>
              </div>

              <div className="mt-4 flex items-center gap-3">
                <Avatar name={t.contact?.name ?? t.contact?.wa_id ?? "?"} size={44} />
                <div className="min-w-0">
                  <h2 className="truncate text-[20px] leading-tight font-bold tracking-tight">{t.subject ?? `Chat with ${t.contact?.name ?? "customer"}`}</h2>
                  <p className="truncate text-[13px] text-muted">
                    {t.contact?.name ?? "Unknown"} · {t.contact ? formatPhone(t.contact.wa_id) : ""} · updated {relTime(t.last_message_at, now)} ago
                  </p>
                </div>
              </div>

              {/* Status */}
              <div className="mt-4 grid grid-cols-4 rounded-full bg-sunk p-1 text-[13px] font-semibold">
                {(["bot", "open", "pending", "resolved"] as const).map((st) => (
                  <button
                    key={st}
                    disabled={!!busy}
                    onClick={() => setStatus(st)}
                    className={cx("flex items-center justify-center gap-1.5 tab-label rounded-full py-2 transition", t.status === st ? "bg-on text-onink" : "text-muted hover:text-ink")}
                  >
                    {busy === st ? (
                      <Loader2 className="size-3.5 animate-spin" />
                    ) : st === "bot" ? (
                      <Bot className="size-3.5" />
                    ) : st === "resolved" ? (
                      <CheckCircle2 className="size-3.5" />
                    ) : st === "pending" ? (
                      <Clock3 className="size-3.5" />
                    ) : (
                      <Ticket className="size-3.5" />
                    )}
                    {STATUS_LABEL[st]}
                  </button>
                ))}
              </div>
              <div className="mt-3 grid grid-cols-2 gap-2">
                <label className="text-xs text-muted">
                  Priority
                  <select value={t.priority} onChange={(e) => act({ action: "priority", priority: e.target.value }, "priority")} className="mt-1 h-10 w-full rounded-full border border-line bg-card px-3.5 text-[14px] text-ink outline-none focus:border-ink/30">
                    {["low", "normal", "high", "urgent"].map((p) => (
                      <option key={p} value={p}>
                        {p[0].toUpperCase() + p.slice(1)}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="text-xs text-muted">
                  Assignee
                  <select value={t.assignee_id ?? ""} onChange={(e) => act({ action: "assign", userId: e.target.value || null }, "assign")} className="mt-1 h-10 w-full rounded-full border border-line bg-card px-3.5 text-[14px] text-ink outline-none focus:border-ink/30">
                    <option value="">Unassigned</option>
                    {team.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.full_name}
                      </option>
                    ))}
                  </select>
                </label>
              </div>
              {t.escalated_at && (
                <p className="mt-3 flex items-center gap-1.5 st-warn rounded-2xl px-3.5 py-2.5 text-[13px]">
                  <Megaphone className="size-3.5 shrink-0" /> Escalated to <b className="font-semibold">{t.escalated_to}</b> {relTime(t.escalated_at, now)} ago
                  {t.vtiger_ticket_id && (
                    <button
                      type="button"
                      onClick={async () => {
                        const j = (await (await fetch(`/api/conversations/${t.id}/vtiger`)).json()) as VtigerInfo;
                        if (j.existing?.url) window.open(j.existing.url, "_blank", "noopener");
                      }}
                      className="ml-auto shrink-0 font-semibold underline"
                    >
                      Open in vtiger
                    </button>
                  )}
                </p>
              )}
              {error && <p className="mt-2 text-xs text-danger">{error}</p>}
            </header>

            {escalating && (
              <EscalateDialog
                ticket={t}
                onClose={() => setEscalating(false)}
                onDone={async (conv) => {
                  upsertConversation(conv);
                  setEscalating(false);
                  await load();
                  onChanged();
                }}
              />
            )}
            <div className="flex-1 overflow-y-auto px-5 py-4">
              {/* Facts */}
              <div className="grid grid-cols-2 gap-2 text-[13px]">
                <Fact label="SLA due" value={fmt(t.sla_due_at)} sub={t.sla_due_at ? (breached ? "Breached" : "First reply target") : "Starts at handover"} tone={breached ? "red" : undefined} />
                <Fact label="Category" value={t.category ?? "–"} sub={t.sentiment ? `Sentiment: ${t.sentiment}` : undefined} />
                <Fact label="Opened" value={fmt(t.created_at)} sub={`${relTime(t.created_at, now)} ago`} />
                <Fact label="Handed to team" value={fmt(t.handoff_at)} sub={t.handoff_at ? undefined : "Bot only so far"} />
                <Fact
                  label="First response"
                  value={mins(t.handoff_at, t.first_response_at) !== null ? `${mins(t.handoff_at, t.first_response_at)} min` : t.handoff_at ? "Waiting" : "–"}
                  sub={t.sla_due_at ? (breached ? "SLA breached" : "Within SLA") : undefined}
                  tone={breached ? "red" : undefined}
                />
                <Fact label="Resolved" value={fmt(t.resolved_at)} sub={t.resolved_at ? `Took ${mins(t.created_at, t.resolved_at)} min` : undefined} />
                <Fact label="CSAT" value={t.csat_score ? `${"★".repeat(t.csat_score)}${"☆".repeat(5 - t.csat_score)}` : "–"} />
                <Fact label="Assigned to" value={t.assignee_id ? (s.profiles.get(t.assignee_id)?.full_name ?? "–") : "Unassigned"} />
              </div>

              {t.ai_summary && (
                <div className="mt-3 rounded-2xl bg-sunk p-3 text-[13px]">
                  <div className="mb-1 flex items-center gap-1.5 text-xs font-medium text-muted">
                    <Sparkles className="size-3.5" /> AI summary
                  </div>
                  {t.ai_summary}
                </div>
              )}

              {/* Activity / transcript */}
              <div className="mt-5 mb-2 flex gap-1 rounded-full bg-sunk p-1 text-[13px] font-semibold">
                {(["activity", "transcript"] as const).map((v) => (
                  <button key={v} onClick={() => setView(v)} className={cx("tab-label flex-1 rounded-full py-2", view === v ? "bg-on text-onink" : "text-muted hover:text-ink")}>
                    {v === "activity" ? `Activity & notes (${timeline.length})` : `Transcript (${(messages ?? []).filter((m) => !m.is_internal && m.type !== "event").length})`}
                  </button>
                ))}
              </div>

              {view === "activity" ? (
                <ol className="relative mt-3 space-y-3 border-l border-line pl-4">
                  {timeline.length === 0 && <li className="text-xs text-muted">No activity yet.</li>}
                  {timeline.map((m) => (
                    <li key={m.id} className="relative">
                      <span className={cx("absolute top-1.5 -left-5.25 size-2.5 rounded-full ring-4 ring-card", m.type === "event" ? "bg-mute" : "bg-noteink")} />
                      <div className="text-[11px] text-muted">
                        {fmt(m.created_at)} · {m.type === "event" ? "Event" : `Note by ${m.sender_id ? (s.profiles.get(m.sender_id)?.full_name ?? "Agent") : "Pax (bot)"}`}
                      </div>
                      <div className={cx("mt-0.5 text-[13px] whitespace-pre-wrap", m.type !== "event" && "rounded-2xl bg-note px-3 py-2 text-noteink")}>{m.body}</div>
                    </li>
                  ))}
                </ol>
              ) : (
                <div className="rounded-2xl bg-sunk p-3">
                  {(messages ?? [])
                    .filter((m) => !m.is_internal && m.type !== "event")
                    .map((m) => (
                      <MessageBubble key={m.id} m={m} authorName={m.sender_id ? s.profiles.get(m.sender_id)?.full_name : undefined} />
                    ))}
                </div>
              )}
            </div>

            <footer className="border-t border-line p-3">
              <div className="flex items-end gap-2 rounded-[22px] bg-note p-2 text-noteink">
                <textarea
                  rows={1}
                  value={note}
                  onChange={(e) => setNote(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" && !e.shiftKey) {
                      e.preventDefault();
                      void addNote();
                    }
                  }}
                  placeholder="Add an internal note, team only"
                  className="max-h-32 flex-1 resize-none bg-transparent px-2 py-1.5 text-[14px] outline-none placeholder:text-noteink/60"
                />
                <button onClick={addNote} disabled={!note.trim() || busy === "note"} className="grid size-9 place-items-center rounded-full bg-on text-onink disabled:opacity-40" aria-label="Add note">
                  {busy === "note" ? <Loader2 className="size-4 animate-spin" /> : <Send className="size-4" />}
                </button>
              </div>
            </footer>
          </>
        )}
      </aside>
    </div>,
    document.body,
  );
}

function Fact({ label, value, sub, tone }: { label: string; value: string; sub?: string; tone?: "red" }) {
  return (
    <div className="rounded-2xl bg-sunk px-3.5 py-2.5">
      <div className="text-[12px] font-semibold text-muted">{label}</div>
      <div className={cx("text-[14px] font-bold tabular-nums", tone === "red" && "text-danger")}>{value}</div>
      {sub && <div className={cx("text-[11px]", tone === "red" ? "text-danger" : "text-muted")}>{sub}</div>}
    </div>
  );
}
