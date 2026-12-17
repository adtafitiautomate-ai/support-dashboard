"use client";

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { ArrowDown, ArrowLeft, Bot, CheckCircle2, ChevronDown, Clock3, Eye, Megaphone, PanelRight, RotateCcw } from "lucide-react";
import { supabaseBrowser } from "@/lib/supabase/client";
import { getState, setMessages, upsertConversation, useStore } from "@/lib/store";
import type { Conversation, Message, Priority } from "@/lib/types";
import { api, Avatar, Badge, Button, cx, Kbd, toast, useNow, type Tone } from "@/components/ui";
import { formatPhone } from "@/lib/format";
import { MessageBubble } from "./message-bubble";
import { Composer } from "./composer";
import { SlaChip } from "./sla";
import { EscalateDialog } from "@/components/escalate";


export function Thread({ conversation: c, onTogglePanel, onBack }: { conversation: Conversation; onTogglePanel: () => void; onBack?: () => void }) {
  const now = useNow(1000);
  const s = useStore((s) => s);
  const contact = s.contacts.get(c.contact_id);
  const mvno = s.mvnos.get(c.mvno_id);
  const messages = s.messages.get(c.id);
  const typing = s.typing.get(c.id);
  const others = [...s.presence.values()].filter((p) => p.viewing === c.id && p.user_id !== s.me?.id);
  const scroller = useRef<HTMLDivElement>(null);
  const [atBottom, setAtBottom] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [escalating, setEscalating] = useState(false);

  // Load history, then mark read.
  useEffect(() => {
    let alive = true;
    const supabase = supabaseBrowser();
    supabase
      .from("messages")
      .select("*")
      .eq("conversation_id", c.id)
      .order("created_at", { ascending: false })
      .limit(300)
      .then(({ data }) => alive && data && setMessages(c.id, (data as Message[]).reverse()));
    return () => {
      alive = false;
    };
  }, [c.id]);

  useEffect(() => {
    if (c.unread_count > 0 && c.status !== "bot") {
      upsertConversation({ ...c, unread_count: 0 });
      void supabaseBrowser().from("conversations").update({ unread_count: 0 }).eq("id", c.id);
    }
  }, [c]);

  // Stick to the bottom as messages stream in, unless the agent scrolled up.
  useLayoutEffect(() => {
    const el = scroller.current;
    if (el && atBottom) el.scrollTop = el.scrollHeight;
  }, [messages?.length, typing, atBottom]);

  async function act(body: Record<string, unknown>) {
    setError(null);
    try {
      const { conversation } = await api<{ conversation: Conversation }>(`/api/conversations/${c.id}/actions`, body);
      upsertConversation(conversation);
      return true;
    } catch (e) {
      setError((e as Error).message);
      return false;
    }
  }

  /** Assign, then offer Undo (puts the previous assignee back). */
  async function assign(userId: string | null) {
    const prev = c.assignee_id;
    if (!(await act({ action: "assign", userId }))) return;
    const who = userId === s.me?.id ? "you" : userId ? (s.profiles.get(userId)?.full_name.split(" ")[0] ?? "agent") : null;
    toast(who ? `Assigned to ${who}` : "Unassigned", () => void act({ action: "assign", userId: prev }));
  }

  /** Resolve, then offer Undo (reopens the chat). */
  async function resolve(csat: boolean) {
    if (await act({ action: "resolve", csat })) toast(csat ? "Resolved, survey sent" : "Resolved", () => void act({ action: "reopen" }));
  }

  // Keyboard shortcuts for the open thread.
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if ((e.target as HTMLElement).closest("input, textarea, select")) return;
      if (e.key === "e" && c.status !== "resolved") void resolve(true);
      if (e.key === "a" && c.assignee_id !== getState().me?.id) void assign(getState().me?.id ?? null);
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  const assignee = c.assignee_id ? s.profiles.get(c.assignee_id) : null;
  const team = s.memberships.filter((m) => m.mvno_id === c.mvno_id).map((m) => s.profiles.get(m.user_id)).filter(Boolean);
  const load = (uid: string) =>
    [...s.conversations.values()].filter((x) => x.assignee_id === uid && (x.status === "open" || x.status === "pending")).length;

  // Only messages that arrive while the chat is open get the entrance animation.
  const [openedAt] = useState(() => new Date().toISOString());

  const state: "bot" | "queue" | "agent" | "resolved" =
    c.status === "bot" ? "bot" : c.status === "resolved" ? "resolved" : !c.assignee_id ? "queue" : "agent";
  const banner = {
    bot: { cls: "st-bot", text: "The bot is handling this chat. Replying takes it over." },
    queue: { cls: "st-warn", text: "Waiting in the queue. Assign it or reply to pick it up." },
    agent: { cls: "st-ok", text: `Handled by ${assignee?.id === s.me?.id ? "you" : (assignee?.full_name ?? "an agent")}.` },
    resolved: { cls: "st-neutral", text: "Resolved. Replying reopens it." },
  }[state];
  const badge = {
    bot: { tone: "violet", label: "With bot" },
    queue: { tone: "amber", label: "In queue" },
    agent: { tone: "green", label: c.status === "pending" ? "Pending" : "With agent" },
    resolved: { tone: "neutral", label: "Resolved" },
  }[state] as { tone: Tone; label: string };

  let lastDay = "";

  return (
    <div className="flex h-full flex-col">
      {/* Header */}
      <header className="flex flex-wrap items-center gap-x-3 gap-y-2.5 px-3 py-3 sm:px-4">
        {onBack && (
          <button onClick={onBack} className="grid size-10 shrink-0 place-items-center rounded-full text-muted hover:bg-sunk hover:text-ink tab:hidden" aria-label="Back to chats">
            <ArrowLeft className="size-5" />
          </button>
        )}
        <Avatar name={contact?.name ?? contact?.wa_id ?? "?"} size={42} />
        <div className="min-w-0 flex-1">
          <div className="flex min-w-0 items-center gap-2">
            <span className="truncate text-[16px] font-bold">{contact?.name ?? (contact && formatPhone(contact.wa_id))}</span>
            <Badge tone={badge.tone}>{badge.label}</Badge>
            <span className="hidden sm:inline">
              <SlaChip conversation={c} now={now} />
            </span>
          </div>
          <div className="flex min-w-0 items-center gap-1 truncate text-[13px] text-muted">
            {contact && <span>{formatPhone(contact.wa_id)}</span>}
            {mvno && <span>, {mvno.name}</span>}
            {c.ticket_no && <span>, #{c.ticket_no}</span>}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <span className="relative hidden sm:block">
            <select
              value={c.priority}
              onChange={(e) => act({ action: "priority", priority: e.target.value as Priority })}
              aria-label="Priority"
              className={cx(
                "h-10 appearance-none rounded-full border border-line bg-transparent pr-9 pl-4 text-sm font-semibold outline-none",
                (c.priority === "urgent" || c.priority === "high") && "text-priority",
              )}
            >
              {["low", "normal", "high", "urgent"].map((p) => (
                <option key={p} value={p}>
                  {p[0].toUpperCase() + p.slice(1)}
                </option>
              ))}
            </select>
            <ChevronDown className="pointer-events-none absolute top-1/2 right-3 size-4 -translate-y-1/2 text-muted" />
          </span>

          {!assignee && s.me ? (
            <div className="flex">
              <Button className="rounded-r-none border-r-0 pr-3" onClick={() => void assign(s.me!.id)} title="Assign to me (a)">
                Assign to me
              </Button>
              <Dropdown label={<ChevronDown className="size-4" />} buttonClass="rounded-l-none px-2.5" align="right" ariaLabel="Assign to someone else">
                {(close) => team.map((p) => <TeamItem key={p!.id} p={p!} online={s.presence.has(p!.id) && p!.status === "online"} open={load(p!.id)} onPick={() => (close(), void assign(p!.id))} />)}
              </Dropdown>
            </div>
          ) : (
            <Dropdown
              ariaLabel="Change assignee"
              label={
                <>
                  <Avatar name={assignee?.full_name ?? "?"} size={22} /> <span className="hidden sm:inline">{assignee?.full_name.split(" ")[0]}</span>
                  <ChevronDown className="size-4 text-muted" />
                </>
              }
            >
              {(close) => (
                <>
                  {s.me && c.assignee_id !== s.me.id && (
                    <MenuItem onClick={() => (close(), void assign(s.me!.id))}>
                      Assign to me <Kbd>a</Kbd>
                    </MenuItem>
                  )}
                  {team.map((p) => (
                    <TeamItem key={p!.id} p={p!} online={s.presence.has(p!.id) && p!.status === "online"} open={load(p!.id)} onPick={() => (close(), void assign(p!.id))} />
                  ))}
                  {c.assignee_id && <MenuItem onClick={() => (close(), void assign(null))}>Unassign</MenuItem>}
                </>
              )}
            </Dropdown>
          )}

          <Button onClick={() => setEscalating(true)} title={c.escalated_to ? `Escalated to ${c.escalated_to}` : "Escalate: email a team or create a vtiger ticket"}>
            <Megaphone className={cx("size-4", c.escalated_at && "text-priority")} /> <span className="hidden sm:inline">Escalate</span>
          </Button>

          {c.status === "resolved" ? (
            <Button variant="primary" onClick={() => void act({ action: "reopen" }).then((ok) => ok && toast("Reopened"))}>
              <RotateCcw className="size-4" /> Reopen
            </Button>
          ) : (
            <div className="flex">
              <Button variant="primary" className="rounded-r-none pr-3" onClick={() => void resolve(true)} title="Resolve and send CSAT survey (e)">
                Resolve
              </Button>
              <Dropdown label={<ChevronDown className="size-4" />} buttonClass="rounded-l-none border-l border-onink/20 pl-2 pr-2.5" align="right" primary ariaLabel="More resolve options">
                {(close) => (
                  <>
                    <MenuItem onClick={() => (close(), void resolve(false))}>
                      <CheckCircle2 className="size-4" /> Resolve without survey
                    </MenuItem>
                    {c.status !== "pending" && (
                      <MenuItem onClick={() => (close(), void act({ action: "pending" }).then((ok) => ok && toast("Marked as waiting on customer")))}>
                        <Clock3 className="size-4" /> Waiting on customer
                      </MenuItem>
                    )}
                    {c.status !== "bot" && (
                      <MenuItem onClick={() => (close(), void act({ action: "return_to_bot" }).then((ok) => ok && toast("Handed back to the bot")))}>
                        <Bot className="size-4" /> Hand back to bot
                      </MenuItem>
                    )}
                  </>
                )}
              </Dropdown>
            </div>
          )}
          {escalating && (
            <EscalateDialog
              ticket={c}
              onClose={() => setEscalating(false)}
              onDone={(conv) => {
                upsertConversation(conv);
                setEscalating(false);
                toast(conv.escalated_to ? `Escalated to ${conv.escalated_to}` : "Escalated");
              }}
            />
          )}
          <button
            onClick={onTogglePanel}
            className="grid size-10 place-items-center rounded-full border border-line text-muted hover:bg-sunk hover:text-ink"
            aria-label="Show or hide customer profile"
            title="Customer profile ( ] )"
          >
            <PanelRight className="size-4" />
          </button>
        </div>
      </header>

      {/* State banner: what is happening with this chat right now. */}
      <div className={cx("flex items-center gap-2 px-4 py-2 text-[13px] font-medium", banner.cls)}>
        {state === "bot" && <Bot className="size-4 shrink-0" />}
        {banner.text}
      </div>
      {(others.length > 0 || error) && (
        <div className="space-y-1 border-b border-line px-4 py-1.5 text-[13px]">
          {others.length > 0 && (
            <div className="flex items-center gap-1.5 text-priority">
              <Eye className="size-4" /> {others.map((o) => o.name.split(" ")[0]).join(", ")} {others.length > 1 ? "are" : "is"} also viewing this conversation
            </div>
          )}
          {error && <div className="text-danger">{error}</div>}
        </div>
      )}

      {/* Messages */}
      <div
        ref={scroller}
        onScroll={(e) => {
          const el = e.currentTarget;
          setAtBottom(el.scrollHeight - el.scrollTop - el.clientHeight < 80);
        }}
        className="chat-wallpaper relative flex-1 overflow-y-auto px-4 py-4 sm:px-5"
      >
        {!messages && <div className="py-10 text-center text-sm text-muted">Loading…</div>}
        {messages?.map((m) => {
          const day = new Date(m.created_at).toDateString();
          const showDay = day !== lastDay;
          lastDay = day;
          return (
            <div key={m.id} className={m.created_at > openedAt ? "msg-in" : undefined}>
              {showDay && (
                <div className="my-3 flex justify-center">
                  <span className="rounded-full bg-sunk px-3 py-0.5 text-[12px] font-semibold text-muted">{dayLabel(m.created_at)}</span>
                </div>
              )}
              <MessageBubble m={m} mine={!!m.sender_id && m.sender_id === s.me?.id} authorName={m.sender_id ? s.profiles.get(m.sender_id)?.full_name : undefined} />
            </div>
          );
        })}
        {typing && (
          <div className="my-1 flex justify-end">
            <div className="flex items-center gap-1.5 rounded-[18px] bg-sunk px-3.5 py-2 text-[13px] text-muted">
              {typing.name.split(" ")[0]} is typing
              <span className="flex gap-0.5">
                <span className="typing-dot size-1 rounded-full bg-muted" />
                <span className="typing-dot size-1 rounded-full bg-muted" />
                <span className="typing-dot size-1 rounded-full bg-muted" />
              </span>
            </div>
          </div>
        )}
        {!atBottom && (
          <button
            onClick={() => {
              setAtBottom(true);
              scroller.current?.scrollTo({ top: scroller.current.scrollHeight, behavior: "smooth" });
            }}
            className="sticky bottom-2 left-full grid size-10 place-items-center rounded-full bg-card shadow-(--shadow)"
            aria-label="Jump to latest message"
          >
            <ArrowDown className="size-4" />
          </button>
        )}
      </div>

      <Composer conversation={c} />
    </div>
  );
}

function TeamItem({ p, online, open, onPick }: { p: { id: string; full_name: string }; online: boolean; open: number; onPick: () => void }) {
  return (
    <MenuItem onClick={onPick}>
      <Avatar name={p.full_name} size={22} online={online} />
      <span className="flex-1">{p.full_name}</span>
      <span className="text-[12px] text-muted">{open} open</span>
    </MenuItem>
  );
}

function dayLabel(iso: string) {
  const d = new Date(iso);
  const today = new Date();
  const y = new Date(Date.now() - 86_400_000);
  if (d.toDateString() === today.toDateString()) return "Today";
  if (d.toDateString() === y.toDateString()) return "Yesterday";
  return d.toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short" });
}

export function Dropdown({
  label,
  children,
  align = "left",
  buttonClass,
  primary,
  ariaLabel,
  up,
}: {
  label: React.ReactNode;
  children: (close: () => void) => React.ReactNode;
  align?: "left" | "right";
  buttonClass?: string;
  primary?: boolean;
  ariaLabel?: string;
  up?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => !ref.current?.contains(e.target as Node) && setOpen(false);
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => (document.removeEventListener("mousedown", onDown), document.removeEventListener("keydown", onKey));
  }, [open]);
  return (
    <div className="relative" ref={ref}>
      <Button variant={primary ? "primary" : "secondary"} className={buttonClass} onClick={() => setOpen((o) => !o)} aria-label={ariaLabel} aria-expanded={open}>
        {label}
      </Button>
      {open && (
        <div
          className={cx(
            "absolute z-40 max-h-80 min-w-60 overflow-y-auto rounded-[18px] bg-card p-1.5 shadow-[0_12px_32px_rgb(0_0_0/0.14)] ring-1 ring-line",
            up ? "bottom-12" : "top-12",
            align === "right" ? "right-0" : "left-0",
          )}
        >
          {children(() => setOpen(false))}
        </div>
      )}
    </div>
  );
}

export function MenuItem({ children, onClick }: { children: React.ReactNode; onClick: () => void }) {
  return (
    <button onClick={onClick} className="flex min-h-10 w-full items-center gap-2.5 rounded-xl px-3 py-2 text-left text-sm font-medium hover:bg-sunk">
      {children}
    </button>
  );
}
