// Two-device partner-sync E2E: iPhone simulator (test account A) + Android emulator (test account B).
// Usage: npm run e2e:sync [-- --only <scenario>] [-- --allow-non-local]
// Needs Metro (npx expo start --dev-client), the backend in the dev profile, and Maestro + Java 17 via mise.
// Optional env: E2E_IOS_UDID, E2E_ANDROID_SERIAL, E2E_ANDROID_AVD (default BabyTrack_API_35), and
// E2E_ANDROID_PIN to unlock a PIN-locked emulator after a cold boot (keep it out of the repo).
// The local-API guard checks EXPO_PUBLIC_API_URL from the environment or .env.local, while the app uses
// the URL Metro bundled when it started: start Metro with the same .env.local, and restart it after changing it.
/// <reference types="node" />
import type { ChildProcess } from 'node:child_process';
import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import {
  isLocalApiUrl,
  maestroArgs,
  makeRunId,
  metroUrlFor,
  parseCliArgs,
  parseEnvFile,
  runsToPrune,
  summarize,
  type DeviceAction,
  type Platform,
  type Step,
  type StepResult,
} from './lib.ts';
import { SCENARIOS, signInSteps } from './scenarios.ts';

const ROOT = path.resolve(import.meta.dirname, '..', '..');
const ARTIFACTS_DIR = path.join(ROOT, 'e2e-artifacts');
const APP_ID = 'com.dominik.babytrack';
const KEEP_RUNS = 10;
const SYNC_TIMEOUT_MS = 20_000;
const STEP_TIMEOUT_MS = 5 * 60_000;
const ANDROID_BOOT_TIMEOUT_MS = 10 * 60_000;
const ANDROID_SDK = process.env.ANDROID_HOME ?? path.join(os.homedir(), 'Library', 'Android', 'sdk');
const ADB = path.join(ANDROID_SDK, 'platform-tools', 'adb');
const EMULATOR = path.join(ANDROID_SDK, 'emulator', 'emulator');

class PreflightError extends Error {}

function log(message: string): void {
  console.log(`[e2e] ${message}`);
}

function run(cmd: string, args: string[], options: { timeoutMs?: number } = {}): string {
  return execFileSync(cmd, args, {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
    timeout: options.timeoutMs ?? 60_000,
  }).trim();
}

function tryRun(cmd: string, args: string[]): string | null {
  try {
    return run(cmd, args);
  } catch {
    return null;
  }
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

// ---------------------------------------------------------------- preflight

function readApiUrl(): string {
  // Like Expo: a variable already in the environment wins over .env files
  if (process.env.EXPO_PUBLIC_API_URL) return process.env.EXPO_PUBLIC_API_URL;
  const envFile = path.join(ROOT, '.env.local');
  if (!fs.existsSync(envFile)) throw new PreflightError('.env.local not found; EXPO_PUBLIC_API_URL is unknown');
  const url = parseEnvFile(fs.readFileSync(envFile, 'utf8')).EXPO_PUBLIC_API_URL;
  if (!url) throw new PreflightError('EXPO_PUBLIC_API_URL is missing from .env.local');
  return url;
}

function macIpv4Addresses(): string[] {
  return Object.values(os.networkInterfaces())
    .flat()
    .filter((i): i is os.NetworkInterfaceInfo => !!i && i.family === 'IPv4' && !i.internal)
    .map((i) => i.address);
}

async function httpOk(url: string, init?: RequestInit): Promise<Response | null> {
  try {
    return await fetch(url, { ...init, signal: AbortSignal.timeout(5_000) });
  } catch {
    return null;
  }
}

interface Tools {
  maestro: string;
  javaHome: string;
}

function resolveTools(): Tools {
  const maestroDir = tryRun('mise', ['where', 'maestro']);
  const javaHome = tryRun('mise', ['where', 'java@temurin-17']);
  if (!maestroDir) throw new PreflightError('Maestro not found: install it with `mise install maestro`');
  if (!javaHome) throw new PreflightError('Java 17 not found: install it with `mise install java@temurin-17`');
  const maestro = path.join(maestroDir, 'bin', 'maestro');
  try {
    fs.accessSync(maestro, fs.constants.X_OK);
  } catch {
    throw new PreflightError(`Maestro binary is missing or not executable: ${maestro}`);
  }
  return { maestro, javaHome };
}

/** Returns the host the iOS simulator uses to reach Metro (the Mac's LAN address). */
async function preflight(apiUrl: string, allowNonLocal: boolean): Promise<string> {
  const macAddresses = macIpv4Addresses();
  const apiHost = new URL(apiUrl).hostname;
  if (!allowNonLocal) {
    if (apiHost === 'localhost' || apiHost.startsWith('127.')) {
      throw new PreflightError(
        `EXPO_PUBLIC_API_URL (${apiUrl}) is loopback; the Android emulator can't reach it. Use this Mac's LAN IP (${macAddresses.join(', ')}).`,
      );
    }
    if (!macAddresses.includes(apiHost)) {
      throw new PreflightError(
        `EXPO_PUBLIC_API_URL host ${apiHost} is not this Mac (${macAddresses.join(', ') || 'no LAN address'}). ` +
          'The DHCP address probably changed: update .env.local and restart Metro.',
      );
    }
  }
  const macHost = macAddresses.includes(apiHost) ? apiHost : macAddresses[0];
  if (!macHost) throw new PreflightError('This Mac has no LAN IPv4 address for the simulator to reach Metro');

  const metro = await httpOk('http://localhost:8081/status');
  if (!metro || !(await metro.text()).includes('packager-status:running')) {
    throw new PreflightError('Metro is not running on :8081; start it with `npx expo start --dev-client --lan`');
  }
  const health = await httpOk(`${apiUrl}/actuator/health`);
  if (!health?.ok) {
    throw new PreflightError(`Backend is not healthy at ${apiUrl}/actuator/health; start it with ` +
      "`cd backend && ./gradlew bootRun --args='--spring.profiles.active=dev'`");
  }
  // An invalid account is rejected with 400 by the endpoint, and changes nothing; 404 means no dev profile
  const devLogin = await httpOk(`${apiUrl}/api/auth/dev-login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ account: 'probe' }),
  });
  if (!devLogin || devLogin.status === 404) {
    throw new PreflightError('dev-login is unavailable: start the backend with the dev profile');
  }
  return macHost;
}

// ---------------------------------------------------------------- devices

interface Devices {
  ios: string;
  android: string;
}

interface SimDevice {
  udid: string;
  name: string;
  state: string;
  isAvailable: boolean;
}

/** Reads the simulator's bundle folder, so it works while the simulator is shut down. */
function simHasApp(udid: string): boolean {
  const bundles = path.join(os.homedir(), 'Library/Developer/CoreSimulator/Devices', udid, 'data/Containers/Bundle/Application');
  if (!fs.existsSync(bundles)) return false;
  return fs.readdirSync(bundles).some((container) =>
    fs
      .readdirSync(path.join(bundles, container))
      .filter((entry) => entry.endsWith('.app'))
      .some((app) => tryRun('plutil', ['-extract', 'CFBundleIdentifier', 'raw', path.join(bundles, container, app, 'Info.plist')]) === APP_ID),
  );
}

function prepareIos(): string {
  const list = JSON.parse(run('xcrun', ['simctl', 'list', 'devices', 'available', '-j'])) as {
    devices: Record<string, SimDevice[]>;
  };
  const sims = Object.values(list.devices).flat();
  const wanted = process.env.E2E_IOS_UDID;
  // Several "iPhone 17" can exist (one per runtime); prefer the booted one, then one with the app
  const iphones = sims.filter((s) => s.name === 'iPhone 17');
  const sim = wanted
    ? sims.find((s) => s.udid === wanted)
    : (iphones.find((s) => s.state === 'Booted') ?? iphones.find((s) => simHasApp(s.udid)) ?? iphones[0]);
  if (!sim) throw new PreflightError(wanted ? `Simulator ${wanted} not found` : 'No "iPhone 17" simulator found');
  if (sim.state !== 'Booted') {
    log(`booting iOS simulator ${sim.name} (${sim.udid})`);
    run('xcrun', ['simctl', 'boot', sim.udid]);
  }
  run('xcrun', ['simctl', 'bootstatus', sim.udid, '-b'], { timeoutMs: 5 * 60_000 });
  if (tryRun('xcrun', ['simctl', 'get_app_container', sim.udid, APP_ID]) === null) {
    throw new PreflightError(
      `${APP_ID} is not installed on the simulator: build and install it with \`npx expo run:ios\` ` +
        `(or \`xcrun simctl install ${sim.udid} <path>/BabyTrack.app\`)`,
    );
  }
  return sim.udid;
}

function runningEmulators(): string[] {
  return run(ADB, ['devices'])
    .split('\n')
    .map((line) => line.split('\t'))
    .filter(([serial, state]) => serial.startsWith('emulator-') && state === 'device')
    .map(([serial]) => serial);
}

function keyguardShowing(serial: string): boolean {
  const windows = tryRun(ADB, ['-s', serial, 'shell', 'dumpsys', 'window']);
  // An unreadable state must not count as "unlocked", or Maestro fails later with a confusing error
  if (windows === null) throw new PreflightError(`Could not read the lock screen state of ${serial} (adb dumpsys window failed)`);
  return /KeyguardStateMonitor\s+mIsShowing=true/.test(windows);
}

/**
 * A cold-booted emulator with a screen lock keeps user storage encrypted until the first unlock, and
 * Maestro's driver can't start. A swipe-only lock is dismissed; a PIN comes from E2E_ANDROID_PIN
 * (an environment variable, never stored in the repo).
 */
async function unlockAndroid(serial: string): Promise<void> {
  const shell = (...args: string[]) => run(ADB, ['-s', serial, 'shell', ...args]);
  if (!keyguardShowing(serial)) return;
  log('dismissing the emulator lock screen');
  shell('input', 'keyevent', 'KEYCODE_WAKEUP');
  shell('wm', 'dismiss-keyguard');
  await sleep(1_500);
  if (!keyguardShowing(serial)) return;

  const pin = process.env.E2E_ANDROID_PIN;
  if (!pin) {
    throw new PreflightError(
      `Emulator ${serial} is on its PIN lock screen and Maestro can't drive it. ` +
        'Unlock it by hand, or set E2E_ANDROID_PIN so the runner unlocks it.',
    );
  }
  if (!/^\d{4,16}$/.test(pin)) throw new PreflightError('E2E_ANDROID_PIN must be 4–16 digits');
  try {
    shell('input', 'text', pin);
    shell('input', 'keyevent', 'KEYCODE_ENTER');
  } catch {
    // Node's error message would contain the full adb command line, PIN included
    throw new PreflightError(`Could not enter E2E_ANDROID_PIN on ${serial}`);
  }
  const deadline = Date.now() + 15_000;
  while (keyguardShowing(serial)) {
    if (Date.now() > deadline) throw new PreflightError(`Could not unlock ${serial}: is E2E_ANDROID_PIN correct?`);
    await sleep(1_000);
  }
}

async function prepareAndroid(): Promise<string> {
  let serial = process.env.E2E_ANDROID_SERIAL ?? runningEmulators()[0];
  if (!serial) {
    const avd = process.env.E2E_ANDROID_AVD ?? 'BabyTrack_API_35';
    if (!fs.existsSync(EMULATOR)) throw new PreflightError(`Android emulator not found at ${EMULATOR}; set ANDROID_HOME`);
    log(`starting Android emulator ${avd} (headless)`);
    const child = spawn(EMULATOR, ['-avd', avd, '-no-snapshot-save', '-no-window', '-no-audio'], {
      detached: true,
      stdio: 'ignore',
    });
    let spawnError: Error | null = null;
    child.on('error', (e) => (spawnError = e));
    child.unref();
    const deadline = Date.now() + ANDROID_BOOT_TIMEOUT_MS;
    while (!(serial = runningEmulators()[0])) {
      if (spawnError) throw new PreflightError(`Could not start emulator ${avd}: ${(spawnError as Error).message}`);
      if (Date.now() > deadline) throw new PreflightError(`Emulator ${avd} did not come up`);
      await sleep(2_000);
    }
  }
  const deadline = Date.now() + ANDROID_BOOT_TIMEOUT_MS;
  while (tryRun(ADB, ['-s', serial, 'shell', 'getprop', 'sys.boot_completed']) !== '1') {
    if (Date.now() > deadline) throw new PreflightError(`Emulator ${serial} did not finish booting`);
    await sleep(2_000);
  }
  await unlockAndroid(serial);
  run(ADB, ['-s', serial, 'shell', 'settings', 'put', 'global', 'verifier_verify_adb_installs', '0']);
  if (!tryRun(ADB, ['-s', serial, 'shell', 'pm', 'path', APP_ID])) {
    throw new PreflightError(`${APP_ID} is not installed on ${serial}: build and install it with \`npx expo run:android\``);
  }
  return serial;
}

// ---------------------------------------------------------------- steps and evidence

function screenshot(devices: Devices, file: string): void {
  try {
    run('xcrun', ['simctl', 'io', devices.ios, 'screenshot', `${file}-ios.png`]);
  } catch (e) {
    log(`iOS screenshot failed: ${(e as Error).message}`);
  }
  try {
    const png = execFileSync(ADB, ['-s', devices.android, 'exec-out', 'screencap', '-p'], { timeout: 30_000 });
    fs.writeFileSync(`${file}-android.png`, png);
  } catch (e) {
    log(`Android screenshot failed: ${(e as Error).message}`);
  }
}

/** Maestro's environment: Java 17, no analytics, and no emulator PIN (it has no use for it). */
function maestroEnv(tools: Tools): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...process.env, JAVA_HOME: tools.javaHome, MAESTRO_CLI_NO_ANALYTICS: '1' };
  delete env.E2E_ANDROID_PIN;
  return env;
}

function setAirplaneMode(serial: string, on: boolean): void {
  run(ADB, ['-s', serial, 'shell', 'cmd', 'connectivity', 'airplane-mode', on ? 'enable' : 'disable']);
}

function deviceAction(devices: Devices, device: Platform, action: DeviceAction): void {
  if (device !== 'android') throw new Error(`${action} is only supported on Android`);
  log(`${action} on Android`);
  setAirplaneMode(devices.android, action === 'airplane-on');
}

/** The Maestro process of the step in progress, so a signal handler can stop it. */
let activeMaestro: ChildProcess | null = null;

function runMaestro(tools: Tools, deviceId: string, step: Step): Promise<{ ok: boolean; output: string }> {
  return new Promise((resolve) => {
    const child = spawn(tools.maestro, maestroArgs(deviceId, step), {
      cwd: ROOT,
      env: maestroEnv(tools),
    });
    activeMaestro = child;
    let output = '';
    child.stdout.on('data', (chunk) => (output += chunk));
    child.stderr.on('data', (chunk) => (output += chunk));
    const timer = setTimeout(() => {
      output += `\n[e2e] step timed out after ${STEP_TIMEOUT_MS / 1000}s`;
      child.kill('SIGKILL');
    }, STEP_TIMEOUT_MS);
    // Without this, a missing or non-executable binary is an unhandled 'error' event that crashes the run
    child.on('error', (e) => {
      clearTimeout(timer);
      activeMaestro = null;
      resolve({ ok: false, output: `${output}\n[e2e] could not start maestro: ${e.message}` });
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      activeMaestro = null;
      resolve({ ok: code === 0, output });
    });
  });
}

/** Last meaningful line of Maestro's output, for the summary table. */
function failureReason(output: string): string {
  const lines = output.split('\n').map((l) => l.trim()).filter(Boolean);
  // "Assertion is false: …" and "Element not found: …" carry the resolved values, unlike "… ${NOTE} … FAILED"
  const reason =
    lines.find((l) => /^(Assertion is false|Element not found)/.test(l)) ??
    lines.find((l) => /failed|timed out/i.test(l));
  return (reason ?? lines.at(-1) ?? 'unknown error').slice(0, 120);
}

interface RunContext {
  tools: Tools;
  devices: Devices;
  runDir: string;
  results: StepResult[];
  counter: number;
}

/** Runs the steps in order; after a failure the rest of the list is skipped. Returns false on failure. */
async function runSteps(ctx: RunContext, steps: Step[]): Promise<boolean> {
  for (let i = 0; i < steps.length; i++) {
    const step = steps[i];
    const index = String(++ctx.counter).padStart(2, '0');
    const base = path.join(ctx.runDir, `${index}-${step.scenario}-${step.label.replace(/[^a-zA-Z0-9]+/g, '-')}`);
    log(`${index} ${step.scenario}: ${step.label}`);
    const started = Date.now();
    let result: { ok: boolean; output: string };
    try {
      if (step.before) deviceAction(ctx.devices, step.device, step.before);
      result = await runMaestro(ctx.tools, ctx.devices[step.device], step);
    } catch (e) {
      result = { ok: false, output: `[e2e] ${(e as Error).message}` };
    }
    // e.g. airplane mode off again, whatever happened in the flow; the screenshot shows the state before it.
    // A failure here fails the step instead of aborting the run, so its log and the summary are kept.
    if (step.after) {
      screenshot(ctx.devices, `${base}-before-${step.after}`);
      try {
        deviceAction(ctx.devices, step.device, step.after);
      } catch (e) {
        result = { ok: false, output: `${result.output}\n[e2e] ${step.after} failed: ${(e as Error).message}` };
      }
    }
    const { ok, output } = result;
    const ms = Date.now() - started;
    if (step.check || !ok) screenshot(ctx.devices, base);
    if (ok) {
      ctx.results.push({ scenario: step.scenario, label: step.label, device: step.device, status: 'pass', ms });
      continue;
    }
    fs.writeFileSync(`${base}.log`, output);
    const error = failureReason(output);
    log(`FAIL ${step.label}: ${error} (log: ${path.relative(ROOT, base)}.log)`);
    ctx.results.push({ scenario: step.scenario, label: step.label, device: step.device, status: 'fail', ms, error });
    for (const skipped of steps.slice(i + 1)) {
      ctx.results.push({ scenario: skipped.scenario, label: skipped.label, device: skipped.device, status: 'skip', ms: 0 });
    }
    return false;
  }
  return true;
}

function pruneArtifacts(currentRunId: string): void {
  const runs = fs
    .readdirSync(ARTIFACTS_DIR, { withFileTypes: true })
    .filter((d) => d.isDirectory())
    .map((d) => ({ name: d.name, mtimeMs: fs.statSync(path.join(ARTIFACTS_DIR, d.name)).mtimeMs }));
  for (const dir of runsToPrune(runs, KEEP_RUNS, currentRunId)) {
    fs.rmSync(path.join(ARTIFACTS_DIR, dir), { recursive: true, force: true });
  }
}

// ---------------------------------------------------------------- main

async function main(): Promise<number> {
  const options = parseCliArgs(process.argv.slice(2));
  const scenarios = options.only ? SCENARIOS.filter((s) => s.name === options.only) : SCENARIOS;
  if (scenarios.length === 0) {
    throw new PreflightError(`Unknown scenario "${options.only}"; known: ${SCENARIOS.map((s) => s.name).join(', ')}`);
  }

  // Guard before anything touches a device: tests sign in and reset data on the API they point at
  const apiUrl = readApiUrl();
  if (!options.allowNonLocal && !isLocalApiUrl(apiUrl)) {
    throw new PreflightError(
      `Refusing to run against non-local API ${apiUrl}. The run resets test-account data; pass --allow-non-local to override.`,
    );
  }
  const macHost = await preflight(apiUrl, options.allowNonLocal);
  const tools = resolveTools();
  log(`API ${apiUrl}, Metro via ${macHost}`);

  const devices: Devices = { ios: prepareIos(), android: await prepareAndroid() };
  log(`devices: iOS ${devices.ios}, Android ${devices.android}`);
  // A previous run may have been killed mid-offline-scenario; never leave the emulator offline
  setAirplaneMode(devices.android, false);
  const restoreNetwork = () => {
    try {
      setAirplaneMode(devices.android, false);
    } catch {
      // best effort while exiting
    }
  };
  // Ctrl+C, a closed terminal or `kill`: stop the running flow and bring the network back before exiting
  const onSignal = (signal: NodeJS.Signals, code: number) => () => {
    log(`${signal}, stopping`);
    activeMaestro?.kill('SIGKILL');
    restoreNetwork();
    process.exit(code);
  };
  process.once('SIGINT', onSignal('SIGINT', 130));
  process.once('SIGTERM', onSignal('SIGTERM', 143));
  process.once('SIGHUP', onSignal('SIGHUP', 129));

  const runId = makeRunId(new Date());
  const runDir = path.join(ARTIFACTS_DIR, runId);
  fs.mkdirSync(runDir, { recursive: true });
  log(`run ${runId}, artifacts in ${path.relative(ROOT, runDir)}`);

  const ctx: RunContext = { tools, devices, runDir, results: [], counter: 0 };
  const metroUrl: Record<Platform, string> = {
    ios: metroUrlFor('ios', macHost),
    android: metroUrlFor('android', macHost),
  };
  try {
    const signedIn = await runSteps(ctx, signInSteps({ metroUrl }));
    for (const scenario of scenarios) {
      const steps = scenario.steps({ runId, syncTimeoutMs: SYNC_TIMEOUT_MS });
      if (signedIn) await runSteps(ctx, steps);
      else ctx.results.push(...steps.map((s): StepResult => ({ ...s, status: 'skip', ms: 0 })));
    }
  } finally {
    restoreNetwork();
  }

  console.log(`\n${summarize(ctx.results)}\nArtifacts: ${path.relative(ROOT, runDir)}`);
  pruneArtifacts(runId);
  return ctx.results.every((r) => r.status === 'pass') ? 0 : 1;
}

main().then(
  (code) => process.exit(code),
  (e: unknown) => {
    console.error(`[e2e] ${e instanceof PreflightError ? 'preflight: ' : ''}${(e as Error).message}`);
    process.exit(2);
  },
);
