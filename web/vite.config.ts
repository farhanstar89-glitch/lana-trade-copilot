import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const webDir = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(webDir, '..');
const stateFile = path.join(repoRoot, 'agent', 'state', 'state.json');
const eventsFile = path.join(repoRoot, 'agent', 'state', 'events.jsonl');
const commandsFile = path.join(repoRoot, 'agent', 'src', 'commands.json');
const commandsLog = path.join(repoRoot, 'agent', 'state', 'commands.jsonl');
const mandateFile = path.join(repoRoot, 'agent', 'src', 'mandate.json');

// Action names MUST match agent/src/guards/mandate.ts `Command['action']`.
// The loop only consumes a command whose numeric `seq` is greater than the
// last one it saw, so every write bumps seq from the current file.
const VALID_ACTIONS = new Set([
  'pause',
  'resume',
  'setStopLossPct',
  'setMaxTradeUsd',
  'setMaxDailyLossUsd',
  'setCooldownSec',
  'setMinConfidence',
]);

function readJsonFile(res: { setHeader: (k: string, v: string) => void; end: (b?: string) => void; statusCode: number }, file: string) {
  try {
    const raw = fs.readFileSync(file, 'utf-8');
    res.setHeader('Content-Type', 'application/json');
    res.end(raw);
  } catch {
    res.statusCode = 404;
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify({ error: 'not-found', file: path.relative(repoRoot, file) }));
  }
}

// Dev-server API: serves the agent's live state files and accepts chat
// commands. No Express, no extra dependency — plain Vite middleware.
// The built app (vite preview / static hosting) has no middleware, so the
// frontend falls back to the bundled sample state and labels it DEMO.
export default defineConfig({
  root: webDir,
  plugins: [
    react(),
    {
      name: 'lana-state-api',
      configureServer(server) {
        server.middlewares.use('/api/state', (_req, res) => readJsonFile(res, stateFile));
        server.middlewares.use('/api/mandate', (_req, res) => readJsonFile(res, mandateFile));
        server.middlewares.use('/api/events', (_req, res) => {
          try {
            const lines = fs.readFileSync(eventsFile, 'utf-8').trim().split('\n').filter(Boolean);
            res.setHeader('Content-Type', 'application/json');
            res.end(JSON.stringify(lines.map((l) => JSON.parse(l))));
          } catch {
            res.statusCode = 404;
            res.setHeader('Content-Type', 'application/json');
            res.end(JSON.stringify({ error: 'not-found' }));
          }
        });
        server.middlewares.use('/api/commands', (req, res) => {
          if (req.method !== 'POST') {
            res.statusCode = 405;
            res.end(JSON.stringify({ error: 'POST only' }));
            return;
          }
          let body = '';
          req.on('data', (c: Buffer) => {
            body += c.toString();
            if (body.length > 4096) req.destroy();
          });
          req.on('end', () => {
            try {
              const cmd = JSON.parse(body);
              if (!VALID_ACTIONS.has(cmd.action)) throw new Error(`unknown action: ${cmd.action}`);
              let seq = 1;
              try {
                const prev = JSON.parse(fs.readFileSync(commandsFile, 'utf-8'));
                if (typeof prev.seq === 'number') seq = prev.seq + 1;
              } catch {
                // No previous command file — start at seq 1.
              }
              const record = {
                seq,
                action: cmd.action,
                value: cmd.value ?? null,
                at: cmd.at ?? new Date().toISOString(),
              };
              fs.mkdirSync(path.dirname(commandsFile), { recursive: true });
              fs.writeFileSync(commandsFile, JSON.stringify(record, null, 2) + '\n');
              fs.appendFileSync(commandsLog, JSON.stringify(record) + '\n');
              res.setHeader('Content-Type', 'application/json');
              res.end(JSON.stringify({ ok: true, ...record }));
            } catch (e) {
              res.statusCode = 400;
              res.setHeader('Content-Type', 'application/json');
              res.end(JSON.stringify({ error: String(e) }));
            }
          });
        });
      },
    },
  ],
  server: { port: 5173, host: '127.0.0.1' },
});
