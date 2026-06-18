export default async function handler(req, res) {

    const BOT_TOKEN = process.env.BOT_TOKEN;
    const CHAT_ID   = process.env.CHAT_ID;

    // ── Timeframes: resolution string → candle duration in seconds ───────────
    const timeframes = [
        { resolution: "5m",  candleSec: 5  * 60 },
        { resolution: "15m", candleSec: 15 * 60 },
        { resolution: "1h",  candleSec: 60 * 60 },
    ];

    // ── EMA calculation (SMA-seeded for accuracy) ────────────────────────────
    function calcEMA(arr, period) {
        if (arr.length < period) return null;
        const k = 2 / (period + 1);

        // Seed with SMA of first `period` values
        let emaVal = arr.slice(0, period).reduce((a, b) => a + b, 0) / period;

        for (let i = period; i < arr.length; i++) {
            emaVal = arr[i] * k + emaVal * (1 - k);
        }
        return emaVal;
    }

    // ── Fetch candles from Delta Exchange ────────────────────────────────────
    async function fetchCandles(resolution, candleSec) {
        const now   = Math.floor(Date.now() / 1000);
        const start = now - candleSec * 150;  // fetch 150 candles back
        const end   = now;

        const url = `https://api.india.delta.exchange/v2/history/candles`
            + `?symbol=BTCUSD`
            + `&resolution=${resolution}`
            + `&start=${start}`
            + `&end=${end}`;

        const resp = await fetch(url);
        if (!resp.ok) throw new Error(`Delta API ${resolution}: ${resp.status}`);

        const json = await resp.json();
        const raw  = json.result ?? json;

        if (!Array.isArray(raw) || raw.length < 110) {
            throw new Error(`Not enough candles for ${resolution}: got ${raw.length}`);
        }

        // API returns newest-first → reverse to chronological order
        const candles = [...raw].reverse();
        return candles;
    }

    // ── Anti-spam: track last alerted candle timestamp per timeframe ─────────
    // (module-level map — persists across warm Vercel invocations)
    if (!global._lastAlertedCandle) global._lastAlertedCandle = {};

    const results  = [];
    const alertsSent = [];

    for (const { resolution, candleSec } of timeframes) {

        try {
            const candles = await fetchCandles(resolution, candleSec);

            const highs = candles.map(c => Number(c.high));
            const lows  = candles.map(c => Number(c.low));

            const ema100High = calcEMA(highs, 100);
            const ema100Low  = calcEMA(lows,  100);

            if (ema100High === null || ema100Low === null) continue;

            const last       = candles[candles.length - 1];
            const candleHigh = Number(last.high);
            const candleLow  = Number(last.low);
            const candleTime = Number(last.time ?? last.timestamp ?? last.open_time ?? 0);

            // EMA100 Ribbon Touch condition
            const touched =
                candleHigh >= ema100Low &&
                candleLow  <= ema100High;

            results.push({
                resolution,
                price:    Number(last.close).toFixed(2),
                ema100H:  ema100High.toFixed(2),
                ema100L:  ema100Low.toFixed(2),
                touched,
            });

            // Anti-spam: only alert once per unique candle
            const alreadyAlerted = global._lastAlertedCandle[resolution] === candleTime;

            if (touched && !alreadyAlerted) {
                global._lastAlertedCandle[resolution] = candleTime;

                const msg =
`🚨 *BTC EMA100 RIBBON TOUCH*

⏱ Timeframe: *${resolution}*
💰 Price: \`$${Number(last.close).toFixed(2)}\`

📊 EMA100 High: \`$${ema100High.toFixed(2)}\`
📊 EMA100 Low : \`$${ema100Low.toFixed(2)}\`

🕐 ${new Date().toUTCString()}`;

                await fetch(`https://api.telegram.org/bot${BOT_TOKEN}/sendMessage`, {
                    method:  "POST",
                    headers: { "Content-Type": "application/json" },
                    body:    JSON.stringify({
                        chat_id:    CHAT_ID,
                        text:       msg,
                        parse_mode: "Markdown",
                    }),
                });

                alertsSent.push(resolution);
            }

        } catch (err) {
            console.error(`[${resolution}] Error:`, err.message);
            results.push({ resolution, error: err.message });
        }
    }

    res.status(200).json({
        ok:         true,
        timestamp:  new Date().toISOString(),
        results,
        alertsSent,
    });
}
