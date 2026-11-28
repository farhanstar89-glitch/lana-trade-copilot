import { useCallback, useEffect, useRef, useState } from 'react';
import type { AgentCommand, AgentEvent, AgentState } from './types';
import { SAMPLE_EVENTS, SAMPLE_STATE } from './sample';
import { answerChat } from './chat';
import { normalizeEvents, normalizeState } from './normalize';

const usd = (n: number | undefined, digits = 2) =>
  typeof n === 'number' && Number.isFinite(n)
    ? `$${n.toLocaleString('en-US', { minimumFractionDigits: digits, maximumFractionDigits: digits })}`
    : '—';
const pct = (n: number | undefined) =>
  typeof n === 'number' && Number.isFinite(n) ? `${n >= 0 ? '+' : ''}${n.toFixed(2)}%` : '—';
const hhmm = (iso: string | null) => (iso ? iso.slice(11, 16) : '—');
const timeAgo = (iso: string) => {
  const s = Math.max(0, Math.floor((Date.now() - new Date(iso).getTime()) / 1000));
  if (s < 60) return `${s}s ago`;
  if (s < 3600) return `${Math.floor(s / 60)}m ago`;
  return `${Math.floor(s / 3600)}h ago`;
};

interface ChatMsg {
  id: number;
  from: 'user' | 'lana';
  text: string;
  note?: string;
}

const greetingFor = (s: AgentState) =>
  `Hi! I'm Lana, your trade copilot on HSKSwap. I'm watching ${s.pools.length} pools on ${s.chain} right now — portfolio ${usd(s.portfolio.totalValueUsdt)}, PnL ${usd(s.portfolio.pnlUsdt)} (${pct(s.portfolio.pnlPct)}) today. Ask me "why didn't you buy?" or tap a suggestion below!`;

const QUICK = [
  "why didn't you buy?",
  'show my PnL',
  'show positions',
  'what pools are you watching?',
  'set stop-loss to 3%',
  'pause trading',
];

/** Original cute avatar drawn in SVG — no real photo of anyone. */
function LanaAvatar({ size = 56 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 100 100" role="img" aria-label="Lana, your trade copilot">
      <circle cx="50" cy="52" r="46" fill="#ffd6e7" />
      {/* hair */}
      <path d="M50 8 C24 8 14 30 15 52 C15 66 20 78 26 82 C24 60 26 48 30 40 C36 28 64 28 70 40 C74 48 76 60 74 82 C80 78 85 66 85 52 C86 30 76 8 50 8 Z" fill="#ff8fb3" />
      <path d="M50 8 C34 8 26 18 24 30 C30 22 40 18 50 18 C60 18 70 22 76 30 C74 18 66 8 50 8 Z" fill="#ff6fa0" />
      {/* bow */}
      <path d="M68 16 L82 8 L80 24 Z" fill="#ff5c8a" />
      <path d="M68 16 L54 8 L56 24 Z" fill="#ff5c8a" />
      <circle cx="68" cy="16" r="4.5" fill="#e0447c" />
      {/* face */}
      <circle cx="50" cy="54" r="24" fill="#fff1f5" />
      <circle cx="41" cy="52" r="2.6" fill="#3a2a33" />
      <circle cx="59" cy="52" r="2.6" fill="#3a2a33" />
      <circle cx="42.2" cy="50.8" r="0.9" fill="#fff" />
      <circle cx="60.2" cy="50.8" r="0.9" fill="#fff" />
      <ellipse cx="34" cy="59" rx="4.5" ry="3" fill="#ffb6d5" opacity="0.85" />
      <ellipse cx="66" cy="59" rx="4.5" ry="3" fill="#ffb6d5" opacity="0.85" />
      <path d="M45 60 Q50 65 55 60" stroke="#e0447c" strokeWidth="2.2" fill="none" strokeLinecap="round" />
      {/* tiny chart hairpin */}
      <path d="M22 74 L28 68 L33 71 L40 63" stroke="#e0447c" strokeWidth="2" fill="none" strokeLinecap="round" />
    </svg>
  );
}

function Badge({ tone, children }: { tone: 'pink' | 'green' | 'amber' | 'grey'; children: React.ReactNode }) {
  return <span className={`badge badge-${tone}`}>{children}</span>;
}

export default function App() {
  const [state, setState] = useState<AgentState>(SAMPLE_STATE);
  const [events, setEvents] = useState<AgentEvent[]>(SAMPLE_EVENTS);
  const [connected, setConnected] = useState(false);
  const [stale, setStale] = useState(false);
  const [cmdNote, setCmdNote] = useState<string | null>(null);
  const [msgs, setMsgs] = useState<ChatMsg[]>([]);
  const [input, setInput] = useState('');
  const [sending, setSending] = useState(false);
  const msgId = useRef(0);
  const chatLog = useRef<HTMLDivElement>(null);
  const stateRef = useRef(state);
  stateRef.current = state;
  const greeted = useRef(false);

  const fetchState = useCallback(async () => {
    try {
      const [sRes, eRes, mRes] = await Promise.all([
        fetch('/api/state'),
        fetch('/api/events'),
        fetch('/api/mandate'),
      ]);
      if (!sRes.ok) throw new Error('no state file');
      const raw = await sRes.json();
      let allowlist: string[] | undefined;
      if (mRes.ok) {
        const m = await mRes.json();
        if (Array.isArray(m.allowlistTestnet)) allowlist = m.allowlistTestnet;
      }
      // The agent loop writes the canonical schema (web/README.md); the
      // normalizer also accepts older/foreign shapes, so a stale or
      // hand-edited state.json can never crash the UI.
      const normalized = normalizeState(raw, allowlist);
      setState(normalized);
      if (!greeted.current) {
        greeted.current = true;
        setMsgs([{ id: msgId.current++, from: 'lana', text: greetingFor(normalized) }]);
      }
      setConnected(true);
      setStale(Date.now() - new Date(raw.updatedAt ?? 0).getTime() > 3 * 60 * 1000);
      if (eRes.ok) {
        const ev = await eRes.json();
        const norm = normalizeEvents(ev);
        if (norm.length > 0) setEvents(norm);
      }
    } catch {
      setConnected(false);
      // Fall back to the bundled sample — always labelled DEMO in the UI.
      if (!greeted.current) {
        greeted.current = true;
        setMsgs([{ id: msgId.current++, from: 'lana', text: greetingFor(SAMPLE_STATE) }]);
      }
    }
  }, []);

  useEffect(() => {
    fetchState();
    const t = setInterval(fetchState, 2000);
    return () => clearInterval(t);
  }, [fetchState]);

  useEffect(() => {
    // Scroll only the chat log pane, never the whole page — the old
    // scrollIntoView on the end marker yanked the entire dashboard down
    // on first paint.
    const el = chatLog.current;
    if (el) el.scrollTo({ top: el.scrollHeight, behavior: 'smooth' });
  }, [msgs]);

  const postCommand = async (cmd: AgentCommand): Promise<boolean> => {
    try {
      const res = await fetch('/api/commands', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(cmd),
      });
      return res.ok;
    } catch {
      return false;
    }
  };

  const send = async (text: string) => {
    const q = text.trim();
    if (!q || sending) return;
    setInput('');
    setSending(true);
    const s = stateRef.current;
    setMsgs((m) => [...m, { id: msgId.current++, from: 'user', text: q }]);
    const reply = answerChat(q, s);
    if (reply.command) {
      const ok = await postCommand(reply.command);
      if (ok) {
        setCmdNote(`Command sent to agent: ${reply.command.action} → agent/src/commands.json (the loop polls it every tick)`);
      } else {
        setCmdNote('Dev server not connected — command applied locally for this demo only.');
      }
      if (reply.localPatch) {
        setState((prev) => ({ ...prev, ...reply.localPatch }));
      }
    }
    setMsgs((m) => [...m, { id: msgId.current++, from: 'lana', text: reply.text }]);
    setSending(false);
  };

  const isDemo = !connected || state.dataSource === 'mock';
  const liveBadge = !connected ? 'DEMO data' : stale ? 'STALE — loop quiet' : 'LIVE state';
  const lossPct = Math.min(100, (state.risk.dailyLossUsdt / Math.max(0.01, state.risk.dailyLossLimitUsdt)) * 100);
  const tradesPct = Math.min(100, (state.risk.tradesToday / Math.max(1, state.mandate.maxTradesPerDay)) * 100);
  const totalPnl = state.portfolio.pnlUsdt;
  const cooldownLeft = state.risk.inCooldown ? state.risk.cooldownRemainingSeconds : 0;

  return (
    <div className="app">
      <header className="header">
        <div className="brand">
          <LanaAvatar />
          <div>
            <h1>Lana Trade Copilot</h1>
            <p className="subtitle">Chat-first trading agent on HSKSwap · {state.chain}</p>
          </div>
        </div>
        <div className="header-badges">
          <Badge tone={state.paused ? 'amber' : 'green'}>{state.paused ? '⏸ Paused' : `● ${state.status}`}</Badge>
          <Badge tone="pink">{state.mode === 'live' ? 'LIVE trading' : 'PAPER trading'}</Badge>
          <Badge tone={!connected || stale ? 'amber' : 'green'}>{liveBadge}</Badge>
          <span className="updated">updated {timeAgo(state.updatedAt)}</span>
        </div>
      </header>

      {isDemo && (
        <div className="demo-banner">
          <strong>Demo data.</strong> The agent loop is not writing live state right now, so panels show a
          realistic sample (clearly labelled DEMO per pool). Start it with{' '}
          <code>npm run agent:paper</code> and this page switches to LIVE within 2 seconds.
        </div>
      )}
      {connected && stale && (
        <div className="demo-banner">
          <strong>Stale state.</strong> Connected to the agent&apos;s state file, but it has not been
          updated in over 3 minutes — the loop may have stopped. Numbers below are the last known
          values, not live. Restart with <code>npm run agent:paper</code>.
        </div>
      )}
      {cmdNote && <div className="cmd-note">{cmdNote}</div>}

      <main className="layout">
        {/* Left: pools + risk */}
        <section className="col col-left">
          <div className="card">
            <h2>Pools I&apos;m watching</h2>
            <p className="card-sub">HSKSwap testnet · spot vs 5-min TWAP · spread vs CEX</p>
            <ul className="pool-list">
              {state.pools.map((p) => {
                if (!p.hasPrice) {
                  return (
                    <li key={p.pair} className="pool">
                      <div className="pool-top">
                        <strong>{p.pair}</strong>
                        <Badge tone="amber">NO PRICE YET</Badge>
                      </div>
                      <div className="pool-meta">{p.priceNote ?? 'No on-chain price read for this pool yet.'}</div>
                    </li>
                  );
                }
                const diff = ((p.spotPriceUsdt - p.twapPriceUsdt) / p.twapPriceUsdt) * 100;
                const netEdge = p.spreadVsCexPct === null ? null : p.spreadVsCexPct - p.fee / 10000;
                return (
                  <li key={p.pair} className="pool">
                    <div className="pool-top">
                      <strong>{p.pair}</strong>
                      <Badge tone={p.source === 'live' ? 'green' : 'amber'}>{p.source === 'live' ? 'LIVE' : 'DEMO'}</Badge>
                    </div>
                    <div className="pool-nums">
                      <span>Spot <b>{usd(p.spotPriceUsdt, 4)}</b></span>
                      <span>TWAP <b>{usd(p.twapPriceUsdt, 4)}</b></span>
                      <span className={diff >= 0 ? 'up' : 'down'}>
                        {diff >= 0 ? '▲' : '▼'} {Math.abs(diff).toFixed(2)}%
                      </span>
                    </div>
                    <div className="pool-meta">
                      fee {(p.fee / 10000).toFixed(2)}%
                      {p.spreadVsCexPct === null ? (
                        <> · CEX spread n/a (testnet mock)</>
                      ) : (
                        <>
                          {' '}· CEX spread {p.spreadVsCexPct >= 0 ? '+' : ''}
                          {p.spreadVsCexPct.toFixed(2)}% · net edge{' '}
                          <b className={netEdge !== null && netEdge >= 0 ? 'up' : 'down'}>
                            {netEdge !== null && netEdge >= 0 ? '+' : ''}
                            {netEdge !== null ? netEdge.toFixed(2) : '—'}%
                          </b>
                        </>
                      )}
                    </div>
                  </li>
                );
              })}
            </ul>
          </div>

          <div className="card">
            <h2>Risk gauges</h2>
            <div className="gauge">
              <div className="gauge-label">
                <span>Daily loss vs limit</span>
                <span>
                  {usd(state.risk.dailyLossUsdt)} / {usd(state.risk.dailyLossLimitUsdt)}
                </span>
              </div>
              <div className="bar">
                <div className={`bar-fill ${lossPct > 80 ? 'bar-danger' : 'bar-ok'}`} style={{ width: `${lossPct}%` }} />
              </div>
            </div>
            <div className="gauge">
              <div className="gauge-label">
                <span>Trades today</span>
                <span>
                  {state.risk.tradesToday} / {state.mandate.maxTradesPerDay}
                </span>
              </div>
              <div className="bar">
                <div className="bar-fill bar-ok" style={{ width: `${tradesPct}%` }} />
              </div>
            </div>
            <dl className="facts">
              <div>
                <dt>Cooldown</dt>
                <dd>{cooldownLeft > 0 ? `${cooldownLeft}s left (until ${hhmm(state.risk.cooldownEndsAt)})` : `Ready — last trade ${hhmm(state.risk.lastTradeAt)}`}</dd>
              </div>
              <div>
                <dt>Stop-loss</dt>
                <dd>{state.mandate.stopLossPct}%</dd>
              </div>
              <div>
                <dt>Max trade size</dt>
                <dd>{usd(state.mandate.maxTradeSizeUsdt)}</dd>
              </div>
              <div>
                <dt>Max daily loss</dt>
                <dd>{usd(state.mandate.maxDailyLossUsdt)}</dd>
              </div>
              <div>
                <dt>Allowed pairs</dt>
                <dd>{state.mandate.allowedPairs.join(', ')}</dd>
              </div>
            </dl>
          </div>
        </section>

        {/* Center: chat */}
        <section className="col col-chat">
          <div className="card chat-card">
            <div className="chat-head">
              <LanaAvatar size={40} />
              <div>
                <h2>Chat with Lana</h2>
                <p className="card-sub">Answers come from my real agent state — not made up.</p>
              </div>
              <span className="chat-status">{state.paused ? '⏸ Paused' : '● Watching'}</span>
            </div>
            <div className="chat-log" aria-live="polite" ref={chatLog}>
              {msgs.map((m) => (
                <div key={m.id} className={`msg msg-${m.from}`}>
                  {m.from === 'lana' && <LanaAvatar size={28} />}
                  <div className="bubble">{m.text}</div>
                </div>
              ))}
            </div>
            <div className="chips">
              {QUICK.map((q) => (
                <button key={q} type="button" className="chip" onClick={() => send(q)}>
                  {q}
                </button>
              ))}
            </div>
            <form
              className="chat-input"
              onSubmit={(e) => {
                e.preventDefault();
                send(input);
              }}
            >
              <input
                value={input}
                onChange={(e) => setInput(e.target.value)}
                placeholder={"Ask Lana… e.g. \"why didn't you buy?\""}
                aria-label="Message Lana"
              />
              <button type="submit" disabled={sending || !input.trim()}>
                Send
              </button>
            </form>
          </div>
        </section>

        {/* Right: PnL, positions, history, activity */}
        <section className="col col-right">
          <div className="card pnl-card">
            <h2>PnL</h2>
            <div className={`pnl-big ${totalPnl >= 0 ? 'up' : 'down'}`}>
              {totalPnl >= 0 ? '+' : ''}
              {usd(totalPnl)}
            </div>
            <div className="pnl-sub">
              {pct(state.portfolio.pnlPct)} today · {state.mode} · USDT terms
            </div>
            <dl className="facts">
              <div>
                <dt>Total value</dt>
                <dd>{usd(state.portfolio.totalValueUsdt)}</dd>
              </div>
              <div>
                <dt>Cash</dt>
                <dd>{usd(state.portfolio.cashUsdt)}</dd>
              </div>
              <div>
                <dt>Realized</dt>
                <dd>{usd(state.portfolio.realizedUsdt)}</dd>
              </div>
              <div>
                <dt>Unrealized</dt>
                <dd>{usd(state.portfolio.unrealizedUsdt)}</dd>
              </div>
            </dl>
          </div>

          <div className="card">
            <h2>Live positions ({state.positions.length})</h2>
            {state.positions.length === 0 ? (
              <p className="empty">Flat — no open positions.</p>
            ) : (
              <ul className="pos-list">
                {state.positions.map((pos) => (
                  <li key={pos.pair} className="pos">
                    <div className="pos-top">
                      <strong>{pos.pair}</strong>
                      <span className={pos.pnlUsdt >= 0 ? 'up' : 'down'}>
                        {usd(pos.pnlUsdt)} ({pct(pos.pnlPct)})
                      </span>
                    </div>
                    <div className="pos-meta">
                      {pos.baseAmount} {pos.baseSymbol} · entry {usd(pos.entryPriceUsdt, 4)} →{' '}
                      {usd(pos.currentPriceUsdt, 4)} · worth {usd(pos.valueUsdt)}
                    </div>
                    <div className="pos-meta">Stop-loss {usd(pos.stopLossPriceUsdt, 4)} · opened {hhmm(pos.openedAt)}</div>
                  </li>
                ))}
              </ul>
            )}
          </div>

          <div className="card">
            <h2>Trade history</h2>
            {state.trades.length === 0 ? (
              <p className="empty">No trades yet today.</p>
            ) : (
              <ul className="trade-list">
                {state.trades.slice(0, 6).map((t) => (
                  <li key={t.id}>
                    <span className={`side side-${t.side}`}>{t.side.toUpperCase()}</span>
                    <span>
                      {t.pair} · {usd(t.sizeUsdt)}{t.priceUsdt !== undefined ? ` @ ${usd(t.priceUsdt, 4)}` : ''}
                    </span>
                    <span className="trade-time">{hhmm(t.at)}</span>
                  </li>
                ))}
              </ul>
            )}
            {state.lastSignal && (
              <div className="last-signal">
                <strong>Last signal:</strong> {state.lastSignal.direction.toUpperCase()} {state.lastSignal.pair} at{' '}
                {hhmm(state.lastSignal.at)} — {state.lastSignal.status}
                {state.lastSignal.blockedReason ? ` (${state.lastSignal.blockedReason})` : ''}
              </div>
            )}
          </div>

          <div className="card">
            <h2>Activity</h2>
            <ul className="event-list">
              {[...events].reverse().slice(0, 6).map((ev, i) => (
                <li key={`${ev.at}-${i}`}>
                  <span className={`dot dot-${ev.type}`} />
                  <span>
                    <b>{hhmm(ev.at)}</b> — {ev.text}
                  </span>
                </li>
              ))}
            </ul>
          </div>
        </section>
      </main>

      <footer className="footer">
        Lana Trade Copilot · HSK Chain Horizon Hackathon Seoul · Track 1 AI Agent Trading · HSKSwap testnet
        (chain 133) · {isDemo ? 'Sample data — start the agent loop for live state.' : stale ? 'Stale state — loop has not written recently.' : 'Live agent state, refreshed every 2s.'}
      </footer>
    </div>
  );
}
