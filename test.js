/**
 * Local test — run with: node test.js
 * Verifies Delta Exchange API + EMA100 ribbon logic
 * Optionally sends Telegram alert if BOT_TOKEN is set
 */

process.env.BOT_TOKEN = process.env.BOT_TOKEN || "YOUR_BOT_TOKEN_HERE";
process.env.CHAT_ID   = process.env.CHAT_ID   || "1322629930";

// ── EMA (SMA-seeded) ──────────────────────────────────────────────────────────
function calcEMA(arr, period) {
    if (arr.length < period) return null;
    const k = 2 / (period + 1);
    let emaVal = arr.slice(0, period).reduce((a, b) => a + b, 0) / period;
    for (let i = period; i < arr.length; i++) {
        emaVal = arr[i] * k + emaVal * (1 - k);
    }
    return emaVal;
}

// ── Fetch from Delta Exchange ──────────────────────────────────────────────────
async function fetchCandles(resolution, candleSec) {
    const now   = Math.floor(Date.now() / 1000);
    const start = now - candleSec * 150;
    const end   = now;

    const url = `https://api.india.delta.exchange/v2/history/candles`
        + `?symbol=BTCUSD`
        + `&resolution=${resolution}`
        + `&start=${start}`
        + `&end=${end}`;

    console.log(`   → GET ${url}\n`);

    const resp = await fetch(url);
    const text = await resp.text();

    if (!resp.ok) {
        console.error(`   ✗ HTTP ${resp.status}: ${text}`);
        return null;
    }

    const json    = JSON.parse(text);
    const raw     = json.result ?? json;

    if (!Array.isArray(raw)) {
        console.error("   ✗ Unexpected response shape:", JSON.stringify(json).slice(0, 200));
        return null;
    }

    // newest-first → reverse to chronological
    return [...raw].reverse();
}

// ── Run test for all timeframes ───────────────────────────────────────────────
const timeframes = [
    { resolution: "5m",  candleSec: 5  * 60 },
    { resolution: "15m", candleSec: 15 * 60 },
    { resolution: "1h",  candleSec: 60 * 60 },
];

console.log("🔄 Testing Delta Exchange API + EMA100 Ribbon...\n");

for (const { resolution, candleSec } of timeframes) {
    console.log(`📊 [${resolution}]`);

    const candles = await fetchCandles(resolution, candleSec);

    if (!candles) {
        console.log("   ✗ Skipped (API error)\n");
        continue;
    }

    console.log(`   ✅ Candles received: ${candles.length}`);

    if (candles.length < 110) {
        console.log("   ⚠️  Not enough candles for EMA100 (need 110+)\n");
        continue;
    }

    // Show a sample candle to verify field names
    const sample = candles[candles.length - 1];
    console.log(`   Sample candle keys: ${Object.keys(sample).join(", ")}`);

    const highs = candles.map(c => Number(c.high));
    const lows  = candles.map(c => Number(c.low));

    const ema100High = calcEMA(highs, 100);
    const ema100Low  = calcEMA(lows,  100);

    const last    = candles[candles.length - 1];
    const cHigh   = Number(last.high);
    const cLow    = Number(last.low);
    const cClose  = Number(last.close);

    const touched = cHigh >= ema100Low && cLow <= ema100High;

    console.log(`   Price  : $${cClose.toFixed(2)}`);
    console.log(`   EMA100H: $${ema100High.toFixed(2)}`);
    console.log(`   EMA100L: $${ema100Low.toFixed(2)}`);
    console.log(`   Touch  : ${touched ? "🟡 YES — SIGNAL!" : "❌ no"}`);
    console.log();
}

// ── Optional Telegram test ────────────────────────────────────────────────────
if (process.env.BOT_TOKEN !== "YOUR_BOT_TOKEN_HERE") {
    console.log("📩 Sending Telegram test ping...");
    try {
        const r = await fetch(
            `https://api.telegram.org/bot${process.env.BOT_TOKEN}/sendMessage`,
            {
                method:  "POST",
                headers: { "Content-Type": "application/json" },
                body:    JSON.stringify({
                    chat_id:    process.env.CHAT_ID,
                    text:       "🧪 *Delta EMA Bot* — test successful!\nAPI + EMA100 ribbon logic working.",
                    parse_mode: "Markdown",
                }),
            }
        );
        const j = await r.json();
        if (j.ok) console.log("✅ Telegram message sent!");
        else      console.error("✗ Telegram error:", j.description);
    } catch (e) {
        console.error("✗ Telegram unreachable (normal on Indian ISP locally):", e.message);
    }
}

console.log("\n🎉 Test complete!");
