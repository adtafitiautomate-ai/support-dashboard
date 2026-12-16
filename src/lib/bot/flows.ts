import "server-only";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { hasRealBilling, mvnoApi } from "@/lib/mvno/api";
import { bundleSummary, formatData, formatMoney, haversineKm } from "@/lib/format";
import type { Bundle, Contact, Conversation, Delivery, Mvno, Outlet } from "@/lib/types";
import type { OutboundMessage } from "@/lib/whatsapp/types";
import { sendMessage, updateConversation, logEvent } from "@/lib/inbox/service";
import { pickOutletsNear } from "./ai";
import { DEFAULT_GENERAL_MENU, MAX_MENU_ITEMS } from "@/lib/menu";

// Deterministic, button-driven flows. Anything touching money runs here,
// never through free-form AI output.

export interface FlowCtx {
  mvno: Mvno;
  conv: Conversation;
  contact: Contact;
}

export async function say(ctx: FlowCtx, out: OutboundMessage) {
  return sendMessage(ctx.mvno, ctx.conv, ctx.contact, out, { senderType: "bot" });
}

async function setState(ctx: FlowCtx, state: Conversation["bot_state"], extra: Partial<Conversation> = {}) {
  ctx.conv = await updateConversation(ctx.conv.id, { bot_state: state, ...extra });
}

// ------------------------------------------------------------------ main menu

export async function showMenu(ctx: FlowCtx, intro?: string) {
  await setState(ctx, {});
  if (ctx.mvno.kind === "general") return showGeneralMenu(ctx, intro);
  await say(ctx, {
    type: "list",
    header: ctx.mvno.name,
    body: intro ?? "What can I help you with? Pick an option below, or just type your question.",
    button: "Menu",
    footer: "Reply 'menu' anytime",
    sections: [
      {
        title: "Top up",
        rows: [
          { id: "menu:bundles", title: "Buy a bundle", description: "Data, calls & SMS bundles" },
          { id: "menu:promos", title: "Promo bundles", description: "Current promotions and offers" },
          { id: "menu:airtime", title: "Buy airtime", description: "Top up any number" },
          { id: "menu:balance", title: "Check my balance", description: "Airtime, data and expiry" },
        ],
      },
      {
        title: "Services",
        rows: [
          { id: "menu:wallet", title: ctx.mvno.wallet_name.slice(0, 24), description: "Mobile money: fees, limits, help" },
          { id: "menu:outlets", title: "Find a shop or agent", description: "Nearest service centre or agent" },
          ctx.mvno.sim_delivery
            ? { id: "menu:delivery", title: "SIM, eSIM & deliveries", description: "Order a SIM, get an eSIM, track" }
            : { id: "menu:esim", title: "Get an eSIM", description: "Where and how to get an eSIM" },
          { id: "menu:simloss", title: "Lost / replace SIM", description: "Stolen, lost or damaged SIM" },
        ],
      },
      {
        title: "Help",
        rows: [
          { id: "menu:failed", title: "Failed transaction", description: "Charged but didn't get value" },
          { id: "menu:human", title: "Talk to an agent", description: "Chat with our support team" },
        ],
      },
    ],
  });
}

// ------------------------------------------------------------------ balance & line

/** Self-service USSD hints, used whenever live billing isn't connected. */
function ussdHelp(ctx: FlowCtx) {
  const u = ctx.mvno.ussd_codes ?? {};
  const lines = [
    u.balance && `📊 Check balance: dial ${u.balance}`,
    u.self_service && `📶 Buy airtime or bundles: dial ${u.self_service}`,
    u.promos && `🎉 Promo bundles: dial ${u.promos}`,
    ctx.mvno.wallet_ussd && `💸 ${ctx.mvno.wallet_name}: dial ${ctx.mvno.wallet_ussd}`,
  ].filter(Boolean);
  return lines.length ? lines.join("\n") : "Please visit any of our agents or service centres.";
}

export async function showBalance(ctx: FlowCtx) {
  if (!hasRealBilling(ctx.mvno.slug)) {
    await say(ctx, {
      type: "buttons",
      body: `*Check your balance* 📊\n\n${ussdHelp(ctx)}\n\nThe code is free and shows your airtime, data and bundles instantly.`,
      buttons: [
        { id: "menu:bundles", title: "See bundles" },
        { id: "menu:main", title: "Main menu" },
      ],
    });
    return;
  }
  const b = await mvnoApi(ctx.mvno.slug).getBalance(ctx.contact.msisdn ?? ctx.contact.wa_id);
  await say(ctx, {
    type: "buttons",
    body:
      `*Your balance* 📊\n\n` +
      `💰 Airtime: ${formatMoney(b.airtime, ctx.mvno.currency)}\n` +
      `📶 Data: ${formatData(b.dataMb)}\n` +
      `📞 Minutes: ${b.minutes}\n` +
      `✉️ SMS: ${b.sms}\n` +
      (b.activeBundle ? `\nActive bundle: ${b.activeBundle}\n` : "") +
      `Expires: ${new Date(b.expiresAt).toLocaleDateString("en-GB", { day: "numeric", month: "short" })}` +
      (ctx.mvno.ussd_codes?.balance ? `\n\n_Tip: dial ${ctx.mvno.ussd_codes.balance} anytime to check your balance._` : ""),
    buttons: [
      { id: "menu:bundles", title: "Buy a bundle" },
      { id: "menu:airtime", title: "Buy airtime" },
      { id: "menu:main", title: "Main menu" },
    ],
  });
}

export async function showLineStatus(ctx: FlowCtx) {
  if (!hasRealBilling(ctx.mvno.slug)) {
    await say(ctx, {
      type: "buttons",
      body: `I can't check your line from here yet. An agent can check it for you, or use self-service:\n\n${ussdHelp(ctx)}`,
      buttons: [
        { id: "menu:human", title: "Talk to an agent" },
        { id: "menu:main", title: "Main menu" },
      ],
    });
    return;
  }
  const s = await mvnoApi(ctx.mvno.slug).getLineStatus(ctx.contact.msisdn ?? ctx.contact.wa_id);
  const ok = s.state === "active";
  await say(ctx, {
    type: "buttons",
    body:
      `*Line check for +${s.msisdn}*\n\n` +
      `${ok ? "✅" : "⚠️"} Line: ${s.state}\n` +
      `${s.kyc === "verified" ? "✅" : "⏳"} Registration: ${s.kyc}\n` +
      `📱 SIM: ${s.simType}\n📡 Network: ${s.network}` +
      (ok ? "" : "\n\nYour line needs attention, an agent can sort this out for you."),
    buttons: ok
      ? [
          { id: "menu:bundles", title: "Buy a bundle" },
          { id: "menu:main", title: "Main menu" },
        ]
      : [
          { id: "menu:human", title: "Talk to an agent" },
          { id: "menu:main", title: "Main menu" },
        ],
  });
}

// ------------------------------------------------------------------ bundles & recharge

export async function listBundles(mvnoId: string): Promise<Bundle[]> {
  const { data } = await supabaseAdmin().from("bundles").select("*").eq("mvno_id", mvnoId).eq("active", true).order("sort");
  return data ?? [];
}

const CATEGORY_LABEL: Record<Bundle["category"], string> = {
  data: "Data bundles",
  voice: "Voice bundles",
  combo: "Combo bundles",
  deal: "Deals",
};

/** Step 1: pick a category (WhatsApp lists hold max 10 rows, catalogues are bigger). */
export async function showBundles(ctx: FlowCtx) {
  const bundles = await listBundles(ctx.mvno.id);
  if (!bundles.length) return showBundlesFromKnowledge(ctx);
  const cats = [...new Set(bundles.map((b) => (b.category === "deal" ? "combo" : b.category)))];
  if (bundles.length <= 10 || cats.length < 2) return showBundleCategory(ctx, null);
  await setState(ctx, { flow: "bundle" });
  const labels = { data: "📶 Data", voice: "📞 Voice", combo: "🎁 Combos & deals" } as const;
  await say(ctx, {
    type: "buttons",
    body: "What kind of bundle would you like? 👇",
    buttons: (["data", "voice", "combo"] as const).filter((c) => cats.includes(c)).map((c) => ({ id: `bcat:${c}`, title: labels[c] })),
  });
}

const PAGE = 9; // WhatsApp lists hold 10 rows: 9 bundles + "More bundles…"

/** Step 2: list the bundles in one category (null = all), paginated. */
export async function showBundleCategory(ctx: FlowCtx, category: Bundle["category"] | null, page = 0) {
  const all = await listBundles(ctx.mvno.id);
  if (!all.length) return showBundlesFromKnowledge(ctx);
  const bundles = all.filter((b) => !category || b.category === category || (category === "combo" && b.category === "deal"));
  await setState(ctx, { flow: "bundle" });
  const slice = bundles.slice(page * PAGE, page * PAGE + PAGE);
  const more = bundles.length > (page + 1) * PAGE;
  const toRow = (b: Bundle) => ({
    id: `bundle:${b.id}`,
    title: b.name.slice(0, 24),
    description: `${formatMoney(b.price, ctx.mvno.currency)} · ${bundleSummary(b)}`.slice(0, 72),
  });
  const groups = [...new Set(slice.map((b) => b.category))];
  const sections = groups.map((g) => ({ title: CATEGORY_LABEL[g], rows: slice.filter((b) => b.category === g).map(toRow) }));
  if (more) sections.push({ title: "More", rows: [{ id: `bcat:${category ?? "all"}:${page + 1}`, title: "More bundles…", description: `${bundles.length - (page + 1) * PAGE} more` }] });
  const ussd = bundles.find((b) => b.ussd)?.ussd;
  await say(ctx, {
    type: "list",
    body: `Pick a bundle 👇${page ? ` (page ${page + 1})` : ""}${ussd ? `\nYou can also dial ${ussd}.` : ""}`,
    button: "See bundles",
    sections,
  });
}

/** No bundle catalogue for this MVNO: answer from its knowledge base instead of an empty list. */
async function showBundlesFromKnowledge(ctx: FlowCtx) {
  const { data } = await supabaseAdmin().rpc("search_kb", { p_mvno: ctx.mvno.id, p_query: "bundle bundles data voice minutes price prices", p_limit: 4 });
  const articles = (data ?? []) as { title: string; body: string }[];
  if (!articles.length) {
    await say(ctx, {
      type: "buttons",
      body: "Our bundle list isn't available here yet. Our team can tell you the current bundles and prices.",
      buttons: [
        { id: "menu:human", title: "Talk to an agent" },
        { id: "menu:main", title: "Main menu" },
      ],
    });
    return;
  }
  // One short answer (the best match), never a wall of articles.
  const a = articles[0];
  const body = a.body.length > 700 ? `${a.body.slice(0, 700).replace(/\s+\S*$/, "")}…` : a.body;
  await say(ctx, {
    type: "buttons",
    body: `*${a.title.replace(/\?$/, "")}*\n${body}`.slice(0, 1024),
    buttons: [
      { id: "menu:human", title: "Talk to an agent" },
      { id: "menu:main", title: "Main menu" },
    ],
  });
}

/** Customer asked about privacy: show the notice and offer a deletion request. */
export async function showPrivacy(ctx: FlowCtx) {
  await say(ctx, {
    type: "buttons",
    body:
      `*Your privacy* 🔒\n\n${ctx.mvno.privacy_notice ?? "We only use your messages to help you with your request."}\n\n` +
      `You can ask us to delete your chat history and details at any time.`,
    buttons: [
      { id: "privacy:delete", title: "Delete my data" },
      { id: "menu:main", title: "Main menu" },
    ],
  });
}

export async function showPromos(ctx: FlowCtx) {
  const promo = ctx.mvno.ussd_codes?.promos;
  await say(ctx, {
    type: "buttons",
    body: promo
      ? `🎉 *Promo bundles*\n\nDial *${promo}* to see and buy today's promotions. Offers change often, so check back!`
      : "🎉 Our current promotions are listed in the bundle menu.",
    buttons: [
      { id: "menu:bundles", title: "Regular bundles" },
      { id: "menu:main", title: "Main menu" },
    ],
  });
}

export async function showSimLoss(ctx: FlowCtx) {
  await say(ctx, {
    type: "buttons",
    body:
      `*Lost, stolen or damaged SIM* 🔒\n\n` +
      `Please visit your nearest *service centre* with your *original National ID*. We'll replace your SIM and you keep your number.\n\n` +
      `Agents can't replace SIMs, so go to a service centre.`,
    buttons: [
      { id: "near:store", title: "Nearest centre" },
      { id: "menu:main", title: "Main menu" },
    ],
  });
}

/** "256724123456" → "0724 123 456" for customer-facing text. */
export const localNumber = (msisdn: string) => (msisdn.startsWith("256") ? `0${msisdn.slice(3, 6)} ${msisdn.slice(6, 9)} ${msisdn.slice(9)}` : `+${msisdn}`);

/** Lost / stolen phone or SIM, step 1: which number? */
export async function startLostLine(ctx: FlowCtx) {
  await setState(ctx, { flow: "lost_line", awaiting: "lost_number" });
  await say(ctx, {
    type: "buttons",
    body:
      `Sorry to hear that 😟 Let's protect your line.\n\n` +
      `Please type the *${ctx.mvno.name} number* that was lost or stolen (e.g. 0724 123 456).\n\n` +
      `If it's the number you're chatting from, tap *This number*.`,
    buttons: [
      { id: "lost:this", title: "This number" },
      { id: "menu:main", title: "Cancel" },
    ],
  });
}

/** Step 2: block the line, the wallet, both, or nothing. */
export async function askLostBlock(ctx: FlowCtx, msisdn: string) {
  await setState(ctx, { flow: "lost_line", awaiting: "lost_block", data: { msisdn } });
  const w = ctx.mvno.wallet_name;
  await say(ctx, {
    type: "buttons",
    body:
      `Number: *${localNumber(msisdn)}*\n\n` +
      `Should we block it so nobody can use it? Blocking stops calls, data and your *${w}* on that line until you replace the SIM.`,
    buttons: [
      { id: "lost:block:both", title: `Block line + ${w}`.slice(0, 20) },
      { id: "lost:block:line", title: "Block line only" },
      { id: "lost:block:none", title: "Don't block" },
    ],
  });
}

export const TXN_TYPES = {
  send_money: "money transfer (sent)",
  receive_money: "money not received",
  bill_payment: "bill payment",
  withdrawal: "cash withdrawal",
  deposit: "deposit",
  airtime_or_bundle: "airtime / bundle purchase",
  other: "transaction",
} as const;
export type TxnType = keyof typeof TXN_TYPES;

/** Step 1: which kind of transaction failed (all mobile money operations + top-ups). */
export async function startFailedTxn(ctx: FlowCtx) {
  const w = ctx.mvno.wallet_name;
  await setState(ctx, { flow: "failed_txn" });
  await say(ctx, {
    type: "list",
    body: `Sorry about that 😔 Let's get it checked for you.\n\nWhat kind of transaction failed?`,
    button: "Choose type",
    sections: [
      {
        title: w.slice(0, 24),
        rows: [
          { id: "ftype:send_money", title: "Sent money", description: `Sent with ${w} but it didn't arrive` },
          { id: "ftype:receive_money", title: "Money not received", description: "Someone sent you money" },
          { id: "ftype:bill_payment", title: "Bill payment", description: "Utility, TV, school fees, merchant" },
          { id: "ftype:withdrawal", title: "Cash withdrawal", description: "Withdrawal at an agent or ATM" },
          { id: "ftype:deposit", title: "Deposit", description: "Cash or bank deposit not credited" },
        ],
      },
      {
        title: "Other",
        rows: [
          { id: "ftype:airtime_or_bundle", title: "Airtime or bundle", description: "Paid but not credited" },
          { id: "ftype:other", title: "Something else", description: "Another failed transaction" },
        ],
      },
    ],
  });
}

/** Step 2: ask for the reference. */
export async function askTxnId(ctx: FlowCtx, type: TxnType) {
  await setState(ctx, { flow: "failed_txn", awaiting: "txn", data: { txnType: type } });
  await say(ctx, {
    type: "text",
    text:
      `Got it: *${TXN_TYPES[type]}*.\n\n` +
      `Please send the *transaction ID* from your SMS or ${ctx.mvno.wallet_name} statement (e.g. PS81LM2Q), plus the amount and the other number involved if you can.\n\n` +
      `No ID? Reply *skip*.`,
  });
}

export async function showWallet(ctx: FlowCtx) {
  const m = ctx.mvno;
  await say(ctx, {
    type: "buttons",
    body:
      `*${m.wallet_name}* 💸\n\n` +
      (m.wallet_ussd ? `Dial ${m.wallet_ussd} or use the app to send money, pay bills, buy airtime & data, and transfer to/from your bank.\n\n` : "") +
      `🔒 Never share your PIN, not even with our staff. Never pay an agent a fee in cash: fees come from your wallet.\n\nAsk me anything, e.g. _"how much to send 50,000?"_`,
    buttons: [
      { id: "near:agent", title: "Find an agent" },
      { id: "menu:failed", title: "Failed transaction" },
      { id: "menu:main", title: "Main menu" },
    ],
  });
}

/**
 * The "how to buy" steps from the tenant's knowledge base (an article titled about buying/purchasing),
 * trimmed to fit a WhatsApp message. Null when there's no such article.
 */
async function buyingSteps(mvnoId: string, max: number): Promise<string | null> {
  const { data } = await supabaseAdmin().rpc("search_kb", { p_mvno: mvnoId, p_query: "how to buy bundles", p_limit: 8 });
  const hit = ((data ?? []) as { title: string; body: string }[]).find((a) => /\b(buy|buying|purchase|purchasing)\b/i.test(a.title));
  if (!hit) return null;
  const body = hit.body.trim();
  return body.length <= max ? body : `${body.slice(0, max - 1).replace(/\s+\S*$/, "")}…`;
}

export async function confirmBundle(ctx: FlowCtx, bundleId: string) {
  const { data: b } = await supabaseAdmin().from("bundles").select("*").eq("id", bundleId).eq("mvno_id", ctx.mvno.id).maybeSingle();
  if (!b) return showBundles(ctx);
  if (!hasRealBilling(ctx.mvno.slug)) {
    // No live billing: inform, never sell. Buying steps come from the tenant's own knowledge base.
    const head = `${bundleSummary(b)}\n*Price: ${formatMoney(b.price, ctx.mvno.currency)}*\n\n`;
    // Always offer the tenant's own wallet too (e.g. PaxSente *185#), if the article doesn't already.
    const w = ctx.mvno.wallet_ussd;
    const walletLine = w ? `\n\nOr pay straight from your *${ctx.mvno.wallet_name}* wallet: dial *${w}*.` : "";
    const kbSteps = await buyingSteps(ctx.mvno.id, 1024 - head.length - walletLine.length - 20);
    const steps = kbSteps && (w && !kbSteps.includes(w) ? kbSteps + walletLine : kbSteps);
    const code = b.ussd ?? ctx.mvno.ussd_codes?.self_service;
    await setState(ctx, {});
    await say(ctx, {
      type: "buttons",
      header: b.name.slice(0, 60),
      body:
        head +
        (steps ??
          `To buy it, dial ${code ?? "our self-service code"} on your phone` +
            (ctx.mvno.wallet_ussd ? `, or pay with ${ctx.mvno.wallet_name} on ${ctx.mvno.wallet_ussd}` : "") +
            "." +
            (ctx.mvno.ussd_codes?.other_networks ? `\nFrom an MTN or Airtel line: dial ${ctx.mvno.ussd_codes.other_networks} → Airtime and Bundles → ${ctx.mvno.name} (small fee).` : "")),
      buttons: [
        { id: "menu:bundles", title: "Other bundles" },
        { id: "menu:main", title: "Main menu" },
      ],
    });
    return;
  }
  await setState(ctx, { flow: "bundle", data: { bundleId } });
  await say(ctx, {
    type: "buttons",
    header: b.name,
    body: `${bundleSummary(b)}\n*Price: ${formatMoney(b.price, ctx.mvno.currency)}*\n\nWho is this for?`,
    footer: `Paid with ${ctx.mvno.wallet_name}`,
    buttons: [
      { id: `buy:self:${b.id}`, title: "My number" },
      { id: `buy:other:${b.id}`, title: "Another number" },
      { id: "menu:main", title: "Cancel" },
    ],
  });
}

export async function askOtherNumber(ctx: FlowCtx, purchase: { bundleId?: string; amount?: number }) {
  if (!hasRealBilling(ctx.mvno.slug)) return purchase.bundleId ? confirmBundle(ctx, purchase.bundleId) : showAirtime(ctx);
  await setState(ctx, { flow: "purchase", awaiting: "msisdn", data: purchase });
  await say(ctx, { type: "text", text: "Type the number to top up, e.g. 0724 123 456" });
}

/** Ugandan mobile numbers: 07XX XXX XXX, 2567XXXXXXXX or 7XXXXXXXX. */
export function normalizeMsisdn(input: string): string | null {
  const digits = input.replace(/\D/g, "");
  if (/^07\d{8}$/.test(digits)) return "256" + digits.slice(1);
  if (/^2567\d{8}$/.test(digits)) return digits;
  if (/^7\d{8}$/.test(digits)) return "256" + digits;
  return null;
}

export async function showAirtime(ctx: FlowCtx) {
  if (!hasRealBilling(ctx.mvno.slug)) {
    await setState(ctx, {});
    await say(ctx, {
      type: "buttons",
      body: `*Buy airtime* 💳\n\n${ussdHelp(ctx)}\n\nAny of our agents can also top you up.`,
      buttons: [
        { id: "near:agent", title: "Nearest agent" },
        { id: "menu:main", title: "Main menu" },
      ],
    });
    return;
  }
  await setState(ctx, { flow: "airtime" });
  await say(ctx, {
    type: "list",
    body: "How much airtime would you like?",
    button: "Choose amount",
    sections: [
      {
        title: "Amount",
        rows: [1000, 2000, 5000, 10000, 20000].map((a) => ({ id: `airtime:${a}`, title: formatMoney(a, ctx.mvno.currency) })),
      },
      { title: "Other", rows: [{ id: "airtime:custom", title: "Enter an amount" }] },
    ],
  });
}

export async function confirmAirtime(ctx: FlowCtx, amount: number) {
  if (!hasRealBilling(ctx.mvno.slug)) return showAirtime(ctx);
  await setState(ctx, { flow: "airtime", data: { amount } });
  await say(ctx, {
    type: "buttons",
    body: `Buy *${formatMoney(amount, ctx.mvno.currency)}* airtime. Who is it for?`,
    buttons: [
      { id: `air:self:${amount}`, title: "My number" },
      { id: `air:other:${amount}`, title: "Another number" },
      { id: "menu:main", title: "Cancel" },
    ],
  });
}

/** Charges via mobile money and records the recharge. */
export async function executePurchase(ctx: FlowCtx, p: { msisdn: string; bundleId?: string; amount?: number }) {
  // Hard stop: old "Buy" buttons in a customer's chat must not trigger a fake purchase.
  if (!hasRealBilling(ctx.mvno.slug)) return p.bundleId ? confirmBundle(ctx, p.bundleId) : showAirtime(ctx);
  const db = supabaseAdmin();
  let amount = p.amount ?? 0;
  let label = `${formatMoney(amount, ctx.mvno.currency)} airtime`;
  let bundle: Bundle | null = null;
  if (p.bundleId) {
    const { data } = await db.from("bundles").select("*").eq("id", p.bundleId).single();
    bundle = data;
    amount = Number(data!.price);
    label = data!.name;
  }

  const { data: recharge } = await db
    .from("recharges")
    .insert({
      mvno_id: ctx.mvno.id,
      contact_id: ctx.contact.id,
      conversation_id: ctx.conv.id,
      msisdn: p.msisdn,
      kind: bundle ? "bundle" : "airtime",
      bundle_id: bundle?.id ?? null,
      amount,
      status: "pending",
    })
    .select()
    .single();

  await setState(ctx, {});
  await say(ctx, {
    type: "text",
    text: `📲 A ${ctx.mvno.wallet_name} payment request for *${formatMoney(amount, ctx.mvno.currency)}* has been sent to +${ctx.contact.wa_id}. Enter your ${ctx.mvno.wallet_name} PIN on the prompt to approve. Never share your PIN here.`,
  });

  const result = await mvnoApi(ctx.mvno.slug).chargeAndCredit({
    msisdn: p.msisdn,
    payerMsisdn: ctx.contact.wa_id,
    amount,
    description: label,
  });
  await db.from("recharges").update({ status: result.status, reference: result.reference }).eq("id", recharge!.id);
  await logEvent(ctx.conv, `Recharge ${result.status}: ${label} for +${p.msisdn} (${result.reference})`);

  if (result.status === "success") {
    await say(ctx, {
      type: "buttons",
      body:
        `✅ *Done!* ${label} is now active on +${p.msisdn}.\n\n` +
        `Amount: ${formatMoney(amount, ctx.mvno.currency)}\nRef: ${result.reference}`,
      buttons: [
        { id: "menu:balance", title: "Check balance" },
        { id: "menu:main", title: "Main menu" },
      ],
    });
  } else {
    await say(ctx, {
      type: "buttons",
      body: `❌ The payment didn't go through (${result.message}). You have not been charged.`,
      buttons: [
        { id: p.bundleId ? `bundle:${p.bundleId}` : "menu:airtime", title: "Try again" },
        { id: "menu:human", title: "Talk to an agent" },
      ],
    });
  }
}

// ------------------------------------------------------------------ outlets

export type OutletKind = "agent" | "store";

/** True when this tenant has at least one outlet loaded. */
async function hasOutlets(mvnoId: string) {
  const { count } = await supabaseAdmin().from("outlets").select("id", { count: "exact", head: true }).eq("mvno_id", mvnoId);
  return (count ?? 0) > 0;
}

/** No outlet to recommend: offer a person instead of asking for the location again. */
async function noOutletFound(ctx: FlowCtx, body: string) {
  await setState(ctx, {});
  await say(ctx, {
    type: "buttons",
    body,
    buttons: [
      { id: "menu:human", title: "Talk to an agent" },
      { id: "menu:main", title: "Main menu" },
    ],
  });
}

const NO_OUTLET_LIST = "Our shop and agent list isn't available here yet. Our team can tell you the nearest one: tap *Talk to an agent*.";

export async function askLocation(ctx: FlowCtx, purpose: "outlets" | "delivery", data: { kind?: OutletKind; item?: string } = {}) {
  if (purpose === "outlets" && !(await hasOutlets(ctx.mvno.id))) return noOutletFound(ctx, NO_OUTLET_LIST);
  await setState(ctx, { flow: purpose, awaiting: "location", data });
  const what = data.kind === "agent" ? `agents (top-ups & ${ctx.mvno.wallet_name})` : data.kind === "store" ? "service centres" : "service centres and agents";
  await say(ctx, {
    type: "location_request",
    body:
      purpose === "outlets"
        ? `Share your location 📍 (tap the button below) and I'll send the nearest ${what}.\n\nOr just type your *town or area* (e.g. Wandegeya).`
        : "Share your delivery location 📍 (tap the button), or type your address.",
  });
}

/** Nearest outlets of a kind (only those with GPS); falls back to any kind if none of that kind exist. */
export async function nearestOutlets(mvnoId: string, at: { lat: number; lng: number }, kind?: OutletKind, limit = 3) {
  const { data } = await supabaseAdmin().from("outlets").select("*").eq("mvno_id", mvnoId).not("lat", "is", null).not("lng", "is", null);
  const all = ((data ?? []) as Outlet[]).map((o) => ({ ...o, lat: o.lat!, lng: o.lng! }));
  const pool = kind ? all.filter((o) => (kind === "store" ? o.kind === "store" : o.kind !== "store")) : all;
  return (pool.length ? pool : all)
    .map((o) => ({ ...o, km: haversineKm(at, o) }))
    .sort((a, b) => a.km - b.km)
    .slice(0, limit);
}

const KIND_ICON = { store: "🏬", agent: "🧑‍💼", kiosk: "🏪" } as const;
const ofKind = (list: Outlet[], kind?: OutletKind) => {
  const k = kind ? list.filter((o) => (kind === "store" ? o.kind === "store" : o.kind !== "store")) : list;
  return k.length ? k : list;
};

async function sendOutletList(ctx: FlowCtx, title: string, list: (Outlet & { km?: number })[]) {
  await setState(ctx, {});
  await say(ctx, {
    type: "text",
    text:
      `*${title}*\n\n` +
      list
        .map(
          (o, i) =>
            `${i + 1}. ${KIND_ICON[o.kind]} *${o.name}*${o.km !== undefined ? ` · ${o.km.toFixed(1)} km` : ""}\n   ${o.address}${o.hours ? `\n   🕒 ${o.hours}` : ""}${o.phone ? `  ☎️ ${o.phone}` : ""}`,
        )
        .join("\n\n"),
  });
  const top = list[0];
  if (top && top.lat !== null && top.lng !== null) await say(ctx, { type: "location", lat: top.lat, lng: top.lng, name: top.name, address: top.address });
}

/** Asks the AI which outlets are closest to a place (works for outlets without GPS). */
async function aiNearest(ctx: FlowCtx, where: string, kind?: OutletKind) {
  const { data } = await supabaseAdmin().from("outlets").select("*").eq("mvno_id", ctx.mvno.id).limit(1000);
  const pool = ofKind((data ?? []) as Outlet[], kind);
  const pick = await pickOutletsNear(ctx.mvno.id, where, pool).catch(() => null);
  if (!pick?.ids.length) return null;
  const byId = new Map(pool.map((o) => [o.id, o]));
  return { place: pick.place, list: pick.ids.map((id) => byId.get(id)!).filter(Boolean) };
}

/** Customer shared a GPS pin: distance for outlets with GPS; AI for the rest (many have no GPS yet). */
export async function showOutlets(ctx: FlowCtx, at: { lat: number; lng: number }, kind?: OutletKind) {
  const gps = await nearestOutlets(ctx.mvno.id, at, kind);
  if (gps.length && gps[0].km <= 30) return sendOutletList(ctx, "Nearest to you:", gps);
  const ai = await aiNearest(ctx, `GPS coordinates ${at.lat.toFixed(4)}, ${at.lng.toFixed(4)} (Uganda)`, kind);
  if (ai) return sendOutletList(ctx, `Closest to you (${ai.place}):`, ai.list);
  if (gps.length) return sendOutletList(ctx, "Nearest to you:", gps);
  if (!(await hasOutlets(ctx.mvno.id))) return noOutletFound(ctx, NO_OUTLET_LIST);
  // A pin was shared but nothing matched: don't ask for the location again, offer a person.
  await noOutletFound(ctx, "I couldn't find a shop or agent near that location. Our team can help you find the nearest one: tap *Talk to an agent*.");
}

const AREA_STOP = new Set(["i", "im", "am", "in", "at", "near", "the", "my", "is", "area", "town", "place", "around", "stay", "live", "located", "from", "of", "and"]);

/** Customer typed where they are: direct name match first, then the AI's knowledge of Ugandan towns. */
export async function showOutletsByArea(ctx: FlowCtx, text: string, kind?: OutletKind) {
  const words = text
    .toLowerCase()
    .replace(/[^\p{L}\p{N} ]/gu, " ")
    .split(/\s+/)
    .filter((w) => w.length >= 3 && !AREA_STOP.has(w))
    .slice(0, 4);
  if (!(await hasOutlets(ctx.mvno.id))) return noOutletFound(ctx, NO_OUTLET_LIST);
  if (!words.length) {
    await setState(ctx, { flow: "outlets", awaiting: "location", data: { kind } });
    await say(ctx, { type: "text", text: "Which *town or area* are you in? (e.g. Gulu, Mbale) Or share your location 📍." });
    return;
  }
  const { data } = await supabaseAdmin()
    .from("outlets")
    .select("*")
    .eq("mvno_id", ctx.mvno.id)
    .or(words.flatMap((w) => [`name.ilike.%${w}%`, `address.ilike.%${w}%`]).join(","))
    .limit(50);
  const direct = ofKind((data ?? []) as Outlet[], kind).slice(0, 5);
  if (direct.length) return sendOutletList(ctx, `In ${text.slice(0, 40)}:`, direct);

  const ai = await aiNearest(ctx, text, kind);
  if (ai) return sendOutletList(ctx, `Closest to ${ai.place}:`, ai.list);

  await setState(ctx, { flow: "outlets", awaiting: "location", data: { kind } });
  await say(ctx, {
    type: "buttons",
    body: `I couldn't find one near "${text.slice(0, 40)}" yet. Try the nearest big town, share your location 📍, or ask our team.`,
    buttons: [
      { id: "menu:human", title: "Talk to an agent" },
      { id: "menu:main", title: "Main menu" },
    ],
  });
}

// ------------------------------------------------------------------ deliveries

export async function showDeliveries(ctx: FlowCtx) {
  const { data } = await supabaseAdmin()
    .from("deliveries")
    .select("*")
    .eq("contact_id", ctx.contact.id)
    .not("status", "in", "(delivered,cancelled)")
    .order("created_at", { ascending: false })
    .limit(3);
  const active = (data ?? []) as Delivery[];
  const label: Record<Delivery["status"], string> = {
    requested: "📝 Requested, we'll schedule it shortly",
    scheduled: "📅 Scheduled",
    out_for_delivery: "🛵 Out for delivery",
    delivered: "✅ Delivered",
    failed: "⚠️ Delivery failed",
    cancelled: "Cancelled",
  };
  const body = active.length
    ? active
        .map(
          (d) =>
            `*${d.item.toUpperCase()}* · ${d.tracking_code}\n${label[d.status]}` +
            (d.scheduled_for ? `\nETA: ${new Date(d.scheduled_for).toLocaleString("en-GB", { weekday: "short", hour: "2-digit", minute: "2-digit" })}` : "") +
            (d.rider_name ? `\nRider: ${d.rider_name}${d.rider_phone ? ` (${d.rider_phone})` : ""}` : ""),
        )
        .join("\n\n")
    : "You have no active deliveries.";
  await say(ctx, {
    type: "buttons",
    body: `${body}\n\nWould you like a new SIM delivered, or an eSIM?`,
    buttons: [
      { id: "deliver:sim", title: "Deliver a SIM" },
      { id: "esim:info", title: "Get an eSIM" },
      { id: "menu:main", title: "Main menu" },
    ],
  });
}

/**
 * eSIMs are issued in person (biometrics + National ID), only at service centres whose
 * services include "esim" (e.g. PaxTel: Wandegeya only).
 */
export async function showEsim(ctx: FlowCtx) {
  await setState(ctx, {});
  const { data } = await supabaseAdmin().from("outlets").select("*").eq("mvno_id", ctx.mvno.id).eq("kind", "store").contains("services", ["esim"]);
  const centres = (data ?? []) as Outlet[];
  const where =
    centres.length === 1
      ? `Visit our *${centres[0].name}*${centres[0].address && centres[0].address !== centres[0].name ? ` (${centres[0].address})` : ""} with your *original National ID*. eSIMs are only issued there${centres[0].hours ? `; open ${centres[0].hours}` : ""}.`
      : centres.length > 1
        ? `Visit one of these service centres with your *original National ID*: ${centres.map((c) => c.name).join(", ")}.`
        : `Visit one of our service centres with your *original National ID*.`;
  await say(ctx, {
    type: "buttons",
    body:
      `*Getting an eSIM* 📱\n\n` +
      `1. Dial *#06#: if you see an *EID* number, your phone supports eSIM.\n` +
      `2. ${where}\n` +
      `3. We capture your biometrics and photo.\n` +
      `4. You get a QR code: scan it to activate.\n\n` +
      `Works on iPhone XS+, Samsung S20+, Pixel 3+, iPad Pro 2018+, Apple Watch 3+.`,
    buttons: [{ id: "menu:main", title: "Main menu" }],
  });
  // One eSIM centre with GPS: also send its pin so the customer can navigate there.
  const c = centres.length === 1 ? centres[0] : null;
  if (c && c.lat !== null && c.lng !== null) await say(ctx, { type: "location", lat: c.lat, lng: c.lng, name: c.name, address: c.address });
}

export async function createDelivery(
  ctx: FlowCtx,
  item: "sim" | "esim",
  where: { address?: string; lat?: number; lng?: number },
) {
  const { data: d } = await supabaseAdmin()
    .from("deliveries")
    .insert({
      mvno_id: ctx.mvno.id,
      contact_id: ctx.contact.id,
      item,
      status: "requested",
      address: where.address ?? null,
      lat: where.lat ?? null,
      lng: where.lng ?? null,
    })
    .select()
    .single();
  await setState(ctx, {});
  await logEvent(ctx.conv, `Delivery requested: ${item.toUpperCase()} (${d!.tracking_code})`);
  await say(ctx, {
    type: "buttons",
    body:
      `📦 *Order placed!*\n\nItem: ${item === "esim" ? "eSIM (QR code)" : "SIM card"}\nTracking: ${d!.tracking_code}\n\n` +
      (item === "esim"
        ? "An agent will verify your ID here on WhatsApp and send your eSIM QR code."
        : "A rider will call you before arriving. Have your ID ready for registration."),
    buttons: [
      { id: "menu:delivery", title: "Track delivery" },
      { id: "menu:main", title: "Main menu" },
    ],
  });
}

// ------------------------------------------------------------------ general tenants (e.g. an embassy)

const menuOf = (m: Mvno) => (m.menu_items?.length ? m.menu_items : DEFAULT_GENERAL_MENU).slice(0, MAX_MENU_ITEMS);
/** Other menu topics that list knowledge base articles (so a topic doesn't repeat its siblings' articles). */
export const siblingTopics = (m: Mvno, title: string) => menuOf(m).filter((i) => (i.action === "answer" || i.action === "id_status") && i.title !== title).map((i) => i.title);

/** The tenant's own menu (one WhatsApp list, up to 10 rows). */
async function showGeneralMenu(ctx: FlowCtx, intro?: string) {
  await say(ctx, {
    type: "list",
    header: ctx.mvno.name.slice(0, 60),
    body: intro ?? "How can we help? Pick an option below, or just type your question.",
    button: "Menu",
    footer: "Reply 'menu' anytime",
    sections: [
      {
        title: "How can we help?",
        rows: [
          // WhatsApp allows 10 rows: up to 9 menu items, then the credit line at the bottom of the sheet.
          ...menuOf(ctx.mvno)
            .slice(0, 9)
            .map((i) => ({ id: `gm:${i.id}`, title: i.title.slice(0, 24), description: i.description?.slice(0, 72) })),
          // Non-telecom tenants only: the telecom menu above must never name the platform behind it.
          { id: `gm:${ABOUT_ROW}`, title: "About this service", description: "Powered by Hamilton Telecom" },
        ],
      },
    ],
  });
}

export const ABOUT_ROW = "_about";

export async function showAbout(ctx: FlowCtx) {
  await say(ctx, {
    type: "buttons",
    body: `This WhatsApp service of the ${ctx.mvno.name} is powered by Hamilton Telecom.`,
    buttons: [{ id: "menu:main", title: "Main menu" }],
  });
}

export const generalMenuItem = (m: Mvno, id: string) => menuOf(m).find((i) => i.id === id);

/** Office address(es), hours, phone and a map pin, from the tenant's Locations. */
export async function showOffices(ctx: FlowCtx) {
  const { data } = await supabaseAdmin().from("outlets").select("*").eq("mvno_id", ctx.mvno.id).limit(5);
  const offices = (data ?? []) as Outlet[];
  if (!offices.length) return false;
  await setState(ctx, {});
  await say(ctx, {
    type: "text",
    text: offices
      .map((o) => `📍 *${o.name}*\n${o.address}${o.hours ? `\n🕒 ${o.hours}` : ""}${o.phone ? `\n☎️ ${o.phone}` : ""}`)
      .join("\n\n"),
  });
  const pin = offices.find((o) => o.lat !== null && o.lng !== null);
  if (pin) await say(ctx, { type: "location", lat: pin.lat!, lng: pin.lng!, name: pin.name, address: pin.address });
  return true;
}

/** Appointment request, step 1: which service. */
export async function askAppointmentService(ctx: FlowCtx) {
  await setState(ctx, { flow: "appt", awaiting: "appt_service", data: {} });
  const services = menuOf(ctx.mvno).filter((i) => i.action === "answer" || i.action === "id_status");
  await say(ctx, {
    type: "list",
    body: "Let's request an appointment. Which service is it for? Pick one, or type it.",
    button: "Services",
    sections: [{ title: "Services", rows: [...services.map((i) => ({ id: `appt:${i.id}`, title: i.title.slice(0, 24) })), { id: "appt:other", title: "Something else" }].slice(0, 10) }],
  });
}

export async function askAppointmentDates(ctx: FlowCtx, service: string) {
  await setState(ctx, { flow: "appt", awaiting: "appt_dates", data: { service } });
  await say(ctx, { type: "text", text: `*${service}*: which days and times suit you? You can give more than one, e.g. _Mon 3 Nov morning or Wed 5 Nov after 2pm_.` });
}

export async function askAppointmentName(ctx: FlowCtx, service: string, dates: string) {
  await setState(ctx, { flow: "appt", awaiting: "appt_name", data: { service, dates } });
  await say(ctx, { type: "text", text: `Got it: *${dates}*.\n\nAnd your *full name*, as it appears on your ID or passport?` });
}
