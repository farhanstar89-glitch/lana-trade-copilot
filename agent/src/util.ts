// Shared helpers: tiny .env loader (no new dependency), time + formatting.
// Never log secrets — loadEnv only parses, callers choose what to print.
import { readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';

export function repoRoot(): string {
  // Run via npm scripts from the repo root; .env / agent/state live there.
  return process.cwd();
}

export function loadEnv(): void {
  const envPath = join(repoRoot(), '.env');
  if (!existsSync(envPath)) return;
  for (const line of readFileSync(envPath, 'utf8').split('\n')) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (m && process.env[m[1]] === undefined) process.env[m[1]] = m[2].trim();
  }
}

export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
export const nowIso = () => new Date().toISOString();
export const nowWib = () =>
  new Date().toLocaleString('en-GB', { timeZone: 'Asia/Jakarta', hour12: false });

export function fmt(n: number, digits = 4): string {
  if (!Number.isFinite(n)) return 'n/a';
  if (n === 0) return '0';
  if (Math.abs(n) >= 1000) return n.toLocaleString('en-US', { maximumFractionDigits: 2 });
  if (Math.abs(n) >= 1) return n.toFixed(Math.min(digits, 4));
  return n.toPrecision(4);
}

export function pct(n: number): string {
  return `${(n * 100).toFixed(2)}%`;
}
