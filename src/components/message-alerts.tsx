"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { BellOff, BellRing, MessageCircle, X } from "lucide-react";
import { useWorkspace } from "./workspace";
import { getState } from "@/lib/store";
import { formatPhone } from "@/lib/format";
import type { Conversation, Message } from "@/lib/types";

/**
 * Pops up new customer messages so agents don't miss them: an in-app card, a short sound,
 * a desktop notification when the tab is in the background, and a count in the tab title.
 * Only for chats that need a person: assigned to me, or waiting unassigned in the queue.
 */

interface Alert {
  conversationId: string;
  name: string;
  tenant: string;
  preview: string;
  count: number;
  at: number;
}

const SOUND_KEY = "tuongee:alert-sound";
const MAX_CARDS = 4;

function preview(m: Message) {
  if (m.body?.trim()) return m.body.trim().slice(0, 140);
  return ({ image: "📷 Photo", audio: "🎤 Voice note", video: "🎬 Video", document: "📄 Document", location: "📍 Location", sticker: "Sticker" } as Record<string, string>)[m.type] ?? "New message";
}

/** The chat open on screen right now (inbox uses ?c=<id>). */
function openChat() {
  if (typeof window === "undefined" || !window.location.pathname.startsWith("/inbox")) return null;
  return new URLSearchParams(window.location.search).get("c");
}

function needsMe(c: Conversation | undefined) {
  const me = getState().me;
  if (!c || !me || c.status === "bot" || c.status === "resolved") return false;
  if (c.assignee_id) return c.assignee_id === me.id;
  return me.status !== "offline"; // unassigned queue: anyone on shift
}

let audioCtx: AudioContext | null = null;
function ding() {
  try {
    audioCtx ??= new AudioContext();
    const t = audioCtx.currentTime;
    for (const [freq, start] of [[880, 0], [1320, 0.13]] as const) {
      const o = audioCtx.createOscillator();
      const g = audioCtx.createGain();
      o.frequency.value = freq;
      g.gain.setValueAtTime(0.0001, t + start);
      g.gain.exponentialRampToValueAtTime(0.25, t + start + 0.02);
      g.gain.exponentialRampToValueAtTime(0.0001, t + start + 0.35);
      o.connect(g).connect(audioCtx.destination);
      o.start(t + start);
      o.stop(t + start + 0.4);
    }
  } catch {
    // Browser blocked audio (no click on the page yet): the popup still shows.
  }
}

export function MessageAlerts() {
  const { onEvent } = useWorkspace();
  const router = useRouter();
  const [alerts, setAlerts] = useState<Alert[]>([]);
  const [sound, setSound] = useState(true);
  const [perm, setPerm] = useState<NotificationPermission | "unsupported">("unsupported");
  const unseen = useRef(0);
  const baseTitle = useRef<string | null>(null);

  useEffect(() => {
    const t = setTimeout(() => {
      setSound(localStorage.getItem(SOUND_KEY) !== "off");
      setPerm(typeof Notification === "undefined" ? "unsupported" : Notification.permission);
    }, 0);
    return () => clearTimeout(t);
  }, []);
  const soundRef = useRef(sound);
  useEffect(() => {
    soundRef.current = sound;
  }, [sound]);

  // Tab title count while the agent is looking elsewhere.
  useEffect(() => {
    const reset = () => {
      if (document.visibilityState !== "visible") return;
      unseen.current = 0;
      if (baseTitle.current) document.title = baseTitle.current;
    };
    document.addEventListener("visibilitychange", reset);
    window.addEventListener("focus", reset);
    return () => (document.removeEventListener("visibilitychange", reset), window.removeEventListener("focus", reset));
  }, []);

  useEffect(() => {
    return onEvent((table, record) => {
      if (table !== "messages") return;
      const m = record as unknown as Message;
      if (m.direction !== "in" || m.sender_type !== "contact" || m.is_internal) return;
      // Let the conversation update (handoff / assignment) arrive first, then decide.
      setTimeout(() => {
        const s = getState();
        const c = s.conversations.get(m.conversation_id);
        if (!needsMe(c)) return;
        const hidden = document.visibilityState !== "visible";
        if (!hidden && openChat() === m.conversation_id) return; // already reading it

        const contact = s.contacts.get(c!.contact_id);
        const name = contact?.name || (contact ? formatPhone(contact.wa_id) : "Customer");
        const tenant = s.mvnos.size > 1 ? (s.mvnos.get(c!.mvno_id)?.name ?? "") : "";
        const text = preview(m);

        setAlerts((list) => {
          const prev = list.find((a) => a.conversationId === m.conversation_id);
          const next: Alert = { conversationId: m.conversation_id, name, tenant, preview: text, count: (prev?.count ?? 0) + 1, at: Date.now() };
          return [next, ...list.filter((a) => a.conversationId !== m.conversation_id)].slice(0, MAX_CARDS);
        });
        if (soundRef.current) ding();

        if (hidden) {
          baseTitle.current ??= document.title.replace(/^\(\d+\) /, "");
          unseen.current += 1;
          document.title = `(${unseen.current}) ${baseTitle.current}`;
          if (typeof Notification !== "undefined" && Notification.permission === "granted") {
            try {
              const n = new Notification(tenant ? `${name} · ${tenant}` : name, { body: text, tag: m.conversation_id, icon: "/favicon.ico" });
              n.onclick = () => {
                window.focus();
                router.push(`/inbox?c=${m.conversation_id}`);
                setAlerts((l) => l.filter((a) => a.conversationId !== m.conversation_id));
                n.close();
              };
            } catch {
              // Some browsers only allow notifications from a service worker; the popup still shows.
            }
          }
        }
      }, 1200);
    });
  }, [onEvent, router]);

  // Opening a chat clears its card.
  useEffect(() => {
    const iv = setInterval(() => {
      const c = openChat();
      if (c && document.visibilityState === "visible") setAlerts((l) => (l.some((a) => a.conversationId === c) ? l.filter((a) => a.conversationId !== c) : l));
    }, 1000);
    return () => clearInterval(iv);
  }, []);

  if (!alerts.length) return null;

  const dismiss = (id: string) => setAlerts((l) => l.filter((a) => a.conversationId !== id));
  const open = (id: string) => {
    dismiss(id);
    router.push(`/inbox?c=${id}`);
  };
  const toggleSound = () => {
    const next = !sound;
    setSound(next);
    localStorage.setItem(SOUND_KEY, next ? "on" : "off");
  };
  const askDesktop = async () => setPerm(await Notification.requestPermission());

  return (
    <div className="fixed bottom-4 left-4 z-60 flex w-[min(22rem,calc(100vw-2rem))] flex-col gap-2" aria-live="polite">
      {alerts.map((a) => (
        <div key={a.conversationId} role="alert" className="rounded-2xl bg-white p-3.5 shadow-2xl ring-1 ring-black/10">
          <div className="flex items-start gap-2.5">
            <span className="grid size-8 shrink-0 place-items-center rounded-full bg-emerald-50 text-emerald-700">
              <MessageCircle className="size-4" />
            </span>
            <button onClick={() => open(a.conversationId)} className="min-w-0 flex-1 text-left">
              <div className="flex items-center gap-1.5 text-sm leading-snug font-semibold">
                <span className="truncate">{a.name}</span>
                {a.count > 1 && <span className="shrink-0 rounded-full bg-danger px-1.5 text-[10px] leading-4 text-white">{a.count}</span>}
              </div>
              {a.tenant && <div className="text-[11px] text-muted">{a.tenant}</div>}
              <div className="mt-0.5 line-clamp-2 text-xs text-muted">{a.preview}</div>
            </button>
            <button onClick={() => dismiss(a.conversationId)} className="rounded-full p-1 text-muted hover:bg-zinc-100" title="Dismiss">
              <X className="size-3.5" />
            </button>
          </div>
          <div className="mt-2 flex items-center gap-2 pl-10.5">
            <button onClick={() => open(a.conversationId)} className="rounded-full bg-zinc-900 px-3 py-1 text-xs font-medium text-white hover:bg-zinc-700">
              Open chat
            </button>
            <button onClick={toggleSound} className="rounded-full p-1.5 text-muted hover:bg-zinc-100" title={sound ? "Mute alert sound" : "Turn alert sound on"}>
              {sound ? <BellRing className="size-3.5" /> : <BellOff className="size-3.5" />}
            </button>
            {perm === "default" && (
              <button onClick={() => void askDesktop()} className="ml-auto rounded-full px-2.5 py-1 text-[11px] font-medium text-accent hover:bg-accent-soft">
                Enable desktop alerts
              </button>
            )}
          </div>
        </div>
      ))}
    </div>
  );
}
