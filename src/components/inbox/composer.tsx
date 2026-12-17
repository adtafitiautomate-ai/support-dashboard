"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { FileText, Film, Image as ImageIcon, LayoutList, Loader2, MapPin, Mic, Paperclip, Send, Sparkles, Store, X, Zap } from "lucide-react";
import { supabaseBrowser } from "@/lib/supabase/client";
import { removeMessage, upsertConversation, upsertMessage, useStore } from "@/lib/store";
import type { Bundle, CannedResponse, Conversation, Message, Outlet } from "@/lib/types";
import type { OutboundMessage } from "@/lib/whatsapp/types";
import { api, Button, cx, prefersReducedMotion, Segmented, toast, useNow } from "@/components/ui";
import { bundleSummary, formatMoney, haversineKm } from "@/lib/format";
import { useWorkspace } from "@/components/workspace";
import { ACCEPT, classifyMedia, type MediaKind } from "@/lib/whatsapp/outbound-media";
import { Dropdown, MenuItem } from "./thread";

const WINDOW_MS = 24 * 60 * 60 * 1000;
const cannedCache = new Map<string, CannedResponse[]>();

export function Composer({ conversation: c }: { conversation: Conversation }) {
  const { sendTyping } = useWorkspace();
  const [mode, setMode] = useState<"reply" | "note">("reply");
  const [text, setText] = useState("");
  const [busy, setBusy] = useState<null | "send" | "ai">(null);
  const [error, setError] = useState<string | null>(null);
  const [canned, setCanned] = useState<CannedResponse[]>(cannedCache.get(c.mvno_id) ?? []);
  const [pick, setPick] = useState(0);
  const ta = useRef<HTMLTextAreaElement>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const [attachment, setAttachment] = useState<{ file: File; kind: MediaKind; preview?: string } | null>(null);

  function pickFile(file: File) {
    const r = classifyMedia(file.type, file.size);
    if ("error" in r) return setError(r.error);
    setError(null);
    setMode("reply");
    setAttachment({ file, kind: r.kind, preview: r.kind === "image" ? URL.createObjectURL(file) : undefined });
    ta.current?.focus();
  }
  function clearAttachment() {
    if (attachment?.preview) URL.revokeObjectURL(attachment.preview);
    setAttachment(null);
  }

  /** Uploads straight to storage, then sends it (the typed text becomes the caption). */
  async function sendAttachment() {
    if (!attachment) return;
    const { file, kind } = attachment;
    setError(null);
    setBusy("send");
    try {
      const up = await api<{ path: string; token: string }>(`/api/conversations/${c.id}/attachments`, { filename: file.name, mime: file.type, size: file.size });
      const { error: upErr } = await supabaseBrowser().storage.from("wa-media").uploadToSignedUrl(up.path, up.token, file, { contentType: file.type });
      if (upErr) throw new Error(upErr.message);
      const caption = text.trim();
      const { message } = await api<{ message: Message }>(`/api/conversations/${c.id}/messages`, {
        out: { type: "media", kind, path: up.path, mime: file.type, filename: file.name, size: file.size, ...(caption ? { caption } : {}) },
      });
      upsertMessage(message);
      setText("");
      clearAttachment();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(null);
      ta.current?.focus();
    }
  }
  const contact = useStore((s) => s.contacts.get(c.contact_id));
  const mvno = useStore((s) => s.mvnos.get(c.mvno_id));
  const me = useStore((s) => s.me);

  const now = useNow(30_000);
  const windowOpen = !!c.last_inbound_at && now - new Date(c.last_inbound_at).getTime() < WINDOW_MS;

  useEffect(() => {
    if (cannedCache.has(c.mvno_id)) return;
    void supabaseBrowser()
      .from("canned_responses")
      .select("*")
      .eq("mvno_id", c.mvno_id)
      .order("shortcut")
      .then(({ data }) => {
        cannedCache.set(c.mvno_id, data ?? []);
        setCanned(data ?? []);
      });
  }, [c.mvno_id]);

  // Auto-grow.
  useEffect(() => {
    const el = ta.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = Math.min(200, el.scrollHeight) + "px";
  }, [text]);

  const slash = text.startsWith("/") && !text.includes(" ") ? text.slice(1).toLowerCase() : null;
  const matches = useMemo(
    () => (slash === null ? [] : canned.filter((r) => r.shortcut.includes(slash) || r.title.toLowerCase().includes(slash)).slice(0, 6)),
    [slash, canned],
  );

  function fill(template: string) {
    const firstName = contact?.name?.split(" ")[0] ?? "there";
    return template
      .replaceAll("{{name}}", firstName)
      .replaceAll("{{agent}}", me?.full_name.split(" ")[0] ?? "")
      .replaceAll("{{brand}}", mvno?.name ?? "");
  }

  async function send(out?: OutboundMessage) {
    const body = text.trim();
    if (!out && !body) return;
    setError(null);
    setBusy("send");
    const internal = !out && mode === "note";

    // Optimistic bubble: the agent sees their message instantly.
    const tmp: Message = {
      id: `tmp-${crypto.randomUUID()}`,
      conversation_id: c.id,
      mvno_id: c.mvno_id,
      direction: "out",
      sender_type: "agent",
      sender_id: me?.id ?? null,
      type: internal ? "note" : (out?.type ?? "text"),
      body: out ? ("text" in out ? out.text : "body" in out ? out.body : "…") : body,
      payload: out ? { out } : {},
      is_internal: internal,
      wa_message_id: null,
      status: "queued",
      error: null,
      created_at: new Date().toISOString(),
    };
    upsertMessage(tmp);
    if (!out) setText("");

    // Replying to a bot or queued chat assigns it to me (server side); offer Undo.
    const takeover = !internal && (c.status === "bot" || (c.status === "open" && !c.assignee_id)) ? (c.status === "bot" ? "bot" : "queue") : null;

    try {
      const { message } = await api<{ message: Message }>(`/api/conversations/${c.id}/messages`, out ? { out } : { text: body, internal });
      removeMessage(c.id, tmp.id);
      upsertMessage(message);
      if (takeover) {
        toast(takeover === "bot" ? "You took over from the bot" : "You picked up this chat", async () => {
          const { conversation } = await api<{ conversation: Conversation }>(
            `/api/conversations/${c.id}/actions`,
            takeover === "bot" ? { action: "return_to_bot" } : { action: "assign", userId: null },
          );
          upsertConversation(conversation);
        });
      }
    } catch (e) {
      removeMessage(c.id, tmp.id);
      if (!out) setText(body);
      setError((e as Error).message);
    } finally {
      setBusy(null);
      ta.current?.focus();
    }
  }

  /** Typewriter fill: 3 characters every 16ms. Stops the moment the agent types. Instant under reduced motion. */
  const typing = useRef<ReturnType<typeof setInterval> | null>(null);
  const stopTyping = () => {
    if (typing.current) clearInterval(typing.current);
    typing.current = null;
  };
  useEffect(() => stopTyping, []);
  function typeIn(draft: string) {
    stopTyping();
    if (prefersReducedMotion()) return setText(draft);
    let i = 0;
    setText("");
    typing.current = setInterval(() => {
      i = Math.min(draft.length, i + 3);
      setText(draft.slice(0, i));
      if (i >= draft.length) stopTyping();
    }, 16);
  }

  async function aiDraft() {
    setBusy("ai");
    setError(null);
    try {
      const { draft } = await api<{ draft: string }>(`/api/conversations/${c.id}/actions`, {
        action: "suggest",
        instruction: text.trim() || undefined,
      });
      setMode("reply");
      ta.current?.focus();
      typeIn(draft);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(null);
    }
  }

  // ---------------------------------------------------------- quick actions (rich WhatsApp messages)
  async function sendBundles() {
    const { data } = await supabaseBrowser().from("bundles").select("*").eq("mvno_id", c.mvno_id).eq("active", true).order("sort");
    const bundles = (data ?? []) as Bundle[];
    await send({
      type: "list",
      body: "Here are our bundles. Pick one and I'll set it up for you 👇",
      button: "See bundles",
      sections: [
        {
          title: "Bundles",
          rows: bundles.slice(0, 10).map((b) => ({
            id: `bundle:${b.id}`,
            title: b.name.slice(0, 24),
            description: `${formatMoney(b.price, mvno?.currency ?? "")} · ${bundleSummary(b)}`,
          })),
        },
      ],
    });
  }

  async function sendOutlets() {
    const loc = contact?.last_location;
    if (!loc) {
      await send({ type: "location_request", body: "Please share your location 📍 so I can find the nearest shop or agent." });
      return;
    }
    const { data } = await supabaseBrowser().from("outlets").select("*").eq("mvno_id", c.mvno_id).not("lat", "is", null);
    const nearest = ((data ?? []) as Outlet[])
      .filter((o): o is Outlet & { lat: number; lng: number } => o.lat !== null && o.lng !== null)
      .map((o) => ({ ...o, km: haversineKm(loc, o) }))
      .sort((a, b) => a.km - b.km)[0];
    if (nearest) await send({ type: "location", lat: nearest.lat, lng: nearest.lng, name: nearest.name, address: `${nearest.address} · ${nearest.hours ?? ""}` });
  }

  const menuOut: OutboundMessage = {
    type: "buttons",
    body: "Is there anything else I can help with? You can also use our self-service menu anytime.",
    buttons: [
      { id: "menu:main", title: "Open menu" },
      { id: "menu:balance", title: "Check balance" },
    ],
  };

  if (!windowOpen && c.status !== "resolved") return <TemplateSender c={c} onSend={send} busy={busy === "send"} error={error} />;

  return (
    <div className={cx("tab-label m-3 mt-0 rounded-[22px] border", mode === "note" ? "border-transparent bg-note" : "border-line bg-card focus-within:border-ink/25")}>
      <div className="flex flex-wrap items-center gap-2 px-3 pt-3">
        <Segmented
          size="sm"
          label="Message type"
          value={mode}
          onChange={setMode}
          className={mode === "note" ? "bg-noteink/10" : undefined}
          options={[
            { id: "reply", label: "Reply" },
            { id: "note", label: "Internal note" },
          ]}
        />
        <span className={cx("ml-auto hidden text-[12px] sm:block", mode === "note" ? "text-noteink/80" : "text-muted")}>
          / saved replies, Enter sends, Shift+Enter new line
        </span>
      </div>

      <div
        className="relative px-3 py-2"
        onDragOver={(e) => mode === "reply" && e.preventDefault()}
        onDrop={(e) => {
          const f = e.dataTransfer.files[0];
          if (f && mode === "reply") {
            e.preventDefault();
            pickFile(f);
          }
        }}
      >
        {attachment && (
          <div className="mb-2 flex items-center gap-2.5 rounded-2xl bg-sunk p-2">
            {attachment.preview ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={attachment.preview} alt="" className="size-12 rounded-xl object-cover" />
            ) : (
              <span className="grid size-12 place-items-center rounded-xl bg-card text-muted">
                {attachment.kind === "video" ? <Film className="size-5" /> : attachment.kind === "audio" ? <Mic className="size-5" /> : attachment.kind === "image" ? <ImageIcon className="size-5" /> : <FileText className="size-5" />}
              </span>
            )}
            <span className="min-w-0 flex-1">
              <span className="block truncate text-[14px] font-semibold">{attachment.file.name}</span>
              <span className="block text-[12px] text-muted">
                {attachment.kind} · {attachment.file.size >= 1048576 ? `${(attachment.file.size / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(attachment.file.size / 1024))} KB`}
                {attachment.kind !== "audio" && " · type a caption below (optional)"}
              </span>
            </span>
            <button onClick={clearAttachment} disabled={busy === "send"} className="grid size-10 place-items-center rounded-full text-muted hover:bg-card hover:text-ink" aria-label="Remove attachment">
              <X className="size-4" />
            </button>
          </div>
        )}
        {matches.length > 0 && (
          <div className="absolute right-3 bottom-full left-3 mb-2 overflow-hidden rounded-[18px] bg-card p-1.5 shadow-[0_12px_32px_rgb(0_0_0/0.14)] ring-1 ring-line">
            <div className="px-3 pt-1 pb-1.5 text-[12px] font-bold text-muted">Saved replies</div>
            {matches.map((r, i) => (
              <button
                key={r.id}
                onMouseDown={(e) => {
                  e.preventDefault();
                  setText(fill(r.body));
                }}
                className={cx("block w-full rounded-xl px-3 py-2 text-left", i === pick ? "bg-sunk" : "hover:bg-sunk/60")}
              >
                <div className="text-[13px] font-semibold">
                  /{r.shortcut} <span className="font-medium text-muted">· {r.title}</span>
                </div>
                <div className="truncate text-[12px] text-muted">{fill(r.body)}</div>
              </button>
            ))}
          </div>
        )}
        <textarea
          ref={ta}
          rows={1}
          value={text}
          autoFocus
          aria-label={mode === "note" ? "Internal note" : "Reply"}
          onChange={(e) => {
            stopTyping();
            setText(e.target.value);
            setPick(0);
            if (mode === "reply") sendTyping(c.id);
          }}
          onKeyDown={(e) => {
            if (matches.length) {
              if (e.key === "ArrowDown") return (e.preventDefault(), setPick((p) => Math.min(matches.length - 1, p + 1)));
              if (e.key === "ArrowUp") return (e.preventDefault(), setPick((p) => Math.max(0, p - 1)));
              if (e.key === "Enter" || e.key === "Tab") return (e.preventDefault(), setText(fill(matches[pick].body)));
              if (e.key === "Escape") return (e.preventDefault(), setText(""));
            }
            if (e.key === "Enter" && !e.shiftKey) {
              e.preventDefault();
              void (attachment ? sendAttachment() : send());
            }
          }}
          onPaste={(e) => {
            const f = e.clipboardData.files[0];
            if (f && mode === "reply") {
              e.preventDefault();
              pickFile(f);
            }
          }}
          placeholder={
            attachment
              ? "Add a caption (optional)…"
              : mode === "note"
                ? "Add a note for your team (not sent to the customer)…"
                : `Reply to ${contact?.name ?? "customer"} on WhatsApp`
          }
          className={cx("w-full resize-none bg-transparent px-1 py-1 text-[15px] outline-none", mode === "note" ? "text-noteink placeholder:text-noteink/60" : "placeholder:text-muted")}
        />
      </div>

      <div className="flex flex-wrap items-center gap-1.5 px-3 pb-3">
        <input
          ref={fileInput}
          type="file"
          accept={ACCEPT}
          className="hidden"
          onChange={(e) => {
            const f = e.target.files?.[0];
            if (f) pickFile(f);
            e.target.value = "";
          }}
        />
        <button
          onClick={() => fileInput.current?.click()}
          disabled={!!busy || mode === "note"}
          title="Attach a photo, video, audio or document (or paste / drag it in)"
          aria-label="Attach file"
          className="grid size-10 place-items-center rounded-full text-muted hover:bg-sunk hover:text-ink disabled:opacity-40"
        >
          <Paperclip className="size-4" />
        </button>
        <Button variant="ghost" onClick={aiDraft} disabled={!!busy} title="Draft a reply with AI. Type a short instruction first to steer it." className="px-3 text-ink">
          {busy === "ai" ? <Loader2 className="size-4 animate-spin" /> : <Sparkles className="size-4" />}
          AI draft
        </Button>
        <Dropdown label={<>Quick actions</>} up ariaLabel="Quick actions and saved replies">
          {(close) => (
            <>
              <div className="px-3 pt-1 pb-1 text-[12px] font-bold text-muted">Send to customer</div>
              <MenuItem onClick={() => (close(), void sendBundles())}>
                <LayoutList className="size-4" /> Bundle catalogue
              </MenuItem>
              <MenuItem onClick={() => (close(), void sendOutlets())}>
                <Store className="size-4" /> Nearest shop or agent
              </MenuItem>
              <MenuItem onClick={() => (close(), void send({ type: "location_request", body: "Please share your location 📍" }))}>
                <MapPin className="size-4" /> Ask for location
              </MenuItem>
              <MenuItem onClick={() => (close(), void send(menuOut))}>
                <Zap className="size-4" /> Self-service menu
              </MenuItem>
              {canned.length > 0 && (
                <>
                  <div className="mt-1 border-t border-line px-3 pt-2 pb-1 text-[12px] font-bold text-muted">Saved replies</div>
                  {canned.slice(0, 12).map((r) => (
                    <MenuItem
                      key={r.id}
                      onClick={() => {
                        close();
                        stopTyping();
                        setMode("reply");
                        setText(fill(r.body));
                        ta.current?.focus();
                      }}
                    >
                      <span className="min-w-0">
                        <span className="block truncate">{r.title}</span>
                        <span className="block truncate text-[12px] font-normal text-muted">/{r.shortcut}</span>
                      </span>
                    </MenuItem>
                  ))}
                </>
              )}
            </>
          )}
        </Dropdown>
        {error && <span className="min-w-0 truncate text-[13px] text-danger">{error}</span>}
        <button
          onClick={() => (attachment ? sendAttachment() : send())}
          disabled={(!text.trim() && !attachment) || busy === "send"}
          className="tab-label ml-auto flex h-11 items-center gap-2 rounded-full bg-on px-6 text-[15px] font-bold text-onink hover:bg-on/85 disabled:opacity-40"
        >
          {busy === "send" && <Loader2 className="size-4 animate-spin" />}
          {mode === "note" ? "Add note" : "Send"}
        </button>
      </div>
    </div>
  );
}

function TemplateSender({
  c,
  onSend,
  busy,
  error,
}: {
  c: Conversation;
  onSend: (out: OutboundMessage) => Promise<void>;
  busy: boolean;
  error: string | null;
}) {
  const [name, setName] = useState("hello_world");
  const [lang, setLang] = useState("en_US");
  return (
    <div className="m-3 mt-0 rounded-[22px] border border-line bg-card p-3">
      <div className="st-warn mb-2.5 rounded-2xl px-3.5 py-2.5 text-[13px] font-medium">
        The 24-hour customer service window closed{c.last_inbound_at ? ` (last message ${new Date(c.last_inbound_at).toLocaleString("en-GB")})` : ""}.
        WhatsApp only allows approved templates until the customer replies.
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <input value={name} onChange={(e) => setName(e.target.value)} className="h-10 min-w-40 flex-1 rounded-xl border border-line bg-transparent px-3 text-sm" placeholder="Template name" aria-label="Template name" />
        <input value={lang} onChange={(e) => setLang(e.target.value)} className="h-10 w-24 rounded-xl border border-line bg-transparent px-3 text-sm" placeholder="Language" aria-label="Template language" />
        <Button variant="primary" disabled={busy || !name} onClick={() => onSend({ type: "template", name, language: lang })}>
          <Send className="size-4" /> Send template
        </Button>
      </div>
      {error && <div className="mt-1 text-xs text-danger">{error}</div>}
    </div>
  );
}
