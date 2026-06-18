/**
 * Standalone runner — used by GitHub Actions cron.
 * Run: node run.js
 * Env vars: BOT_TOKEN, CHAT_ID
 */

// ── EMA (SMA-seeded for accuracy) ─────────────────────────────────────────────
function calcEMA(arr, period) {
    if (arr.length < period) return null;
    const k = 2 / (period + 1);
    let val = arr.slice(0, period).reduce((a, b) => a + b, 0) / period;
    for (let i = period; i < arr.length; i++) {
        val = arr[i] * k + val * (1 - k);
    }
    return val;
}

// ── Fetch candles from Delta Exchange ─────────────────────────────────────────
async function fetchCandles(resolution, candleSec) {
    const now   = Math.floor(Date.now() / 1000);
    const start = now - candleSec * 150;

    const url = `https://api.india.delta.exchange/v2/history/candles`
        + `?symbol=BTCUSD&resolution=${resolution}&start=${start}&end=${now}`;

    const resp = await fetch(url);
    if (!resp.ok) throw new Error(`Delta API ${resolution}: HTTP ${resp.status}`);

    const json = await resp.json();
    const raw  = json.result ?? json;

    if (!Array.isArray(raw) || raw.length < 110) {
        throw new Error(`Not enough candles [${resolution}]: got ${raw?.length ?? 0}`);
    }

    return [...raw].reverse(); // newest-first → chronological
}

// ── Send Telegram message ──────────────────────────────────────────────────────
async function sendTelegram(msg) {
    const BOT_TOKEN = process.env.BOT_TOKEN;
    const CHAT_ID   = process.env.CHAT_ID;

    if (!BOT_TOKEN || !CHAT_ID) throw new Error("Missing BOT_TOKEN or CHAT_ID");

    const resp = await fetch(`https://api.telegram.org/bot${BOT_TOKEN}/sendMessage`, {
        method:  "POST",
        headers: { "Content-Type": "application/json" },
        body:    JSON.stringify({ chat_id: CHAT_ID, text: msg, parse_mode: "Markdown" }),
    });

    const json = await resp.json();
    if (!json.ok) throw new Error(`Telegram error: ${json.description}`);
    return json;
}

// ── Anti-spam via state file ───────────────────────────────────────────────────
import { readFileSync, writeFileSync, existsSync } from "fs";

const STATE_FILE = ".alert-state.json";

function loadState() {
    try {
        return existsSync(STATE_FILE) ? JSON.parse(readFileSync(STATE_FILE, "utf8")) : {};
    } catch { return {}; }
}

function saveState(state) {
    try { writeFileSync(STATE_FILE, JSON.stringify(state)); } catch {}
}

// ── Main ───────────────────────────────────────────────────────────────────────
const timeframes = [
    { resolution: "5m",  candleSec: 5  * 60 },
    { resolution: "15m", candleSec: 15 * 60 },
    { resolution: "1h",  candleSec: 60 * 60 },
];

console.log(`\n🔄 EMA100 Ribbon Check — ${new Date().toUTCString()}\n`);

const state      = loadState();
const alertsSent = [];

for (const { resolution, candleSec } of timeframes) {
    try {
        const candles = await fetchCandles(resolution, candleSec);

        const highs = candles.map(c => Number(c.high));
        const lows  = candles.map(c => Number(c.low));

        const ema100High = calcEMA(highs, 100);
        const ema100Low  = calcEMA(lows,  100);

        if (ema100High === null) continue;

        const last      = candles[candles.length - 1];
        const candleTs  = String(last.time);
        const touched   = Number(last.high) >= ema100Low && Number(last.low) <= ema100High;

        console.log(`📊 [${resolution}]  Price: $${Number(last.close).toFixed(2)}  EMA100H: $${ema100High.toFixed(2)}  EMA100L: $${ema100Low.toFixed(2)}  Touch: ${touched ? "🟡 YES" : "❌ no"}`);

        // Anti-spam: alert only once per candle per timeframe
        if (touched && state[resolution] !== candleTs) {
            state[resolution] = candleTs;

            const msg =
`🚨 *BTC EMA100 RIBBON TOUCH*

⏱ Timeframe: *${resolution}*
💰 Price: \`$${Number(last.close).toFixed(2)}\`

📊 EMA100 High: \`$${ema100High.toFixed(2)}\`
📊 EMA100 Low : \`$${ema100Low.toFixed(2)}\`

🕐 ${new Date().toUTCString()}`;

            await sendTelegram(msg);
            alertsSent.push(resolution);
            console.log(`   ✅ Alert sent for ${resolution}!`);
        }

    } catch (err) {
        console.error(`❌ [${resolution}] ${err.message}`);
    }
}

saveState(state);

console.log(`\n📩 Alerts sent: ${alertsSent.length > 0 ? alertsSent.join(", ") : "none"}`);
console.log("✅ Done.\n");
