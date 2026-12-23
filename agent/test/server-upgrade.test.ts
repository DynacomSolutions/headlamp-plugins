import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { connect, type Socket } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { loadConfig } from '../src/config.js';
import { startServer } from '../src/server.js';
import { MemoryDiagnosisStore } from '../src/store.js';

let dir: string;
let server: Awaited<ReturnType<typeof startServer>>;
const sockets: Socket[] = [];

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), 'agent-upgrade-'));
  const config = { ...loadConfig({} as NodeJS.ProcessEnv), port: 0, host: '127.0.0.1', kubeApi: 'http://127.0.0.1:1', kubeTokenFile: '/nonexistent', dataDir: dir };
  server = await startServer(config, 'test', { store: new MemoryDiagnosisStore(), watchVolumes: false });
});
afterEach(async () => {
  for (const s of sockets.splice(0)) s.destroy();
  await server.close();
  rmSync(dir, { recursive: true, force: true });
});

/** Sends raw bytes, which `fetch` and a WebSocket client would not send. Resolves with the answer when the server ends its side. */
function raw(text: string): Promise<string> {
  return new Promise((resolve, reject) => {
    // `allowHalfOpen`: this client never closes its side, as a client that wants to hold sockets.
    const socket = connect({ port: server.port, host: '127.0.0.1', allowHalfOpen: true }, () => socket.write(text));
    sockets.push(socket);
    let out = '';
    socket.on('data', chunk => (out += String(chunk)));
    socket.on('end', () => resolve(out));
    socket.on('error', reject);
  });
}
const upgrade = (target: string) => raw(`GET ${target} HTTP/1.1\r\nHost: agent.example.com\r\nConnection: Upgrade\r\nUpgrade: websocket\r\n\r\n`);
const healthy = async () => (await fetch(`http://127.0.0.1:${server.port}/healthz`)).status === 200;

describe('requests with a target that is not a URL', () => {
  // `new URL('//', base)` throws. In the upgrade handler that error stopped the process, before any authentication.
  it.each(['//', '///', '//[', 'http://', 'http://a:b:c/'])('answers an upgrade of %s with 400 and keeps running', async target => {
    expect(await upgrade(target)).toMatch(/^HTTP\/1\.1 400 Bad Request\r\n/);
    expect(await healthy()).toBe(true);
  });

  it('answers a normal request with 400', async () => {
    expect(await raw('GET // HTTP/1.1\r\nHost: agent.example.com\r\nConnection: close\r\n\r\n')).toMatch(/^HTTP\/1\.1 400 Bad Request\r\n/);
    expect(await healthy()).toBe(true);
  });

  it('still answers an unknown path with 404 and passes /acp on', async () => {
    expect(await upgrade('/nowhere')).toMatch(/^HTTP\/1\.1 404 Not Found\r\n/);
    expect(await upgrade('/acp/')).toMatch(/^HTTP\/1\.1 401 Unauthorized\r\n/);
  });

  it('closes a refused socket, so it does not hold up a stop', async () => {
    await upgrade('//');
    await upgrade('/nowhere');
    const start = performance.now();
    await server.close();
    expect(performance.now() - start).toBeLessThan(4000);
  });
});
