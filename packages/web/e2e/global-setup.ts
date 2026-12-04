// Builds dist/ and serves it with `vite preview` for the e2e specs. Teardown kills the whole
// preview process group. The build and preview run in child processes because web tests may not
// import vite directly.
import { execFile, spawn, type ChildProcess } from 'node:child_process';
import { createRequire } from 'node:module';
import { connect } from 'node:net';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { PREVIEW_PORT } from '../playwright.config';

const run = promisify(execFile);
const webRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const viteBin = join(
  dirname(createRequire(resolve(webRoot, 'package.json')).resolve('vite/package.json')),
  'bin/vite.js',
);

function portAnswers(port: number): Promise<boolean> {
  return new Promise((done) => {
    const socket = connect({ port, host: '127.0.0.1' });
    socket.once('connect', () => {
      socket.destroy();
      done(true);
    });
    socket.once('error', () => {
      socket.destroy();
      done(false);
    });
  });
}

async function waitForPort(port: number, child: ChildProcess, timeoutMs: number): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (child.exitCode !== null) {
      throw new Error(
        `vite preview exited with code ${child.exitCode} before port ${port} answered`,
      );
    }
    if (await portAnswers(port)) return;
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error(`port ${port} did not answer within ${timeoutMs} ms`);
}

function killGroup(child: ChildProcess, signal: NodeJS.Signals): void {
  if (child.pid === undefined) return;
  try {
    // Negative pid addresses the process group created by `detached: true`.
    process.kill(-child.pid, signal);
  } catch {
    // Group already gone.
  }
}

export default async function setup(): Promise<() => Promise<void>> {
  // Vitest sets NODE_ENV=test; inherited, it would bundle React's development build.
  const env = { ...process.env, NODE_ENV: 'production' };
  await run(
    process.execPath,
    [viteBin, 'build', '--outDir', 'dist', '--emptyOutDir', '--bypass-lock'],
    { cwd: webRoot, env },
  );

  const preview = spawn(
    process.execPath,
    [viteBin, 'preview', '--port', String(PREVIEW_PORT), '--strictPort', '--host', '127.0.0.1'],
    { cwd: webRoot, env, detached: true, stdio: 'ignore' },
  );
  try {
    await waitForPort(PREVIEW_PORT, preview, 30_000);
  } catch (error) {
    killGroup(preview, 'SIGKILL');
    throw error;
  }

  return async () => {
    const exited = new Promise<void>((done) => {
      if (preview.exitCode !== null) done();
      else preview.once('exit', () => done());
    });
    killGroup(preview, 'SIGTERM');
    const timer = setTimeout(() => killGroup(preview, 'SIGKILL'), 5_000);
    await exited;
    clearTimeout(timer);
    killGroup(preview, 'SIGKILL');
  };
}
