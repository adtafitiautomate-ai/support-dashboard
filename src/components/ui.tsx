"use client";

import { clsx } from "clsx";
import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore, type ButtonHTMLAttributes, type ReactNode } from "react";
import { initials } from "@/lib/format";

export const cx = clsx;

export function Avatar({ name, color, size = 32, online }: { name: string | null; color?: string; size?: number; online?: boolean }) {
  return (
    <div className="relative shrink-0" style={{ width: size, height: size }}>
      <div
        className={cx("grid size-full place-items-center rounded-full font-bold", color === "var(--on)" ? "text-onink" : "text-white")}
        style={{ background: color ?? hashColor(name ?? "?"), fontSize: size * 0.38 }}
      >
        {initials(name)}
      </div>
      {online !== undefined && (
        <span
          className={cx(
            "absolute -right-0.5 -bottom-0.5 size-2.5 rounded-full border-2 border-surface",
            online ? "bg-live" : "bg-zinc-400",
          )}
        />
      )}
    </div>
  );
}

export function hashColor(s: string) {
  let h = 0;
  for (const ch of s) h = (h * 31 + ch.charCodeAt(0)) % 360;
  return `hsl(${h} 45% 48%)`;
}

export function Badge({ children, tone = "neutral", className }: { children: ReactNode; tone?: Tone; className?: string }) {
  return (
    <span className={cx("inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[12px] leading-4 font-bold whitespace-nowrap", toneClass[tone], className)}>
      {children}
    </span>
  );
}

/** Status colours: violet = bot, green = agent/ok, amber = queue/warn, neutral = resolved. */
export type Tone = "neutral" | "green" | "red" | "amber" | "blue" | "violet";
const toneClass: Record<Tone, string> = {
  neutral: "st-neutral",
  green: "st-ok",
  red: "st-bad",
  amber: "st-warn",
  blue: "st-neutral",
  violet: "st-bot",
};

export function MvnoTag({ name, color }: { name: string; color: string }) {
  return (
    <span className="inline-flex items-center gap-1 text-[11px] font-medium text-muted">
      <span className="size-2 rounded-full" style={{ background: color }} />
      {name}
    </span>
  );
}

export function Button({
  variant = "secondary",
  size = "md",
  className,
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: "primary" | "secondary" | "ghost" | "danger"; size?: "sm" | "md" }) {
  return (
    <button
      {...props}
      className={cx(
        "tab-label inline-flex items-center justify-center gap-1.5 rounded-full whitespace-nowrap disabled:cursor-not-allowed disabled:opacity-40",
        size === "sm" ? "h-8 px-3 text-[13px]" : "h-10 px-4 text-sm",
        variant === "primary" && "bg-on font-bold text-onink hover:bg-on/85",
        variant === "secondary" && "border border-line font-semibold hover:bg-sunk",
        variant === "ghost" && "font-semibold text-muted hover:bg-sunk hover:text-ink",
        variant === "danger" && "border border-line font-semibold text-danger hover:bg-sunk",
        className,
      )}
    />
  );
}

export function Kbd({ children }: { children: ReactNode }) {
  return <kbd className="rounded-md bg-sunk px-1.5 py-px font-sans text-[11px] font-medium whitespace-nowrap text-muted">{children}</kbd>;
}

// ------------------------------------------------------------------ motion helpers

const REDUCE = "(prefers-reduced-motion: reduce)";
function subscribeReduce(cb: () => void) {
  const mq = window.matchMedia(REDUCE);
  mq.addEventListener("change", cb);
  return () => mq.removeEventListener("change", cb);
}
/** True when the person asked their system for less motion (updates live). */
export function useReducedMotion() {
  return useSyncExternalStore(subscribeReduce, () => window.matchMedia(REDUCE).matches, () => false);
}
export const prefersReducedMotion = () => typeof window !== "undefined" && window.matchMedia(REDUCE).matches;

/** Counts from the previous value to `target` (ease-out cubic). Jumps straight there under reduced motion. */
export function useCountUp(target: number, ms = 800) {
  const [value, setValue] = useState(0);
  const from = useRef(0);
  useEffect(() => {
    if (prefersReducedMotion()) {
      from.current = target;
      const t = setTimeout(() => setValue(target), 0);
      return () => clearTimeout(t);
    }
    const start = performance.now();
    const base = from.current;
    let raf = 0;
    const step = (now: number) => {
      const t = Math.min(1, (now - start) / ms);
      const e = 1 - Math.pow(1 - t, 3);
      setValue(base + (target - base) * e);
      if (t < 1) raf = requestAnimationFrame(step);
      else from.current = target;
    };
    raf = requestAnimationFrame(step);
    return () => {
      cancelAnimationFrame(raf);
      from.current = target;
    };
  }, [target, ms]);
  return value;
}

/**
 * Pill segmented control with one highlight that slides to the active option.
 * tone "on": solid black highlight (filters). tone "pill": white highlight on a sunk track (tabs, modes).
 */
export function Segmented<T extends string>({
  options,
  value,
  onChange,
  tone = "pill",
  className,
  size = "md",
  label,
}: {
  options: { id: T; label: ReactNode }[];
  value: T;
  onChange: (v: T) => void;
  tone?: "on" | "pill";
  className?: string;
  size?: "sm" | "md";
  label?: string;
}) {
  const refs = useRef<Record<string, HTMLButtonElement | null>>({});
  const [hl, setHl] = useState<{ x: number; w: number } | null>(null);
  useLayoutEffect(() => {
    const measure = () => {
      const el = refs.current[value];
      setHl(el ? { x: el.offsetLeft, w: el.offsetWidth } : null);
    };
    measure();
    window.addEventListener("resize", measure);
    return () => window.removeEventListener("resize", measure);
  }, [value, options.length]);
  return (
    <div
      role="tablist"
      aria-label={label}
      className={cx(
        "relative flex max-w-full items-center overflow-x-auto rounded-full p-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden",
        tone === "on" ? "bg-card shadow-[var(--shadow)]" : "bg-sunk",
        className,
      )}
    >
      {hl && (
        <span
          aria-hidden
          className={cx("slide-hl absolute top-1 bottom-1 left-0 rounded-full", tone === "on" ? "bg-on" : "bg-pill shadow-sm")}
          style={{ transform: `translateX(${hl.x}px)`, width: hl.w }}
        />
      )}
      {options.map((o) => {
        const active = o.id === value;
        return (
          <button
            key={o.id}
            ref={(el) => {
              refs.current[o.id] = el;
            }}
            role="tab"
            aria-selected={active}
            onClick={() => onChange(o.id)}
            className={cx(
              "tab-label relative z-10 flex shrink-0 grow items-center justify-center gap-1.5 rounded-full font-semibold whitespace-nowrap",
              size === "sm" ? "h-8 px-3 text-[13px]" : "h-10 px-4 text-[14px]",
              active ? (tone === "on" ? "text-onink" : "text-ink") : "text-muted hover:text-ink",
            )}
          >
            {o.label}
          </button>
        );
      })}
    </div>
  );
}

/** On/off switch: 52 x 30 track, knob slides 22px. */
export function Switch({ checked, onChange, label, disabled }: { checked: boolean; onChange: (v: boolean) => void; label: string; disabled?: boolean }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className={cx("tab-label relative h-[30px] w-[52px] shrink-0 rounded-full disabled:opacity-40", checked ? "bg-[var(--switch-on)]" : "bg-line")}
    >
      <span
        className="slide-hl absolute top-[3px] left-[3px] size-6 rounded-full bg-white shadow"
        style={{ transform: checked ? "translateX(22px)" : "none" }}
      />
    </button>
  );
}

/** Stat card. The first card in a row is `inverted` to mark the headline figure. Values count up. */
export function StatCard({
  label,
  value,
  format,
  hint,
  inverted,
}: {
  label: ReactNode;
  value: number;
  format?: (n: number) => string;
  hint?: ReactNode;
  inverted?: boolean;
}) {
  const v = useCountUp(value);
  const shown = format ? format(v) : Math.round(v).toLocaleString("en");
  return (
    <div className={cx("rounded-[22px] p-4 shadow-[var(--shadow)]", inverted ? "bg-on text-onink" : "bg-card")}>
      <div className={cx("text-[14px] font-medium", inverted ? "text-onink/75" : "text-muted")}>{label}</div>
      <div className="mt-1 text-[30px] leading-tight font-bold tabular-nums">{shown}</div>
      {hint && <div className={cx("mt-0.5 text-[12px]", inverted ? "text-onink/70" : "text-muted")}>{hint}</div>}
    </div>
  );
}

// ------------------------------------------------------------------ toasts

type ToastItem = { id: number; text: string; undo?: () => void | Promise<void> };
let toastSeq = 0;
let toasts: ToastItem[] = [];
const toastSubs = new Set<() => void>();
const emitToasts = () => toastSubs.forEach((f) => f());

/** Shows a toast at the bottom centre for 6 seconds, optionally with Undo. */
export function toast(text: string, undo?: ToastItem["undo"]) {
  const item = { id: ++toastSeq, text, undo };
  toasts = [...toasts.slice(-2), item];
  emitToasts();
  setTimeout(() => dismissToast(item.id), 6000);
}
function dismissToast(id: number) {
  toasts = toasts.filter((t) => t.id !== id);
  emitToasts();
}

export function Toaster() {
  const list = useSyncExternalStore(
    (cb) => {
      toastSubs.add(cb);
      return () => toastSubs.delete(cb);
    },
    () => toasts,
    () => toasts,
  );
  if (!list.length) return null;
  return (
    <div className="pointer-events-none fixed inset-x-0 bottom-5 z-[80] flex flex-col items-center gap-2 px-4" aria-live="polite">
      {list.map((t) => (
        <div key={t.id} role="status" className="toast-in pointer-events-auto flex items-center gap-3 rounded-full bg-[#0d0f0e] py-2 pr-2 pl-5 text-sm font-medium text-white shadow-2xl">
          <span>{t.text}</span>
          {t.undo ? (
            <button
              onClick={() => {
                dismissToast(t.id);
                void t.undo?.();
              }}
              className="rounded-full bg-[#2d322f] px-3.5 py-1.5 text-[13px] font-bold hover:bg-[#3a403c]"
            >
              Undo
            </button>
          ) : (
            <button onClick={() => dismissToast(t.id)} className="rounded-full px-2 py-1.5 text-[13px] text-white/70 hover:text-white" aria-label="Dismiss">
              ✕
            </button>
          )}
        </div>
      ))}
    </div>
  );
}

// ------------------------------------------------------------------ theme

export type Theme = "light" | "dark";
const THEME_KEY = "tuongee:theme";
function readTheme(): Theme {
  return typeof document !== "undefined" && document.documentElement.dataset.theme === "dark" ? "dark" : "light";
}
const themeSubs = new Set<() => void>();
function applyTheme(t: Theme) {
  const root = document.documentElement;
  if (t === "dark") root.dataset.theme = "dark";
  else delete root.dataset.theme;
  root.classList.toggle("dark", t === "dark");
  try {
    localStorage.setItem(THEME_KEY, t);
  } catch {
    // private mode: theme just won't be remembered
  }
  themeSubs.forEach((f) => f());
}
export function useTheme() {
  return useSyncExternalStore(
    (cb) => {
      themeSubs.add(cb);
      return () => themeSubs.delete(cb);
    },
    readTheme,
    () => "light" as Theme,
  );
}
/** Flips the theme; the new one grows as a circle from the click point (View Transitions API). */
export function toggleTheme(e: { clientX: number; clientY: number }) {
  const root = document.documentElement;
  root.style.setProperty("--x", `${e.clientX}px`);
  root.style.setProperty("--y", `${e.clientY}px`);
  const next: Theme = readTheme() === "dark" ? "light" : "dark";
  const doc = document as Document & { startViewTransition?: (cb: () => void) => unknown };
  if (!doc.startViewTransition || prefersReducedMotion()) return applyTheme(next);
  doc.startViewTransition(() => applyTheme(next));
}

// One shared 1s clock for every live timestamp / SLA timer on the page.
let clock = 0;
const clockSubs = new Set<() => void>();
let clockTimer: ReturnType<typeof setInterval> | undefined;

function subscribeClock(cb: () => void) {
  clockSubs.add(cb);
  if (!clockTimer) {
    clock = Date.now();
    clockTimer = setInterval(() => {
      clock = Date.now();
      clockSubs.forEach((f) => f());
    }, 1000);
  }
  return () => {
    clockSubs.delete(cb);
    if (!clockSubs.size) {
      clearInterval(clockTimer);
      clockTimer = undefined;
    }
  };
}

/** Current time, re-rendering every `ms` so relative times and SLA timers stay live. */
export function useNow(ms = 15_000) {
  return useSyncExternalStore(
    subscribeClock,
    () => Math.floor(clock / ms) * ms,
    () => 0,
  );
}

export function relTime(iso: string | null | undefined, now: number) {
  if (!iso) return "";
  const s = Math.max(0, Math.round((now - new Date(iso).getTime()) / 1000));
  if (s < 45) return "now";
  if (s < 3600) return `${Math.round(s / 60)}m`;
  if (s < 86400) return `${Math.round(s / 3600)}h`;
  if (s < 7 * 86400) return `${Math.round(s / 86400)}d`;
  return new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "short" });
}

export function Empty({ icon, title, hint }: { icon: ReactNode; title: string; hint?: string }) {
  return (
    <div className="grid h-full place-items-center p-8 text-center">
      <div>
        <div className="mx-auto mb-3 grid size-12 place-items-center rounded-2xl bg-surface-2 text-muted">{icon}</div>
        <div className="font-medium">{title}</div>
        {hint && <div className="mt-1 text-sm text-muted">{hint}</div>}
      </div>
    </div>
  );
}

export async function api<T = unknown>(url: string, body: unknown): Promise<T> {
  const res = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error((json as { error?: string }).error ?? `Request failed (${res.status})`);
  return json as T;
}

/** Compact pager: "‹ 1 2 3 … 9 ›" with a "Showing 7–12 of 40" label. */
export function Pager({ page, pageSize, total, onPage, label = "items" }: { page: number; pageSize: number; total: number; onPage: (p: number) => void; label?: string }) {
  const pages = Math.max(1, Math.ceil(total / pageSize));
  if (total <= pageSize) return null;
  const from = page * pageSize + 1;
  const to = Math.min(total, (page + 1) * pageSize);
  // Window of page numbers around the current page, with first/last always shown.
  const nums = [...new Set([0, page - 1, page, page + 1, pages - 1])].filter((n) => n >= 0 && n < pages).sort((a, b) => a - b);
  const btn = "grid h-8 min-w-8 place-items-center rounded-lg px-2 text-xs font-medium transition disabled:opacity-40";
  return (
    <div className="flex flex-wrap items-center gap-2 pt-3">
      <span className="text-xs text-muted">
        Showing {from}–{to} of {total} {label}
      </span>
      <div className="ml-auto flex items-center gap-1">
        <button className={cx(btn, "hover:bg-card")} disabled={page === 0} onClick={() => onPage(page - 1)} aria-label="Previous page">
          ‹
        </button>
        {nums.map((n, i) => (
          <span key={n} className="flex items-center gap-1">
            {i > 0 && n - nums[i - 1] > 1 && <span className="px-1 text-xs text-muted">…</span>}
            <button className={cx(btn, n === page ? "bg-on text-onink" : "hover:bg-card")} onClick={() => onPage(n)} aria-current={n === page ? "page" : undefined}>
              {n + 1}
            </button>
          </span>
        ))}
        <button className={cx(btn, "hover:bg-card")} disabled={page >= pages - 1} onClick={() => onPage(page + 1)} aria-label="Next page">
          ›
        </button>
      </div>
    </div>
  );
}

const NARROW = "(max-width: 1179px)";
function subscribeNarrow(cb: () => void) {
  const mq = window.matchMedia(NARROW);
  mq.addEventListener("change", cb);
  return () => mq.removeEventListener("change", cb);
}
/** True below 1180px, where the inbox profile panel becomes a drawer. */
export function useIsNarrow() {
  return useSyncExternalStore(
    subscribeNarrow,
    () => window.matchMedia(NARROW).matches,
    () => false,
  );
}
