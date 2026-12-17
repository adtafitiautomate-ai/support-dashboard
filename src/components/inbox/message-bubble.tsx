"use client";

import { useState } from "react";
import { AlertCircle, Check, CheckCheck, Clock, FileText, ImageOff, List, MapPin, Megaphone, StickyNote } from "lucide-react";
import type { Message } from "@/lib/types";
import type { OutboundMessage } from "@/lib/whatsapp/types";
import { cx } from "@/components/ui";

export function MessageBubble({ m, authorName, mine }: { m: Message; authorName?: string; mine?: boolean }) {
  if (m.type === "event") {
    return (
      <div className="my-2 flex justify-center">
        <span className="rounded-full bg-sunk px-3 py-1 text-[12px] text-muted">
          {m.body}, {time(m.created_at)}
        </span>
      </div>
    );
  }

  if (m.is_internal) {
    return (
      <div className="my-2 flex justify-center">
        <div className="max-w-[80%] rounded-[18px] bg-note px-4 py-2.5 text-noteink">
          <div className="mb-0.5 flex items-center gap-1.5 text-[12px] font-bold">
            <StickyNote className="size-3.5" /> Internal note, customer cannot see this
            <span className="font-medium opacity-80">· {authorName ?? (m.sender_type === "system" ? "Bot" : "Agent")}</span>
          </div>
          <div className="text-[14px] break-words whitespace-pre-wrap">{m.body}</div>
          <div className="mt-0.5 text-right text-[11px] opacity-75">{time(m.created_at)}</div>
        </div>
      </div>
    );
  }

  const inbound = m.direction === "in";
  const agent = !inbound && m.sender_type !== "bot" && m.sender_type !== "system";
  const out = (m.payload as { out?: OutboundMessage }).out;
  const loc = (m.payload as { location?: { lat: number; lng: number; name?: string; address?: string } }).location;
  // Meta text inside the solid agent bubble uses the bubble's own ink.
  const meta = agent ? "text-onink/70" : "text-muted";
  const link = agent ? "text-onink" : "text-[var(--st-bot-ink)]";

  return (
    <div className={cx("my-1.5 flex", inbound ? "justify-start" : "justify-end", m.id.startsWith("tmp-") && "opacity-70")}>
      <div
        className={cx(
          "max-w-[75%] rounded-[18px] px-4 py-2.5",
          inbound ? "border border-line bg-card" : agent ? "bg-on text-onink" : "bg-sunk",
          m.status === "failed" && "ring-2 ring-danger",
        )}
      >
        {!inbound && (
          <div className={cx("mb-0.5 flex items-center gap-1 text-[12px] font-semibold", meta)}>
            {m.sender_type === "bot" || m.sender_type === "system" ? (
              <>Bot</>
            ) : m.payload?.campaign ? (
              <>
                <Megaphone className="size-3" /> Campaign, {(m.payload.campaign as { name?: string }).name}
                {authorName ? `, ${mine ? "you" : authorName}` : ""}
              </>
            ) : mine ? (
              "You"
            ) : (
              (authorName ?? "Agent")
            )}
          </div>
        )}

        {loc ? (
          <a
            href={`https://www.google.com/maps?q=${loc.lat},${loc.lng}`}
            target="_blank"
            rel="noreferrer"
            className="flex items-center gap-2 py-1 text-[14px] hover:underline"
          >
            <span className="grid size-9 place-items-center rounded-xl bg-sunk text-ink">
              <MapPin className="size-4" />
            </span>
            <span>
              <span className="block font-semibold">{loc.name ?? "Shared location"}</span>
              <span className={cx("block text-[12px]", meta)}>{loc.address ?? `${loc.lat.toFixed(4)}, ${loc.lng.toFixed(4)}`}</span>
            </span>
          </a>
        ) : out?.type === "location" ? (
          <a
            href={`https://www.google.com/maps?q=${out.lat},${out.lng}`}
            target="_blank"
            rel="noreferrer"
            className="flex items-center gap-2 py-1 text-[14px] hover:underline"
          >
            <span className={cx("grid size-9 place-items-center rounded-xl", agent ? "bg-onink/15" : "bg-card")}>
              <MapPin className="size-4" />
            </span>
            <span>
              <span className="block font-semibold">{out.name}</span>
              <span className={cx("block text-[12px]", meta)}>{out.address}</span>
            </span>
          </a>
        ) : (
          <>
            <Media m={m} />
            {!(m.payload as { mediaId?: string }).mediaId || !/^\[\w+\]$/.test(m.body ?? "") ? (
              <div className="text-[15px] leading-[1.45] break-words whitespace-pre-wrap">
                {(m.type === "button_reply" || m.type === "list_reply") && <span className={cx("mr-1", meta)}>↩︎</span>}
                <WhatsAppText text={m.body ?? ""} />
              </div>
            ) : null}
          </>
        )}

        {out?.type === "buttons" && (
          <div className={cx("mt-2 flex flex-col gap-1 border-t pt-2", agent ? "border-onink/20" : "border-line")}>
            {out.buttons.map((b) => (
              <span key={b.id} className={cx("text-center text-[13px] font-semibold", link)}>
                {b.title}
              </span>
            ))}
          </div>
        )}
        {out?.type === "list" && (
          <details className={cx("mt-2 border-t pt-2", agent ? "border-onink/20" : "border-line")}>
            <summary className={cx("flex cursor-pointer list-none items-center justify-center gap-1 text-[13px] font-semibold", link)}>
              <List className="size-3.5" /> {out.button}
            </summary>
            <div className="mt-1 space-y-1.5">
              {out.sections.map((s) => (
                <div key={s.title}>
                  <div className={cx("text-[12px] font-bold", meta)}>{s.title}</div>
                  {s.rows.map((r) => (
                    <div key={r.id} className="text-[13px]">
                      <span className="font-semibold">{r.title}</span>
                      {r.description && <span className={meta}> · {r.description}</span>}
                    </div>
                  ))}
                </div>
              ))}
            </div>
          </details>
        )}
        {out?.type === "location_request" && (
          <div className={cx("mt-2 flex items-center justify-center gap-1 border-t pt-2 text-[13px] font-semibold", agent ? "border-onink/20" : "border-line", link)}>
            <MapPin className="size-3.5" /> Send location
          </div>
        )}

        <div className={cx("mt-1 flex items-center justify-end gap-1 text-[11px]", meta)}>
          {time(m.created_at)}
          {!inbound && <Ticks status={m.status} />}
        </div>
        {m.status === "failed" && m.error && <div className={cx("mt-0.5 text-[12px] font-semibold", agent ? "text-onink" : "text-danger")}>{m.error}</div>}
      </div>
    </div>
  );
}

function Ticks({ status }: { status: Message["status"] }) {
  if (status === "queued") return <Clock className="size-3" aria-label="Sending" />;
  if (status === "sent") return <Check className="size-3.5" aria-label="Sent" />;
  if (status === "delivered") return <CheckCheck className="size-3.5" aria-label="Delivered" />;
  if (status === "read") return <CheckCheck className="size-3.5 text-sky-500" aria-label="Read" />;
  if (status === "failed") return <AlertCircle className="size-3.5 text-danger" aria-label="Failed" />;
  return null;
}

/** Customer photos, stickers, voice notes, videos and documents, served via /api/media/[id]. */
function Media({ m }: { m: Message }) {
  const p = m.payload as { mediaId?: string; filename?: string; mime?: string; size?: number };
  const [failed, setFailed] = useState(false);
  if (!p.mediaId || m.id.startsWith("tmp-")) return null;
  const src = `/api/media/${m.id}`;

  if (failed) {
    return (
      <div className="flex items-center gap-1.5 py-1 text-xs text-muted">
        <ImageOff className="size-4" /> Media unavailable (expired on WhatsApp)
      </div>
    );
  }
  if (m.type === "image" || m.type === "sticker") {
    return (
      <a href={src} target="_blank" rel="noreferrer" className="-mx-1.5 mb-1 block">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src={src}
          alt={m.type === "sticker" ? "Sticker" : "Photo from customer"}
          loading="lazy"
          onError={() => setFailed(true)}
          className={cx("rounded-lg object-cover", m.type === "sticker" ? "size-32 bg-transparent" : "max-h-80 w-full min-w-48 bg-black/5")}
        />
      </a>
    );
  }
  if (m.type === "audio") {
    return <audio controls preload="none" src={src} onError={() => setFailed(true)} className="my-1 h-10 w-64 max-w-full" />;
  }
  if (m.type === "video") {
    return <video controls preload="metadata" src={src} onError={() => setFailed(true)} className="-mx-1.5 mb-1 max-h-80 w-full min-w-48 rounded-lg bg-black" />;
  }
  return (
    <a href={`${src}?download`} className="my-1 flex items-center gap-2.5 rounded-lg bg-black/5 px-2.5 py-2 hover:bg-black/10">
      <FileText className="size-5 shrink-0 text-muted" />
      <span className="min-w-0">
        <span className="block truncate text-[13px] font-medium">{p.filename ?? "Document"}</span>
        <span className="block text-[11px] text-muted">
          {(p.mime ?? "file").split("/").pop()?.toUpperCase()}
          {p.size ? ` · ${Math.max(1, Math.round(p.size / 1024))} KB` : ""} · Download
        </span>
      </span>
    </a>
  );
}

const time = (iso: string) => new Date(iso).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });

/**
 * Renders WhatsApp's *bold*, _italic_ and ~strike~ the way WhatsApp does: the markers must sit at word
 * edges (not touching a letter or digit outside) and hug the text. So USSD codes like *185*5*4# stay as typed.
 */
const WA_FORMAT = /(?<![\p{L}\p{N}*_~])([*_~])(?!\s)([^\n]*?[^\s])\1(?![\p{L}\p{N}*_~])/gu;
function WhatsAppText({ text }: { text: string }) {
  const out: React.ReactNode[] = [];
  let last = 0;
  for (const m of text.matchAll(WA_FORMAT)) {
    const at = m.index ?? 0;
    if (at > last) out.push(text.slice(last, at));
    const Tag = m[1] === "*" ? "strong" : m[1] === "_" ? "em" : "s";
    out.push(<Tag key={at}>{m[2]}</Tag>);
    last = at + m[0].length;
  }
  if (last < text.length) out.push(text.slice(last));
  return <>{out}</>;
}
