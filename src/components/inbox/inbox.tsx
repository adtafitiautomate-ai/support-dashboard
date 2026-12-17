"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ChevronDown, MessagesSquare, PenSquare, Search } from "lucide-react";
import { useStore } from "@/lib/store";
import { useWorkspace } from "@/components/workspace";
import { PageHeader } from "@/components/app-shell";
import { cx, Empty, Kbd, Segmented, useIsNarrow } from "@/components/ui";
import { ConversationList, filterConversations, inView, VIEWS, type InboxView } from "./conversation-list";
import { Thread } from "./thread";
import { ContextPanel } from "./context-panel";
import { NewConversation } from "./new-conversation";

export function Inbox() {
  const { setViewing } = useWorkspace();
  // Deep link: /inbox?view=mine|unassigned (e.g. from the follow-up banner).
  const [view, setView] = useState<InboxView>(() => {
    const v = typeof window === "undefined" ? null : new URLSearchParams(window.location.search).get("view");
    return v === "mine" || v === "unassigned" ? v : "live";
  });
  const [mvnoFilter, setMvnoFilter] = useState<string>("all");
  const [query, setQuery] = useState("");
  // Deep link: /inbox?c=<conversationId>. Inbox only renders client-side (behind the workspace gate).
  const [selected, setSelected] = useState<string | null>(() =>
    typeof window === "undefined" ? null : new URLSearchParams(window.location.search).get("c"),
  );
  const [showPanel, setShowPanel] = useState(true);
  const narrow = useIsNarrow();
  const [mobilePanel, setMobilePanel] = useState(false);
  const [composing, setComposing] = useState(false);
  const search = useRef<HTMLInputElement>(null);

  const select = useCallback(
    (id: string | null) => {
      setSelected(id);
      setViewing(id);
      const url = new URL(window.location.href);
      if (id) url.searchParams.set("c", id);
      else url.searchParams.delete("c");
      window.history.replaceState(null, "", url);
    },
    [setViewing],
  );

  useEffect(() => () => setViewing(null), [setViewing]);

  const s = useStore((s) => s);
  const list = useMemo(
    () => filterConversations(s, view, mvnoFilter, query),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [s.version, view, mvnoFilter, query],
  );
  const counts = Object.fromEntries(
    VIEWS.map((v) => [v.id, [...s.conversations.values()].filter((c) => inView(c, v.id, s.me?.id) && (mvnoFilter === "all" || c.mvno_id === mvnoFilter)).length]),
  ) as Record<InboxView, number>;
  const mvnos = [...s.mvnos.values()];

  // j / k move through the list, Esc closes, Ctrl/⌘+K searches, ] toggles the profile card.
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        search.current?.focus();
        return;
      }
      const t = e.target as HTMLElement;
      if (t.closest("input, textarea, select, [contenteditable]")) return;
      if (e.key === "j" || e.key === "k") {
        const idx = list.findIndex((c) => c.id === selected);
        const next = list[Math.min(list.length - 1, Math.max(0, idx + (e.key === "j" ? 1 : -1)))];
        if (next) select(next.id);
      } else if (e.key === "Escape") select(null);
      else if (e.key === "]") setShowPanel((v) => !v);
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [list, selected, select]);

  const conversation = selected ? s.conversations.get(selected) : undefined;

  return (
    <div className="flex h-full flex-col px-3 pb-3 tab:pr-5 tab:pb-4 tab:pl-0">
      {/* On phones an open chat takes the whole screen (WhatsApp-style). */}
      <div className={cx(selected && "hidden tab:block")}>
        <PageHeader
          title="Messages"
          subtitle={<>Real-time WhatsApp conversations across {mvnos.length} tenant{mvnos.length === 1 ? "" : "s"}.</>}
          actions={
            <button
              onClick={() => setComposing(true)}
              className="flex h-11 items-center gap-2 rounded-full bg-card px-5 text-[15px] font-semibold shadow-(--shadow) hover:bg-sunk"
            >
              <PenSquare className="size-4" /> New message
            </button>
          }
        />

        <div className="mb-4 flex flex-wrap items-center gap-2.5">
          <label className="flex h-11 w-full items-center gap-2.5 rounded-full bg-card px-4 shadow-(--shadow) sm:w-[340px]">
            <Search className="size-4 shrink-0 text-muted" />
            <input
              ref={search}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search messages"
              aria-label="Search messages"
              className="w-full bg-transparent text-[15px] outline-none placeholder:text-muted"
            />
            <span className="hidden sm:inline">
              <Kbd>Ctrl K</Kbd>
            </span>
          </label>
          {mvnos.length > 1 && (
            <span className="relative">
              <select
                value={mvnoFilter}
                onChange={(e) => setMvnoFilter(e.target.value)}
                aria-label="Tenant"
                className="h-11 appearance-none rounded-full bg-card pr-10 pl-4 text-[15px] font-medium shadow-(--shadow) outline-none"
              >
                <option value="all">All tenants</option>
                {mvnos.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.name}
                  </option>
                ))}
              </select>
              <ChevronDown className="pointer-events-none absolute top-1/2 right-3.5 size-4 -translate-y-1/2 text-muted" />
            </span>
          )}
          <Segmented
            tone="on"
            label="Filter chats"
            className="min-w-0 flex-1"
            value={view}
            onChange={setView}
            options={VIEWS.map((v) => ({
              id: v.id,
              label: (
                <>
                  {v.label}
                  <span className="tabular-nums opacity-60">{counts[v.id]}</span>
                </>
              ),
            }))}
          />
        </div>
      </div>

      <div className="flex min-h-0 flex-1 gap-4">
        <div className={cx("min-h-0 w-full tab:flex tab:w-auto", selected ? "hidden" : "flex")}>
          <ConversationList list={list} view={view} selected={selected} onSelect={select} />
        </div>
        <section className={cx("card min-w-0 flex-1 flex-col overflow-hidden tab:min-w-[420px]", selected ? "flex" : "hidden tab:flex")}>
          {conversation ? (
            <Thread
              key={conversation.id}
              conversation={conversation}
              onBack={() => select(null)}
              onTogglePanel={() => (narrow ? setMobilePanel(true) : setShowPanel((v) => !v))}
            />
          ) : (
            <Empty icon={<MessagesSquare className="size-6" />} title="Pick a conversation" hint="Use j / k to move through the list. New chats appear instantly." />
          )}
        </section>
        {conversation && showPanel && !narrow && <ContextPanel key={conversation.contact_id} conversation={conversation} />}
      </div>
      {/* Below 1180px: customer details open as a drawer over the chat. */}
      {conversation && narrow && mobilePanel && (
        <div className="fixed inset-0 z-50 flex justify-end bg-black/30" onClick={() => setMobilePanel(false)}>
          <div className="flex h-full w-full max-w-[340px] flex-col p-3" onClick={(e) => e.stopPropagation()}>
            <button onClick={() => setMobilePanel(false)} className="mb-2 h-10 self-end rounded-full bg-card px-4 text-sm font-semibold shadow-(--shadow)">
              Close
            </button>
            <div className="flex min-h-0 flex-1">
              <ContextPanel key={conversation.contact_id} conversation={conversation} />
            </div>
          </div>
        </div>
      )}

      {composing && (
        <NewConversation
          onClose={() => setComposing(false)}
          onCreated={(id) => {
            setComposing(false);
            setView("mine");
            select(id);
          }}
        />
      )}
    </div>
  );
}
