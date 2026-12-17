"use client";

import { useEffect, useState } from "react";
import { BellRing, CalendarCheck, IdCard, MapPin, Package, RefreshCw, Smartphone, Wallet, X } from "lucide-react";
import { supabaseBrowser } from "@/lib/supabase/client";
import { upsertContact, upsertConversation, useStore } from "@/lib/store";
import type { Conversation, Delivery, Recharge } from "@/lib/types";
import { api, Avatar, Badge, cx, relTime, Segmented, useNow } from "@/components/ui";
import { formatData, formatMoney, formatPhone } from "@/lib/format";
import { useWorkspace } from "@/components/workspace";
import { modulesOf } from "@/lib/modules";

type Account =
  | { connected: false; currency: string }
  | {
      connected: true;
      balance: { airtime: number; dataMb: number; minutes: number; sms: number; expiresAt: string; activeBundle: string | null };
      line: { state: string; kyc: string; simType: string; network: string };
      currency: string;
    };

type Tab = "overview" | "account" | "history";
type Appt = { id: string; service: string; preferred: string | null; full_name: string | null; status: string; scheduled_at: string | null; created_at: string };
type Watch = { id: string; full_name: string; status: "waiting" | "notified" | "needs_template"; created_at: string; notified_at: string | null };
type IdCheck = { id: string; body: string; created_at: string };
const APPT_TONE: Record<string, "green" | "amber" | "red" | "neutral" | "blue"> = { requested: "amber", confirmed: "green", completed: "blue", no_show: "red", cancelled: "neutral" };
const DELIVERY_STATUSES: Delivery["status"][] = ["requested", "scheduled", "out_for_delivery", "delivered", "failed", "cancelled"];

export function ContextPanel({ conversation: c }: { conversation: Conversation }) {
  const now = useNow(30_000);
  const { onEvent } = useWorkspace();
  const contact = useStore((s) => s.contacts.get(c.contact_id));
  const mvno = useStore((s) => s.mvnos.get(c.mvno_id));
  const [tab, setTab] = useState<Tab>("overview");
  const [account, setAccount] = useState<Account | null>(null);
  const [recharges, setRecharges] = useState<Recharge[]>([]);
  const [deliveries, setDeliveries] = useState<Delivery[]>([]);
  const [history, setHistory] = useState<Conversation[]>([]);
  const [appts, setAppts] = useState<Appt[]>([]);
  const [watch, setWatch] = useState<Watch[]>([]);
  const [idChecks, setIdChecks] = useState<IdCheck[]>([]);
  // What this tenant's Account tab shows (a string keeps the effect's dependency stable).
  const modKey = mvno ? [...modulesOf(mvno)].sort().join(",") : "";
  const [summarizing, setSummarizing] = useState(false);
  const [aiError, setAiError] = useState<string | null>(null);
  const [tagInput, setTagInput] = useState("");
  const [spin, setSpin] = useState(0);

  useEffect(() => {
    const supabase = supabaseBrowser();
    const mods = new Set(modKey.split(","));
    const load = () => {
      if (mods.has("topups")) void supabase.from("recharges").select("*").eq("contact_id", c.contact_id).order("created_at", { ascending: false }).limit(5).then(({ data }) => setRecharges(data ?? []));
      if (mods.has("deliveries")) void supabase.from("deliveries").select("*").eq("contact_id", c.contact_id).order("created_at", { ascending: false }).limit(5).then(({ data }) => setDeliveries(data ?? []));
      if (mods.has("appointments"))
        void supabase
          .from("appointments")
          .select("id, service, preferred, full_name, status, scheduled_at, created_at")
          .eq("contact_id", c.contact_id)
          .order("created_at", { ascending: false })
          .limit(5)
          .then(({ data }) => setAppts(data ?? []));
      if (mods.has("waiting_list") || mods.has("id_register"))
        void supabase.from("id_watch").select("id, full_name, status, created_at, notified_at").eq("contact_id", c.contact_id).order("created_at", { ascending: false }).then(({ data }) => setWatch(data ?? []));
    };
    load();
    void supabase
      .from("conversations")
      .select("*")
      .eq("contact_id", c.contact_id)
      .order("created_at", { ascending: false })
      .limit(10)
      .then(({ data }) => {
        setHistory(data ?? []);
        // The bot notes every ID check in the chat ("National ID check for "…": found …").
        if (mods.has("id_register") && data?.length)
          void supabase
            .from("messages")
            .select("id, body, created_at")
            .in("conversation_id", data.map((h) => h.id))
            .eq("type", "event")
            .like("body", "National ID check for%")
            .order("created_at", { ascending: false })
            .limit(5)
            .then(({ data: m }) => setIdChecks((m ?? []) as IdCheck[]));
      });
    if (mods.has("billing"))
      void fetch(`/api/contacts/${c.contact_id}/account`)
        .then((r) => (r.ok ? r.json() : null))
        .then(setAccount);
    // Live: refresh when this customer's records change.
    return onEvent((table, record) => {
      if (["recharges", "deliveries", "appointments", "id_watch"].includes(table) && record.contact_id === c.contact_id) load();
    });
  }, [c.contact_id, onEvent, modKey]);
  const mods = new Set(modKey.split(","));

  if (!contact) return null;

  async function summarize() {
    setSummarizing(true);
    setAiError(null);
    try {
      const { conversation } = await api<{ conversation: Conversation }>(`/api/conversations/${c.id}/actions`, { action: "summarize" });
      upsertConversation(conversation);
    } catch (e) {
      setAiError((e as Error).message);
    } finally {
      setSummarizing(false);
    }
  }

  async function updateTags(tags: string[]) {
    upsertContact({ ...contact!, tags });
    await supabaseBrowser().from("contacts").update({ tags }).eq("id", contact!.id);
  }

  async function setDeliveryStatus(d: Delivery, status: Delivery["status"]) {
    setDeliveries((list) => list.map((x) => (x.id === d.id ? { ...x, status } : x)));
    await supabaseBrowser().from("deliveries").update({ status }).eq("id", d.id);
  }

  const stateLabel = c.status === "bot" ? "With bot" : c.status === "resolved" ? "Resolved" : !c.assignee_id ? "In queue" : c.status === "pending" ? "Pending" : "With agent";

  return (
    <aside className="card flex w-full shrink-0 flex-col overflow-hidden wide:w-[300px]">
      <div className="flex items-center justify-between px-5 pt-4">
        <span className="text-[14px] font-medium text-muted">Profile</span>
        <span className="text-[13px] text-muted">{c.ticket_no ? `Ticket #${c.ticket_no}` : stateLabel}</span>
      </div>

      <div className="flex-1 overflow-y-auto px-5 pb-5">
        {/* Identity */}
        <div className="flex flex-col items-center pt-4 pb-4 text-center">
          <Avatar name={contact.name ?? contact.wa_id} size={72} />
          <div className="mt-3 text-[18px] leading-tight font-bold">{contact.name ?? "Unknown customer"}</div>
          <div className="mt-0.5 text-[14px] text-muted">
            {mods.has("billing") && `${contact.plan ?? "Prepaid"}, `}
            {mvno?.name}
          </div>
        </div>

        <div className="text-[13px] text-muted">WhatsApp</div>
        <div className="text-[16px] font-bold">{formatPhone(contact.wa_id)}</div>
        {contact.last_location && (
          <a
            href={`https://www.google.com/maps?q=${contact.last_location.lat},${contact.last_location.lng}`}
            target="_blank"
            rel="noreferrer"
            className="mt-1 flex items-center gap-1 text-[13px] text-muted hover:text-ink hover:underline"
          >
            <MapPin className="size-3.5" /> Location shared {relTime(contact.last_location.at, now)} ago
          </a>
        )}

        <div className="mt-3 flex flex-wrap items-center gap-1.5">
          {contact.tags.map((t) => (
            <span key={t} className="inline-flex h-7 items-center gap-1 rounded-full bg-sunk pr-1.5 pl-3 text-[13px] font-medium">
              {t}
              <button onClick={() => updateTags(contact.tags.filter((x) => x !== t))} className="grid size-5 place-items-center rounded-full text-muted hover:bg-card hover:text-ink" aria-label={`Remove tag ${t}`}>
                <X className="size-3" />
              </button>
            </span>
          ))}
          <form
            onSubmit={(e) => {
              e.preventDefault();
              const t = tagInput.trim().toLowerCase();
              if (t && !contact.tags.includes(t)) void updateTags([...contact.tags, t]);
              setTagInput("");
            }}
          >
            <input
              value={tagInput}
              onChange={(e) => setTagInput(e.target.value)}
              placeholder="+ Add tag"
              aria-label="Add tag"
              className="h-7 w-20 rounded-full border border-dashed border-line bg-transparent px-3 text-[13px] outline-none placeholder:text-muted focus:border-ink/30"
            />
          </form>
        </div>

        {/* Tabs */}
        <Segmented
          className="mt-4 mb-4"
          label="Profile sections"
          value={tab}
          onChange={setTab}
          options={[
            { id: "overview", label: "Overview" },
            { id: "account", label: "Account" },
            { id: "history", label: "History" },
          ]}
        />

        {tab === "overview" && (
          <div className="space-y-4">
            <div>
              <div className="mb-2 flex items-center gap-1.5 text-[16px] font-bold">
                AI summary
                <button
                  onClick={() => {
                    setSpin((n) => n + 1);
                    void summarize();
                  }}
                  disabled={summarizing}
                  className="ml-auto grid size-9 place-items-center rounded-full text-muted hover:bg-sunk hover:text-ink disabled:opacity-60"
                  aria-label="Refresh AI summary"
                  title="Refresh"
                >
                  <RefreshCw key={spin} className={cx("size-4", spin > 0 && "spin-once", summarizing && "animate-spin")} />
                </button>
              </div>
              {c.subject && <div className="text-[15px] font-bold">{c.subject}</div>}
              <p className="mt-1 text-[15px] leading-[1.5] text-muted">{c.ai_summary ?? "Written automatically when the bot hands a chat to the team."}</p>
              <div className="mt-2.5 flex flex-wrap gap-1.5">
                {c.category && <span className="rounded-full bg-sunk px-3 py-0.5 text-[13px] font-medium">{c.category}</span>}
                {c.sentiment && (
                  <span className={cx("rounded-full px-3 py-0.5 text-[13px] font-medium", c.sentiment === "negative" ? "st-warn" : c.sentiment === "positive" ? "st-ok" : "bg-sunk")}>
                    Mood: {c.sentiment}
                  </span>
                )}
              </div>
              {aiError && <p className="mt-1 text-[13px] text-danger">{aiError}</p>}
            </div>
            <div className="rounded-[18px] bg-sunk p-3.5 text-[13px]">
              <Row k="Opened" v={new Date(c.created_at).toLocaleString("en-GB", { dateStyle: "medium", timeStyle: "short" })} />
              {c.handoff_at && <Row k="Handed to team" v={`${relTime(c.handoff_at, now)} ago`} />}
              {c.first_response_at && c.handoff_at && (
                <Row k="First response" v={`${Math.max(1, Math.round((+new Date(c.first_response_at) - +new Date(c.handoff_at)) / 60000))} min`} />
              )}
              {c.csat_score && <Row k="CSAT" v={"★".repeat(c.csat_score) + "☆".repeat(5 - c.csat_score)} />}
            </div>
          </div>
        )}

        {tab === "account" && (
          <div className="space-y-3">
            {mods.has("appointments") && (
              <Section icon={<CalendarCheck className="size-3.5" />} title="Appointments">
                {appts.length === 0 && <div className="text-xs text-muted">None yet</div>}
                <ul className="space-y-2">
                  {appts.map((a) => (
                    <li key={a.id} className="rounded-xl bg-surface p-2 text-[13px]">
                      <div className="flex items-center justify-between gap-2">
                        <span className="truncate font-medium">{a.service}</span>
                        <Badge tone={APPT_TONE[a.status] ?? "neutral"}>{a.status.replace("_", " ")}</Badge>
                      </div>
                      <div className="text-xs text-muted">
                        {a.scheduled_at
                          ? new Date(a.scheduled_at).toLocaleString("en-GB", { dateStyle: "medium", timeStyle: "short", timeZone: mvno?.business_hours?.tz })
                          : `Asked for: ${a.preferred ?? "–"}`}
                      </div>
                    </li>
                  ))}
                </ul>
                <a href="/appointments" className="mt-2 block text-xs text-muted hover:text-ink">
                  Open appointments →
                </a>
              </Section>
            )}

            {(mods.has("waiting_list") || mods.has("id_register")) && (
              <Section icon={<BellRing className="size-3.5" />} title="ID waiting list">
                {watch.length === 0 && <div className="text-xs text-muted">Not on the waiting list</div>}
                <ul className="space-y-1.5">
                  {watch.map((w) => (
                    <li key={w.id} className="flex flex-wrap items-center gap-1.5 text-[13px]">
                      <span className="font-medium">{w.full_name}</span>
                      {w.status === "waiting" ? (
                        <Badge tone="amber">Waiting since {new Date(w.created_at).toLocaleDateString("en-GB", { day: "numeric", month: "short" })}</Badge>
                      ) : w.status === "notified" ? (
                        <Badge tone="green">Arrived · told</Badge>
                      ) : (
                        <Badge tone="red">Arrived · not told yet</Badge>
                      )}
                    </li>
                  ))}
                </ul>
              </Section>
            )}

            {mods.has("id_register") && (
              <Section icon={<IdCard className="size-3.5" />} title="ID checks">
                {idChecks.length === 0 && <div className="text-xs text-muted">No checks yet</div>}
                <ul className="space-y-1.5">
                  {idChecks.map((m) => {
                    const [, name, result] = /^National ID check for "(.*)": (.*)$/.exec(m.body) ?? [];
                    return (
                      <li key={m.id} className="flex items-center gap-2 text-[13px]">
                        <span className={cx("size-1.5 shrink-0 rounded-full", result?.startsWith("found") ? "bg-emerald-500" : "bg-amber-500")} />
                        <span className="min-w-0 flex-1 truncate">
                          {name ?? m.body}
                          <span className="block text-[11px] text-muted">{result === "none" ? "not on the list" : result}</span>
                        </span>
                        <span className="text-[11px] text-muted">{relTime(m.created_at, now)}</span>
                      </li>
                    );
                  })}
                </ul>
              </Section>
            )}

            {!["billing", "topups", "deliveries", "appointments", "waiting_list", "id_register"].some((k) => mods.has(k)) && (
              <p className="py-6 text-center text-xs text-muted">Nothing to show for this customer.</p>
            )}

            {mods.has("billing") && (
            <Section icon={<Wallet className="size-3.5" />} title="Live balance">
              {!account ? (
                <div className="h-16 animate-pulse rounded-xl bg-surface" />
              ) : !account.connected ? (
                <p className="text-[13px] text-muted">
                  Billing isn&apos;t connected for this tenant yet, so live balances aren&apos;t available. The bot sends customers the USSD codes instead.
                </p>
              ) : (
                <>
                  <div className="grid grid-cols-2 gap-1.5">
                    <Stat label="Airtime" value={formatMoney(account.balance.airtime, account.currency)} />
                    <Stat label="Data" value={formatData(account.balance.dataMb)} />
                    <Stat label="Minutes" value={String(account.balance.minutes)} />
                    <Stat label="SMS" value={String(account.balance.sms)} />
                  </div>
                  <div className="mt-2 flex flex-wrap gap-1">
                    <Badge tone={account.line.state === "active" ? "green" : "red"}>Line {account.line.state}</Badge>
                    <Badge tone={account.line.kyc === "verified" ? "green" : "amber"}>KYC {account.line.kyc}</Badge>
                    <Badge>
                      <Smartphone className="size-3" /> {account.line.simType} · {account.line.network}
                    </Badge>
                  </div>
                </>
              )}
            </Section>
            )}

            {mods.has("topups") && (
            <Section icon={<Wallet className="size-3.5" />} title="Recent top-ups">
              {recharges.length === 0 && <div className="text-xs text-muted">None yet</div>}
              <ul className="space-y-2">
                {recharges.map((r) => (
                  <li key={r.id} className="flex items-center gap-2 text-[13px]">
                    <span className={cx("size-1.5 rounded-full", r.status === "success" ? "bg-emerald-500" : r.status === "failed" ? "bg-danger" : "bg-amber-500")} />
                    <span className="flex-1">
                      {r.kind === "bundle" ? "Bundle" : "Airtime"} · {formatMoney(r.amount, mvno?.currency ?? "")}
                      <span className="block font-mono text-[10.5px] text-muted">
                        {r.reference} · {r.status}
                      </span>
                    </span>
                    <span className="text-[11px] text-muted">{relTime(r.created_at, now)}</span>
                  </li>
                ))}
              </ul>
            </Section>
            )}

            {mods.has("deliveries") && (
            <Section icon={<Package className="size-3.5" />} title="Deliveries">
              {deliveries.length === 0 && <div className="text-xs text-muted">None</div>}
              <ul className="space-y-2">
                {deliveries.map((d) => (
                  <li key={d.id} className="rounded-xl bg-surface p-2 text-[13px]">
                    <div className="flex items-center justify-between">
                      <span className="font-medium">{d.item.toUpperCase()}</span>
                      <span className="font-mono text-[11px] text-muted">{d.tracking_code}</span>
                    </div>
                    {d.address && <div className="truncate text-xs text-muted">{d.address}</div>}
                    <select
                      value={d.status}
                      onChange={(e) => setDeliveryStatus(d, e.target.value as Delivery["status"])}
                      className="mt-1 w-full rounded-lg border border-line bg-surface-2 px-1.5 py-1 text-xs"
                    >
                      {DELIVERY_STATUSES.map((s) => (
                        <option key={s} value={s}>
                          {s.replaceAll("_", " ")}
                        </option>
                      ))}
                    </select>
                  </li>
                ))}
              </ul>
            </Section>
            )}
          </div>
        )}

        {tab === "history" && (
          <ul className="space-y-1.5">
            {history
              .filter((h) => h.id !== c.id)
              .map((h) => (
                <li key={h.id}>
                  <a href={`/inbox?c=${h.id}`} className="flex items-center gap-2 rounded-xl bg-surface-2 px-3 py-2 text-[13px] hover:bg-accent-soft">
                    <span className="text-muted">{h.ticket_no ? `#${h.ticket_no}` : "Bot"}</span>
                    <span className="flex-1 truncate">{h.subject ?? h.last_message_preview}</span>
                    {h.csat_score && <span className="text-[11px] text-muted">★{h.csat_score}</span>}
                    <span className="text-[11px] text-muted">{relTime(h.created_at, now)}</span>
                  </a>
                </li>
              ))}
            {history.length <= 1 && <li className="py-6 text-center text-xs text-muted">First conversation 👋</li>}
          </ul>
        )}
        {tab === "history" && <EraseCustomer contactId={contact.id} mvnoId={c.mvno_id} />}
      </div>
    </aside>
  );
}

function Section({ icon, title, children }: { icon: React.ReactNode; title: string; children: React.ReactNode }) {
  return (
    <div className="rounded-[18px] bg-sunk p-3.5">
      <div className="mb-2 flex items-center gap-1.5 text-[13px] font-bold text-muted">
        {icon} {title}
      </div>
      {children}
    </div>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-xl bg-card px-2.5 py-1.5">
      <div className="text-[11px] text-muted">{label}</div>
      <div className="text-[13px] font-semibold tabular-nums">{value}</div>
    </div>
  );
}

function Row({ k, v }: { k: string; v: string }) {
  return (
    <div className="flex justify-between py-0.5">
      <span className="text-muted">{k}</span>
      <span>{v}</span>
    </div>
  );
}

/** Data-protection erasure request (supervisors/admins). Two-step confirm, then reloads the inbox. */
function EraseCustomer({ contactId, mvnoId }: { contactId: string; mvnoId: string }) {
  const canErase = useStore(
    (s) => !!s.me?.is_platform_admin || s.memberships.some((m) => m.user_id === s.me?.id && m.mvno_id === mvnoId && (m.role === "admin" || m.role === "supervisor")),
  );
  const [step, setStep] = useState<"idle" | "confirm" | "busy">("idle");
  const [error, setError] = useState<string | null>(null);
  if (!canErase) return null;

  async function erase() {
    setStep("busy");
    setError(null);
    try {
      await api(`/api/contacts/${contactId}/erase`, {});
      window.location.assign(new URL("/inbox", window.location.origin));
    } catch (e) {
      setError((e as Error).message);
      setStep("confirm");
    }
  }

  return (
    <div className="st-bad mt-6 rounded-[18px] p-3.5 text-[13px]">
      <div className="font-bold">Erase customer data</div>
      <p className="mt-0.5 text-[12px] opacity-85">
        For data-protection deletion requests. Permanently deletes this customer&apos;s chats, messages, photos and profile. Top-up records are kept for finance, unlinked.
      </p>
      {step === "idle" ? (
        <button onClick={() => setStep("confirm")} className="mt-2 h-9 rounded-full border border-current/30 px-4 text-[13px] font-semibold hover:bg-black/5">
          Erase…
        </button>
      ) : (
        <div className="mt-2 flex items-center gap-2">
          <button onClick={erase} disabled={step === "busy"} className="h-9 rounded-full bg-danger px-4 text-[13px] font-bold text-white disabled:opacity-60">
            {step === "busy" ? "Erasing…" : "Yes, erase permanently"}
          </button>
          <button onClick={() => setStep("idle")} className="text-xs text-muted hover:text-ink">
            Cancel
          </button>
        </div>
      )}
      {error && <p className="mt-1 text-xs text-danger">{error}</p>}
    </div>
  );
}
