import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/** The real disk, with a count, a gate and a fault for each write of a chat file. */
const disk = vi.hoisted(() => ({ writes: 0, open: 0, most: 0, hold: undefined as Promise<void> | undefined, fault: undefined as Error | undefined }));
vi.mock('node:fs/promises', async importOriginal => {
  const real = await importOriginal<typeof import('node:fs/promises')>();
  return {
    ...real,
    writeFile: async (...args: Parameters<typeof real.writeFile>) => {
      disk.writes++;
      disk.most = Math.max(disk.most, ++disk.open);
      try {
        await disk.hold;
        await real.writeFile(...args);
        if (disk.fault) throw disk.fault;
      } finally {
        disk.open--;
      }
    },
  };
});
const { ChatStore, WRITE_DELAY_MS } = await import('../src/chats.js');

let dir: string;
let logged: unknown[][];
const stores: Array<InstanceType<typeof ChatStore>> = [];

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'agent-chats-'));
  logged = [];
  Object.assign(disk, { writes: 0, open: 0, most: 0, hold: undefined, fault: undefined });
});
afterEach(async () => {
  vi.useRealTimers();
  Object.assign(disk, { hold: undefined, fault: undefined });
  for (const s of stores.splice(0)) await s.flushAll();
  rmSync(dir, { recursive: true, force: true });
});

const open = (dataDir = dir) => {
  const store = new ChatStore(dataDir, (...line) => logged.push(line));
  stores.push(store);
  return store;
};
const files = () => readdirSync(join(dir, 'chats')).sort();
const onDisk = (id: string) => JSON.parse(readFileSync(join(dir, 'chats', `${id}.json`), 'utf8'));
const gate = () => {
  let release!: () => void;
  disk.hold = new Promise(r => (release = r));
  return release;
};
const saved = (id: string, extra: object = {}) => ({ id, title: 't', model: 'm', createdAt: '2026-11-18T05:00:00.000Z', updatedAt: '2026-11-18T05:00:00.000Z', messages: [], ...extra });

describe('chat store on the disk', () => {
  it('writes many saves together, and never while the caller waits', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const store = open();
    const chat = store.create({ model: 'm' });
    await store.flush(chat.id);
    disk.writes = 0;
    for (let i = 0; i < 500; i++) {
      chat.title = `title ${i}`;
      store.save(chat);
    }
    await vi.advanceTimersByTimeAsync(WRITE_DELAY_MS - 1);
    expect(disk.writes).toBe(0);
    expect(onDisk(chat.id).title).toBe('New chat');
    await vi.advanceTimersByTimeAsync(1);
    expect(disk.writes).toBe(1);
    await store.flushAll();
    expect(onDisk(chat.id).title).toBe('title 499');
    // Nothing changed since, so nothing is written.
    await vi.advanceTimersByTimeAsync(WRITE_DELAY_MS * 5);
    await store.flush(chat.id);
    expect(disk.writes).toBe(1);
  });

  it('never writes one chat twice at the same time, and the newest text wins', async () => {
    const store = open();
    const chat = store.create({ model: 'm' });
    const release = gate();
    const first = store.flush(chat.id);
    chat.title = 'second';
    store.save(chat);
    const waiting = [store.flush(chat.id), store.flush(chat.id), store.flushAll()];
    chat.title = 'third';
    store.save(chat);
    release();
    await Promise.all([first, ...waiting]);
    expect(onDisk(chat.id).title).toBe('third');
    expect([disk.writes, disk.most]).toEqual([2, 1]);
  });

  it('keeps a chat that could not be written, says so, and writes it at the next flush', async () => {
    const store = open();
    const chat = store.create({ model: 'm' });
    disk.fault = Object.assign(new Error('no space left'), { code: 'ENOSPC' });
    await expect(store.flush(chat.id)).rejects.toMatchObject({ code: 'ENOSPC' });
    expect(logged).toEqual([]); // the caller knows
    await store.flushOrLog(chat.id);
    expect(logged).toEqual([['error', 'chat not written to disk', { id: chat.id, reason: 'ENOSPC' }]]);
    expect(files()).toEqual([]); // no part of a file stays
    expect(store.get(chat.id)).toBe(chat);
    disk.fault = undefined;
    await store.flushAll();
    expect(files()).toEqual([`${chat.id}.json`]);
  });

  it('does not bring a deleted chat back', async () => {
    const store = open();
    const chat = store.create({ model: 'm' });
    const release = gate();
    const write = store.flush(chat.id);
    const gone = store.delete(chat.id);
    expect(store.get(chat.id)).toBeUndefined();
    release();
    await Promise.all([write, gone]);
    expect(files()).toEqual([]);
    // The turn that ran in the chat ends later.
    store.save(chat);
    await store.flush(chat.id);
    expect(files()).toEqual([]);
    expect(await store.delete(chat.id)).toBe(false);
    // A chat without a file yet is not an error.
    expect(await store.delete(store.create({ model: 'm' }).id)).toBe(true);
    expect(logged).toEqual([]);
  });

  it('names each file that it skips, never its text, and leaves the file there', () => {
    mkdirSync(join(dir, 'chats', 'folder.json'), { recursive: true });
    const put = (name: string, text: string) => writeFileSync(join(dir, 'chats', name), text);
    put('good.json', JSON.stringify(saved('good')));
    put('cut.json', '{"id":"cut","messages":[{"text":"private words');
    put('foreign.json', '{"hello":"private words"}');
    put('null.json', 'null');
    put('path.json', JSON.stringify(saved('../path')));
    put('note.txt', 'not a chat');
    const before = files();
    expect(open().list().map(c => c.id)).toEqual(['good']);
    const skipped = (file: string, reason: string) => ['warn', 'chat file skipped', { file, reason }];
    expect(logged).toHaveLength(5);
    expect(logged).toEqual(
      expect.arrayContaining([
        skipped('cut.json', 'it is not valid JSON'),
        skipped('folder.json', 'EISDIR'),
        skipped('foreign.json', 'it has no valid id or no messages'),
        skipped('null.json', 'it has no valid id or no messages'),
        skipped('path.json', 'it has no valid id or no messages'),
      ]),
    );
    expect(JSON.stringify(logged)).not.toContain('private words');
    expect(files()).toEqual(before);
  });

  it('writes nothing without a data directory', async () => {
    const store = open('');
    const chat = store.create({ model: 'm' });
    store.save(chat);
    await store.flushAll();
    expect(await store.delete(chat.id)).toBe(true);
    expect(disk.writes).toBe(0);
  });
});
