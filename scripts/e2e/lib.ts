// Pure helpers of the two-device E2E runner (`run-sync.ts`). No I/O here, so Jest covers them.

export type Platform = 'ios' | 'android';

/** Something the runner does to a device around a step (not through Maestro). */
export type DeviceAction = 'airplane-on' | 'airplane-off';

/** One Maestro invocation on one device. */
export interface Step {
  scenario: string;
  label: string;
  device: Platform;
  /** Flow path relative to the repo root, e.g. `.maestro/feeding/add.yaml` */
  flow: string;
  env: Record<string, string>;
  /** Assertion steps get screenshots of both devices afterwards */
  check?: boolean;
  /** Runs on the step's device before the flow */
  before?: DeviceAction;
  /** Runs on the step's device after the flow, also when it failed */
  after?: DeviceAction;
}

export type StepStatus = 'pass' | 'fail' | 'skip';

export interface StepResult {
  scenario: string;
  label: string;
  device: Platform;
  status: StepStatus;
  ms: number;
  error?: string;
}

export interface CliOptions {
  only: string | null;
  allowNonLocal: boolean;
}

function ipv4Octets(host: string): number[] | null {
  const parts = host.split('.');
  if (parts.length !== 4) return null;
  const octets = parts.map((part) => (/^\d{1,3}$/.test(part) ? Number(part) : NaN));
  return octets.every((n) => n >= 0 && n <= 255) ? octets : null;
}

/** True for loopback, the Android emulator's host alias and private IPv4 ranges. */
export function isLocalApiUrl(url: string): boolean {
  let host: string;
  try {
    host = new URL(url).hostname;
  } catch {
    return false;
  }
  if (host === 'localhost' || host === '10.0.2.2') return true;
  const octets = ipv4Octets(host);
  if (!octets) return false;
  const [a, b] = octets;
  return (
    a === 127 ||
    a === 10 ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168)
  );
}

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

/** `e2e-MMDD-HHMMSS` in local time; short, because notes built from it must stay under 40 characters. */
export function makeRunId(now: Date): string {
  return (
    `e2e-${pad2(now.getMonth() + 1)}${pad2(now.getDate())}-` +
    `${pad2(now.getHours())}${pad2(now.getMinutes())}${pad2(now.getSeconds())}`
  );
}

/** Metro as each device sees it: the simulator shares the Mac's network, the emulator goes through 10.0.2.2. */
export function metroUrlFor(platform: Platform, macHost: string): string {
  return platform === 'ios' ? `http://${macHost}:8081` : 'http://10.0.2.2:8081';
}

/** CLI arguments for `maestro`; passed to spawn as an array, so values are never shell-split. */
export function maestroArgs(deviceId: string, step: Step): string[] {
  const env = Object.entries(step.env).flatMap(([key, value]) => ['-e', `${key}=${value}`]);
  return ['--device', deviceId, 'test', step.flow, ...env];
}

/** Parses `KEY=value` lines of a dotenv file (comments, blanks and quotes handled). */
export function parseEnvFile(text: string): Record<string, string> {
  const env: Record<string, string> = {};
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const eq = line.indexOf('=');
    if (eq <= 0) continue;
    const key = line.slice(0, eq).trim();
    const value = line.slice(eq + 1).trim().replace(/^(["'])(.*)\1$/, '$2');
    env[key] = value;
  }
  return env;
}

export function parseCliArgs(argv: readonly string[]): CliOptions {
  const options: CliOptions = { only: null, allowNonLocal: false };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--allow-non-local') options.allowNonLocal = true;
    else if (arg === '--only') {
      const value = argv[++i];
      if (!value || value.startsWith('--')) throw new Error('--only needs a scenario name');
      options.only = value;
    } else if (arg.startsWith('--only=')) options.only = arg.slice('--only='.length);
    else throw new Error(`Unknown argument: ${arg}`);
  }
  return options;
}

function formatSeconds(ms: number): string {
  return `${(ms / 1000).toFixed(1)}s`;
}

/** The PASS/FAIL table printed at the end of a run, plus a one-line verdict. */
export function summarize(results: readonly StepResult[]): string {
  const rows = results.map((r) => [
    r.status.toUpperCase(),
    r.scenario,
    r.label,
    r.device,
    r.status === 'skip' ? '' : formatSeconds(r.ms),
    r.error ?? '',
  ]);
  const header = ['RESULT', 'SCENARIO', 'STEP', 'DEVICE', 'TIME', 'ERROR'];
  const widths = header.map((h, col) => Math.max(h.length, ...rows.map((row) => row[col].length)));
  const line = (cells: string[]) =>
    cells
      .map((cell, col) => cell.padEnd(widths[col]))
      .join('  ')
      .trimEnd();

  const failed = results.filter((r) => r.status === 'fail').length;
  const skipped = results.filter((r) => r.status === 'skip').length;
  const passed = results.length - failed - skipped;
  const verdict =
    failed === 0 && skipped === 0
      ? `PASS: ${passed}/${results.length} steps`
      : `FAIL: ${failed} failed, ${skipped} skipped, ${passed} passed of ${results.length} steps`;

  return [line(header), ...rows.map(line), '', verdict].join('\n');
}

export interface RunDir {
  name: string;
  mtimeMs: number;
}

/**
 * Run directories beyond the newest `keep`, oldest first. Ordered by modification time, because run ids
 * have no year (`e2e-0102-…` sorts before `e2e-1231-…`); the current run is never pruned.
 */
export function runsToPrune(runDirs: readonly RunDir[], keep: number, currentRunId: string): string[] {
  const sorted = runDirs
    .filter((d) => d.name.startsWith('e2e-') && d.name !== currentRunId)
    .sort((a, b) => a.mtimeMs - b.mtimeMs || a.name.localeCompare(b.name));
  // The current run takes one of the `keep` slots
  return sorted.slice(0, Math.max(0, sorted.length - (keep - 1))).map((d) => d.name);
}
