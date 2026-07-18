import { useEffect, useRef } from 'react';
import { createChart, CrosshairMode } from 'lightweight-charts';
import { useMarket } from '../store/market.js';
import { api } from '../lib/api.js';

const INTERVALS = ['1m', '5m', '15m', '1h', '4h', '1d'];

/**
 * Candlestick chart: history from the REST proxy, then live updates from the
 * kline stream.
 *
 * The chart instance is held in a ref and mutated directly rather than being
 * rebuilt on render — recreating it on every tick would blow away the user's
 * pan/zoom several times a second.
 */
export default function PriceChart() {
  const containerRef = useRef(null);
  const chartRef = useRef(null);
  const seriesRef = useRef(null);

  const symbol = useMarket((s) => s.activeSymbol);
  const interval = useMarket((s) => s.interval);
  const setInterval = useMarket((s) => s.setInterval);
  const candles = useMarket((s) => s.candles);
  const setCandles = useMarket((s) => s.setCandles);

  // Build once.
  useEffect(() => {
    const chart = createChart(containerRef.current, {
      layout: {
        background: { color: 'transparent' },
        textColor: '#7E8AA0',
        fontFamily: '"IBM Plex Mono", monospace',
        fontSize: 11,
        // The library's licence asks for an attribution notice and a link to
        // tradingview.com. We carry both — see the panel footer below and
        // NOTICE at the repo root — so the painted-on logo is redundant.
        attributionLogo: false,
      },
      grid: {
        vertLines: { color: 'rgba(37,45,60,0.5)' },
        horzLines: { color: 'rgba(37,45,60,0.5)' },
      },
      crosshair: {
        mode: CrosshairMode.Normal,
        vertLine: { color: '#FF8A3D', width: 1, style: 2, labelBackgroundColor: '#FF8A3D' },
        horzLine: { color: '#FF8A3D', width: 1, style: 2, labelBackgroundColor: '#FF8A3D' },
      },
      rightPriceScale: { borderColor: '#252D3C' },
      timeScale: { borderColor: '#252D3C', timeVisible: true, secondsVisible: false },
      handleScale: { axisPressedMouseMove: { price: false } },
      // The library paints its own logo over the panel by default.
      attributionLogo: false,
    });

    const series = chart.addCandlestickSeries({
      upColor: '#2EE6A8',
      downColor: '#FF4D6D',
      borderUpColor: '#2EE6A8',
      borderDownColor: '#FF4D6D',
      wickUpColor: 'rgba(46,230,168,0.6)',
      wickDownColor: 'rgba(255,77,109,0.6)',
    });

    chartRef.current = chart;
    seriesRef.current = series;

    const observer = new ResizeObserver(([entry]) => {
      chart.applyOptions({
        width: entry.contentRect.width,
        height: entry.contentRect.height,
      });
    });
    observer.observe(containerRef.current);

    return () => {
      observer.disconnect();
      chart.remove();
      chartRef.current = null;
      seriesRef.current = null;
    };
  }, []);

  // Load history whenever the market or timeframe changes.
  useEffect(() => {
    let cancelled = false;

    api.market
      .klines(symbol, interval, 300)
      .then((rows) => {
        if (cancelled) return;
        setCandles(
          rows.map((c) => ({
            time: c.openTime / 1000,
            open: Number(c.open),
            high: Number(c.high),
            low: Number(c.low),
            close: Number(c.close),
          }))
        );
      })
      .catch(() => {
        // The live stream will still populate the chart; no need to shout.
      });

    return () => {
      cancelled = true;
    };
  }, [symbol, interval, setCandles]);

  // Push data into the chart. setData replaces wholesale, which is correct
  // here because the store already merges live ticks into the last candle.
  useEffect(() => {
    if (!seriesRef.current || candles.length === 0) return;
    seriesRef.current.setData(candles);
  }, [candles]);

  return (
    <section className="panel flex h-full min-h-[320px] flex-col" aria-label={`${symbol} price chart`}>
      <header className="flex items-center justify-between border-b border-line px-3 py-2">
        <h2 className="eyebrow">Price history</h2>
        <div className="flex gap-px" role="group" aria-label="Chart timeframe">
          {INTERVALS.map((i) => (
            <button
              key={i}
              type="button"
              onClick={() => setInterval(i)}
              aria-pressed={i === interval}
              className={`num px-2 py-1 text-2xs transition-colors ${
                i === interval ? 'bg-ember text-ink' : 'text-muted hover:bg-raised hover:text-text'
              }`}
            >
              {i}
            </button>
          ))}
        </div>
      </header>
      <div ref={containerRef} className="flex-1" />

      <footer className="border-t border-line px-3 py-1.5">
        <p className="text-2xs text-muted">
          Candles rendered with{' '}
          <a
            href="https://www.tradingview.com/"
            target="_blank"
            rel="noopener noreferrer"
            className="underline underline-offset-2 hover:text-text"
          >
            TradingView
          </a>{' '}
          Lightweight Charts · price data from Binance
        </p>
      </footer>
    </section>
  );
}
