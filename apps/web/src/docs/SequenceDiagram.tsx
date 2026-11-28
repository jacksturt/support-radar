// Sequence diagrams for /docs, drawn from a ```sequence fenced block as a
// responsive SVG in the dashboard's colours.
//
//   participants: bot=Bot | pg=Postgres (outbox) | api=API (SSE hub)
//   bot -> pg: INSERT message + event          solid arrow (request)
//   api --> web: SSE frame                      dashed arrow (response)
//   note pg: trigger calls pg_notify             note on one lane
//   note bot..api: spans lanes                   note across a lane range
//   # comment
import type { ReactNode } from "react";

type Participant = { id: string; name: string; sub: string };
type Step = { kind: "msg"; from: number; to: number; label: string; dashed: boolean } | { kind: "note"; from: number; to: number; label: string };

const W = 640;
const PAD = 78;
const MSG_CHAR = 6.6;
const NOTE_CHAR = 6.2;

function parse(src: string): { parts: Participant[]; steps: Step[]; error?: string } {
  const parts: Participant[] = [];
  const steps: Step[] = [];
  const idx = (id: string) => parts.findIndex((p) => p.id === id.trim());
  for (const raw of src.split("\n")) {
    const line = raw.trim();
    if (!line || line.startsWith("#")) continue;
    if (line.startsWith("participants:")) {
      for (const spec of line.slice("participants:".length).split("|")) {
        const [id = "", label = id] = spec.split("=").map((s) => s.trim());
        const m = /^(.*?)\s*\((.*)\)\s*$/.exec(label);
        parts.push({ id, name: m ? m[1]! : label, sub: m ? m[2]! : "" });
      }
      continue;
    }
    const note = /^note\s+([\w-]+)(?:\.\.([\w-]+))?\s*:\s*(.+)$/.exec(line);
    if (note) {
      const a = idx(note[1]!);
      const b = note[2] ? idx(note[2]) : a;
      if (a < 0 || b < 0) return { parts, steps, error: `unknown participant in: ${line}` };
      steps.push({ kind: "note", from: Math.min(a, b), to: Math.max(a, b), label: note[3]! });
      continue;
    }
    const msg = /^([\w-]+)\s*(-->|->)\s*([\w-]+)\s*:\s*(.+)$/.exec(line);
    if (msg) {
      const a = idx(msg[1]!);
      const b = idx(msg[3]!);
      if (a < 0 || b < 0) return { parts, steps, error: `unknown participant in: ${line}` };
      steps.push({ kind: "msg", from: a, to: b, label: msg[4]!, dashed: msg[2] === "-->" });
      continue;
    }
    return { parts, steps, error: `can't parse: ${line}` };
  }
  return { parts, steps };
}

function wrap(text: string, maxChars: number): string[] {
  const lines: string[] = [];
  let cur = "";
  for (const w of text.split(/\s+/)) {
    if (cur && (cur + " " + w).length > maxChars) {
      lines.push(cur);
      cur = w;
    } else cur = cur ? `${cur} ${w}` : w;
  }
  if (cur) lines.push(cur);
  return lines;
}

function hashId(s: string): string {
  let h = 0;
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0;
  return `seq${(h >>> 0).toString(36)}`;
}

export function SequenceDiagram({ source }: { source: string }) {
  const { parts, steps, error } = parse(source);
  if (error || parts.length < 2) {
    return (
      <pre className="not-prose my-5 overflow-x-auto rounded-lg border border-red-500/50 p-4 text-xs text-red-300">
        {`sequence diagram error: ${error ?? "need at least two participants"}\n\n${source}`}
      </pre>
    );
  }
  const id = hashId(source);
  const gap = (W - 2 * PAD) / (parts.length - 1);
  const x = (i: number) => PAD + i * gap;
  const headH = 40;
  const headW = Math.min(gap - 14, 136);

  let y = 8 + headH + 22;
  let n = 0;
  const rows: ReactNode[] = [];
  for (const [k, s] of steps.entries()) {
    if (s.kind === "msg") {
      n += 1;
      const x1 = x(s.from);
      const x2 = x(s.to);
      const span = Math.max(Math.abs(x2 - x1), gap);
      const maxW = Math.min(W - 60, Math.max(span + 80, 330));
      const lines = wrap(s.label, Math.floor(maxW / MSG_CHAR));
      const labelTop = y;
      const lineY = y + lines.length * 15 + 6;
      const half = (Math.max(...lines.map((l) => l.length)) * MSG_CHAR) / 2;
      const mid = Math.min(W - half - 6, Math.max(half + 30, (x1 + x2) / 2));
      const dir = x2 >= x1 ? 1 : -1;
      rows.push(
        <g key={k}>
          <circle cx={14} cy={lineY} r={9} className="fill-brand" />
          <text x={14} y={lineY + 3.5} textAnchor="middle" className="fill-ink-950" fontSize={10} fontWeight={600}>
            {n}
          </text>
          {lines.map((l, i) => (
            <text key={i} x={mid} y={labelTop + 12 + i * 15} textAnchor="middle" className="fill-ink-100" fontSize={11.5}>
              {l}
            </text>
          ))}
          <line
            x1={x1 + dir * 3}
            y1={lineY}
            x2={x2 - dir * 4}
            y2={lineY}
            className="stroke-brand"
            strokeWidth={1.6}
            strokeDasharray={s.dashed ? "5 4" : undefined}
            markerEnd={`url(#${id}-arrow)`}
          />
        </g>,
      );
      y = lineY + 20;
    } else {
      const c = (x(s.from) + x(s.to)) / 2;
      const want = Math.max(x(s.to) - x(s.from) + 80, 430);
      let x0 = c - want / 2;
      let x3 = c + want / 2;
      if (x0 < 30) {
        x3 += 30 - x0;
        x0 = 30;
      }
      if (x3 > W - 4) {
        x0 -= x3 - (W - 4);
        x3 = W - 4;
      }
      x0 = Math.max(30, x0);
      const lines = wrap(s.label, Math.floor((x3 - x0 - 16) / NOTE_CHAR));
      const h = lines.length * 15 + 10;
      rows.push(
        <g key={k}>
          <rect x={x0} y={y} width={x3 - x0} height={h} rx={6} className="fill-ink-850 stroke-ink-700" strokeWidth={1} />
          {lines.map((l, i) => (
            <text key={i} x={(x0 + x3) / 2} y={y + 17 + i * 15} textAnchor="middle" className="fill-ink-300" fontSize={11.5}>
              {l}
            </text>
          ))}
        </g>,
      );
      y += h + 14;
    }
  }
  const H = y + 6;

  return (
    <figure className="not-prose my-6 overflow-x-auto rounded-lg border border-ink-800 bg-ink-900 p-3">
      <svg viewBox={`0 0 ${W} ${H}`} width="100%" role="img" aria-label="Sequence diagram" style={{ minWidth: 520, maxWidth: W * 1.25 }}>
        <defs>
          <marker id={`${id}-arrow`} viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
            <path d="M0,0 L10,5 L0,10 z" className="fill-brand" />
          </marker>
        </defs>
        {parts.map((p, i) => (
          <g key={p.id}>
            <line x1={x(i)} y1={8 + headH} x2={x(i)} y2={H - 4} className="stroke-ink-700" strokeWidth={1.2} strokeDasharray="3 4" />
            <rect x={x(i) - headW / 2} y={8} width={headW} height={headH} rx={7} className="fill-ink-950 stroke-ink-700" strokeWidth={1.2} />
            <text x={x(i)} y={p.sub ? 25 : 32} textAnchor="middle" className="fill-ink-100" fontSize={12.5} fontWeight={600}>
              {p.name}
            </text>
            {p.sub && (
              <text x={x(i)} y={40} textAnchor="middle" className="fill-ink-300 font-mono" fontSize={10.5}>
                {p.sub}
              </text>
            )}
          </g>
        ))}
        {rows}
      </svg>
    </figure>
  );
}
