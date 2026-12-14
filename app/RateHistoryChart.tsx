"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import type { CSSProperties } from "react";
import { dateRange, niceTicks, valueAt } from "@/lib/historyChart";
import type { Point } from "@/lib/historyChart";

interface HistoryResponse {
  days: number;
  sinceDate: string;
  benchmark: Point[];
  banks: Record<string, Point[]>;
  collectingSince: string | null;
}

// Fixed colour per bank, in BANK_SOURCES order, so a bank keeps its colour
// whatever is shown or hidden. Categorical palette validated (CVD and
// contrast) against this page's dark surface #0A1218.
const BANK_COLORS: [string, string][] = [
  ["hdfc", "#338ced"],
  ["sbi", "#e76624"],
  ["icici", "#00a888"],
  ["indusind", "#d28e05"],
  ["iob", "#e24d8b"],
  ["bob", "#0aac23"],
  ["pnb", "#9887ef"],
  ["canara", "#eb6263"],
];
const BENCHMARK_ID = "benchmark";
const BENCHMARK_COLOR = "#EDE8DC";

const INK = "#EDE8DC";
const INK_2 = "#C9C4B6";
const GRID = "#24333D";
const AXIS = "#3A4A55";

const RANGES = [7, 30, 90];
const HEIGHT = 340;
const M = { top: 12, right: 16, bottom: 28, left: 56 };

interface Series {
  id: string;
  name: string;
  color: string;
  dashed: boolean;
  points: Point[];
}

const fmtDay = (d: string, opts: Intl.DateTimeFormatOptions) =>
  new Date(`${d}T00:00:00Z`).toLocaleDateString("en-GB", { ...opts, timeZone: "UTC" });

export default function RateHistoryChart({ nameOf }: { nameOf: (bankId: string) => string }) {
  const [days, setDays] = useState(30);
  const [data, setData] = useState<HistoryResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [hidden, setHidden] = useState<Set<string>>(new Set());
  const [hover, setHover] = useState<number | null>(null);
  const [width, setWidth] = useState(900);
  const box = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let live = true;
    fetch(`/api/history?days=${days}`)
      .then(async (res) => {
        const json = await res.json();
        if (!live) return;
        if (!res.ok) setError(json.error ?? "Could not load rate history");
        else {
          setData(json as HistoryResponse);
          setError(null);
        }
      })
      .catch((err) => live && setError(err instanceof Error ? err.message : "Network error"));
    return () => {
      live = false;
    };
  }, [days]);

  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const ro = new ResizeObserver(([entry]) => setWidth(Math.max(320, entry.contentRect.width)));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const series: Series[] = useMemo(() => {
    if (!data) return [];
    const banks = BANK_COLORS.filter(([id]) => data.banks[id]?.length).map(([id, color]) => ({
      id,
      name: nameOf(id),
      color,
      dashed: false,
      points: data.banks[id],
    }));
    const bench = { id: BENCHMARK_ID, name: "Interbank (ECB)", color: BENCHMARK_COLOR, dashed: true, points: data.benchmark };
    return [bench, ...banks];
  }, [data, nameOf]);

  const visible = series.filter((s) => !hidden.has(s.id) && s.points.length > 0);
  const today = new Date().toISOString().slice(0, 10);
  const dates = data ? dateRange(data.sinceDate, today) : [];

  const values = visible.flatMap((s) => s.points.map((p) => p.rate));
  const ticks = values.length ? niceTicks(Math.min(...values), Math.max(...values), 5) : [];
  const yMin = ticks[0] ?? 0;
  const yMax = ticks[ticks.length - 1] ?? 1;

  const plotW = width - M.left - M.right;
  const plotH = HEIGHT - M.top - M.bottom;
  const xOf = (i: number) => M.left + (dates.length > 1 ? (i / (dates.length - 1)) * plotW : plotW / 2);
  const yOf = (v: number) => M.top + (1 - (v - yMin) / (yMax - yMin || 1)) * plotH;
  const indexOf = new Map(dates.map((d, i) => [d, i]));

  const xLabelEvery = Math.max(1, Math.ceil(dates.length / Math.max(2, Math.floor(plotW / 90))));
  const bankDays = Math.max(0, ...series.filter((s) => s.id !== BENCHMARK_ID).map((s) => s.points.length));

  const onMove = (e: React.PointerEvent<SVGRectElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const i = dates.length > 1 ? Math.round((x / rect.width) * (dates.length - 1)) : 0;
    setHover(Math.min(dates.length - 1, Math.max(0, i)));
  };

  const hoverDate = hover !== null ? dates[hover] : null;
  const hoverRows = hoverDate
    ? visible
        .map((s) => ({ s, v: valueAt(s.points, hoverDate) }))
        .filter((r): r is { s: Series; v: number } => r.v !== undefined)
        .sort((a, b) => b.v - a.v)
    : [];

  const toggle = (id: string) =>
    setHidden((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  const chip = (on: boolean): CSSProperties => ({
    font: "inherit",
    fontSize: 13,
    padding: "6px 12px",
    borderRadius: 999,
    cursor: "pointer",
    color: on ? "#0A1218" : INK,
    background: on ? INK : "transparent",
    border: `1px solid ${on ? INK : AXIS}`,
  });

  return (
    <div>
      <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginBottom: 14 }} role="group" aria-label="Time range">
        {RANGES.map((d) => (
          <button key={d} aria-pressed={days === d} style={chip(days === d)} onClick={() => setDays(d)}>
            Last {d} days
          </button>
        ))}
      </div>

      {/* legend: also the show/hide control, so identity never rests on colour alone */}
      <div style={{ display: "flex", gap: "6px 16px", flexWrap: "wrap", marginBottom: 12, fontSize: 13 }}>
        {series.map((s) => {
          const off = hidden.has(s.id);
          return (
            <button
              key={s.id}
              aria-pressed={!off}
              onClick={() => toggle(s.id)}
              style={{ display: "inline-flex", alignItems: "center", gap: 6, background: "none", border: 0, padding: "2px 0", cursor: "pointer", color: off ? "#6B7780" : INK, font: "inherit" }}
            >
              <svg width="18" height="8" aria-hidden="true">
                <line x1="1" y1="4" x2="17" y2="4" stroke={off ? "#6B7780" : s.color} strokeWidth="2" strokeLinecap="round" strokeDasharray={s.dashed ? "4 3" : undefined} />
              </svg>
              <span style={{ textDecoration: off ? "line-through" : "none" }}>{s.name}</span>
            </button>
          );
        })}
      </div>

      <div ref={box} style={{ position: "relative" }}>
        {error && <p style={{ color: "#E08A7A" }}>{error}</p>}
        {!data && !error && <p style={{ color: INK_2 }}>Loading rate history…</p>}
        {data && visible.length === 0 && <p style={{ color: INK_2 }}>No data to show for this range.</p>}
        {data && visible.length > 0 && (
          <svg width={width} height={HEIGHT} role="img" aria-label={`Rupees per euro over the last ${days} days`} style={{ display: "block", overflow: "visible" }}>
            {ticks.map((t) => (
              <g key={t}>
                <line x1={M.left} x2={width - M.right} y1={yOf(t)} y2={yOf(t)} stroke={GRID} strokeWidth="1" />
                <text x={M.left - 8} y={yOf(t)} dy="0.32em" textAnchor="end" fontSize="12" fill={INK_2} style={{ fontVariantNumeric: "tabular-nums" }}>
                  ₹{t.toFixed(t % 1 === 0 ? 0 : 2)}
                </text>
              </g>
            ))}
            <line x1={M.left} x2={width - M.right} y1={HEIGHT - M.bottom} y2={HEIGHT - M.bottom} stroke={AXIS} />
            {dates.map((d, i) =>
              i % xLabelEvery === 0 ? (
                <text key={d} x={xOf(i)} y={HEIGHT - 8} textAnchor="middle" fontSize="12" fill={INK_2}>
                  {fmtDay(d, { day: "numeric", month: "short" })}
                </text>
              ) : null
            )}

            {visible.map((s) => {
              const pts = s.points.filter((p) => indexOf.has(p.date));
              const path = pts.map((p, k) => `${k ? "L" : "M"}${xOf(indexOf.get(p.date)!)},${yOf(p.rate)}`).join("");
              const last = pts[pts.length - 1];
              return (
                <g key={s.id}>
                  {pts.length > 1 && (
                    <path d={path} fill="none" stroke={s.color} strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" strokeDasharray={s.dashed ? "5 4" : undefined} />
                  )}
                  {/* single points (a bank's first day) still need to be seen; ring separates overlaps */}
                  {last && <circle cx={xOf(indexOf.get(last.date)!)} cy={yOf(last.rate)} r="4" fill={s.color} stroke="#0A1218" strokeWidth="2" />}
                </g>
              );
            })}

            {hover !== null && (
              <line x1={xOf(hover)} x2={xOf(hover)} y1={M.top} y2={HEIGHT - M.bottom} stroke={INK_2} strokeWidth="1" strokeDasharray="2 3" />
            )}
            {hoverRows.map(({ s, v }) => (
              <circle key={s.id} cx={xOf(hover!)} cy={yOf(v)} r="4" fill={s.color} stroke="#0A1218" strokeWidth="2" />
            ))}
            <rect
              x={M.left}
              y={M.top}
              width={plotW}
              height={plotH}
              fill="transparent"
              onPointerMove={onMove}
              onPointerLeave={() => setHover(null)}
            />
          </svg>
        )}

        {hoverDate && (
          <div
            role="tooltip"
            style={{
              position: "absolute",
              top: M.top,
              left: Math.min(xOf(hover!) + 12, width - 230),
              width: 218,
              pointerEvents: "none",
              background: "#111D24",
              border: `1px solid ${AXIS}`,
              borderRadius: 8,
              padding: "8px 10px",
              fontSize: 13,
              color: INK,
            }}
          >
            <div style={{ fontWeight: 600, marginBottom: 4 }}>{fmtDay(hoverDate, { weekday: "short", day: "numeric", month: "short", year: "numeric" })}</div>
            {hoverRows.length === 0 && <div style={{ color: INK_2 }}>No rate recorded this day</div>}
            {hoverRows.map(({ s, v }) => (
              <div key={s.id} style={{ display: "flex", alignItems: "center", gap: 6 }}>
                <span style={{ width: 10, height: 2, background: s.color, flex: "none" }} />
                <span style={{ flex: 1 }}>{s.name}</span>
                <span style={{ fontVariantNumeric: "tabular-nums" }}>₹{v.toFixed(2)}</span>
              </div>
            ))}
          </div>
        )}
      </div>

      {data && bankDays < 2 && (
        <p style={{ marginTop: 12, fontSize: 13, color: INK_2 }}>
          Bank rates are saved every hour
          {data.collectingSince ? ` since ${new Date(data.collectingSince).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" })}` : ""}
          ; their lines fill in day by day. The interbank line is filled in from past ECB reference rates.
        </p>
      )}

      {data && visible.length > 0 && (
        <details style={{ marginTop: 12, fontSize: 13, color: INK_2 }}>
          <summary style={{ cursor: "pointer" }}>Show as table</summary>
          <div style={{ overflowX: "auto", marginTop: 8 }}>
            <table style={{ borderCollapse: "collapse", fontVariantNumeric: "tabular-nums", color: INK }}>
              <thead>
                <tr>
                  <th style={{ textAlign: "left", padding: "4px 12px 4px 0", color: INK_2, fontWeight: 600 }}>Date</th>
                  {visible.map((s) => (
                    <th key={s.id} style={{ textAlign: "right", padding: "4px 0 4px 16px", color: INK_2, fontWeight: 600 }}>{s.name}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {[...dates].reverse().filter((d) => visible.some((s) => valueAt(s.points, d) !== undefined)).map((d) => (
                  <tr key={d} style={{ borderTop: `1px solid ${GRID}` }}>
                    <td style={{ padding: "4px 12px 4px 0" }}>{fmtDay(d, { day: "numeric", month: "short", year: "numeric" })}</td>
                    {visible.map((s) => {
                      const v = valueAt(s.points, d);
                      return (
                        <td key={s.id} style={{ textAlign: "right", padding: "4px 0 4px 16px" }}>
                          {v !== undefined ? `₹${v.toFixed(2)}` : "—"}
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </details>
      )}
    </div>
  );
}
