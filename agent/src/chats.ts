import { randomUUID } from 'node:crypto';
import { mkdirSync, readdirSync, readFileSync } from 'node:fs';
import { rename, unlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { Message } from './agent/model.js';

export interface ChatStep {
  id: string;
  tool: string;
  reason: string;
  ok?: boolean;
  summary?: string;
  status: 'running' | 'done';
  /** When the call started and ended (ISO), so a client can show its duration while it runs and after. */
  startedAt?: string;
  endedAt?: string;
  durationMs?: number;
  /** The arguments of the call, masked and cut short. */
  args?: Record<string, unknown>;
  /** The result of the call as text, masked and cut short. */
  output?: string;
}

/** What one assistant turn used: tokens, the context size after its last model call, and the cost when the route has a price. */
export interface ChatUsage {
  /** Tokens sent to the model, summed over the calls of the turn. */
  inputTokens: number;
  outputTokens: number;
  /** Tokens of the last model call: the size of the context now. */
  contextTokens: number;
  /** The context window of the model in tokens, when known. */
  contextWindow?: number;
  /** Model calls of the turn. */
  calls: number;
  /** Cost in US dollars, only when the route states a price. */
  costUsd?: number;
  provider?: string;
  /** The identity (route) that answered: `Pool` or the name of a pinned account. */
  identity?: string;
  /** Wall-clock time of the turn so far, or in total once it ended. */
  durationMs?: number;
}

export interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  createdAt: string;
  status: 'done' | 'running' | 'failed' | 'cancelled';
  error?: string;
  model?: string;
  steps: ChatStep[];
  /** What the model said between tool calls, while it worked. The answer is in `text`. */
  thinking?: string;
  /** Tokens, context size and cost of the turn. */
  usage?: ChatUsage;
  /** What the model saw and said in this turn, tool calls and results included. Never sent to clients. */
  trace?: Message[];
}

export interface Chat {
  id: string;
  title: string;
  /** The model of the last answer, or the one the operator picked. */
  model: string;
  /**
   * True when the operator picked the model: it is used as it is, with no fallback.
   * False means the default order applies and `model` is only the last one that answered.
   * Absent on chats saved before the default order existed: see `ChatService`.
   */
  modelPinned?: boolean;
  /** The first linked incident. Kept for clients that know one incident only. */
  diagnosisId?: string;
  /** Every linked incident, in the order the user chose. A chat about one incident has one entry. */
  diagnosisIds?: string[];
  /** The alert name of the group the operator chose, when the chat is about a group of incidents. */
  groupName?: string;
  /** The rest of a large group: incidents that the system prompt lists in one short line each. */
  summaryIds?: string[];
  /** How many older incidents of a very large group the client left out of both lists. */
  groupOmitted?: number;
  createdAt: string;
  updatedAt: string;
  messages: ChatMessage[];
}

/** The incidents a chat is linked to. Reads old files that hold `diagnosisId` only. */
export function chatDiagnosisIds(chat: Pick<Chat, 'diagnosisId' | 'diagnosisIds'>): string[] {
  if (chat.diagnosisIds?.length) return chat.diagnosisIds;
  return chat.diagnosisId ? [chat.diagnosisId] : [];
}

export const DEFAULT_TITLE = 'New chat';

/** The steps of a running turn go to the disk together, once in this time at most. */
export const WRITE_DELAY_MS = 1000;
const CHAT_ID = /^[A-Za-z0-9_-]+$/;

type Log = (level: 'warn' | 'error', message: string, extra?: Record<string, unknown>) => void;

/** The code of a file error, for a log line. The full message of a parse error quotes the chat, so it is never logged. */
const cause = (error: unknown): string => (error as NodeJS.ErrnoException)?.code ?? (error instanceof Error ? error.name : 'error');

/**
 * Chats, kept until a user deletes one: no count limit drops them. With a data directory each chat is one JSON file,
 * `<dir>/chats/<id>.json`, written by atomic rename. Without one they live in
 * memory only. A turn that a restart interrupted is marked failed on load.
 *
 * Memory is the truth and the file follows it. `save` marks a chat as changed, and the file is written up to
 * `WRITE_DELAY_MS` later. `flush` writes at once. The end of a turn and the shutdown of the agent use it.
 */
export class ChatStore {
  private readonly chats = new Map<string, Chat>();
  private readonly dir: string;
  /** Chats with a change that no write has picked up yet. */
  private readonly changed = new Set<string>();
  private readonly timers = new Map<string, NodeJS.Timeout>();
  /** The write in flight of each chat. One at a time, so an older text never lands on a newer one. */
  private readonly writes = new Map<string, Promise<void>>();

  constructor(
    dataDir: string,
    private readonly log: Log = () => undefined,
  ) {
    this.dir = dataDir ? join(dataDir, 'chats') : '';
    if (!this.dir) return;
    mkdirSync(this.dir, { recursive: true });
    for (const name of readdirSync(this.dir)) {
      if (!name.endsWith('.json')) continue;
      let chat: Chat;
      try {
        chat = JSON.parse(readFileSync(join(this.dir, name), 'utf8')) as Chat;
      } catch (error) {
        // The file stays where it is, so a person can repair it.
        this.log('warn', 'chat file skipped', { file: name, reason: error instanceof SyntaxError ? 'it is not valid JSON' : cause(error) });
        continue;
      }
      if (typeof chat?.id !== 'string' || !CHAT_ID.test(chat.id) || !Array.isArray(chat.messages)) {
        this.log('warn', 'chat file skipped', { file: name, reason: 'it has no valid id or no messages' });
        continue;
      }
      this.chats.set(chat.id, chat);
      if (this.recover(chat)) {
        this.save(chat, false);
        void this.flushOrLog(chat.id);
      }
    }
  }

  /** Marks the running turn of a loaded chat as failed. True when something changed. */
  private recover(chat: Chat): boolean {
    let changed = false;
    for (const m of chat.messages) {
      if (m.status !== 'running') continue;
      m.status = 'failed';
      m.error = 'interrupted by restart';
      for (const s of m.steps) {
        if (s.status === 'running') {
          s.status = 'done';
          s.ok = false;
          s.summary = 'interrupted by restart';
        }
      }
      changed = true;
    }
    return changed;
  }

  private file(id: string): string {
    if (!CHAT_ID.test(id)) throw new Error(`Invalid chat id: ${id}`);
    return join(this.dir, `${id}.json`);
  }

  private async writeFile(chat: Chat): Promise<void> {
    const target = this.file(chat.id);
    const tmp = `${target}.tmp-${randomUUID()}`;
    try {
      await writeFile(tmp, JSON.stringify(chat));
      await rename(tmp, target);
    } catch (error) {
      // A full disk leaves a part of the file.
      await unlink(tmp).catch(() => undefined);
      throw error;
    }
  }

  create(fields: { model: string; modelPinned?: boolean; diagnosisId?: string; diagnosisIds?: string[]; groupName?: string; summaryIds?: string[]; groupOmitted?: number }): Chat {
    const now = new Date().toISOString();
    const ids = [...new Set([...(fields.diagnosisIds ?? []), ...(fields.diagnosisId ? [fields.diagnosisId] : [])])];
    const chat: Chat = {
      id: randomUUID(),
      title: DEFAULT_TITLE,
      model: fields.model,
      ...(fields.modelPinned !== undefined ? { modelPinned: fields.modelPinned } : {}),
      ...(ids.length ? { diagnosisId: ids[0], diagnosisIds: ids } : {}),
      ...(fields.groupName ? { groupName: fields.groupName } : {}),
      ...(fields.summaryIds?.length ? { summaryIds: [...new Set(fields.summaryIds)].filter(id => !ids.includes(id)) } : {}),
      ...(fields.groupOmitted ? { groupOmitted: fields.groupOmitted } : {}),
      createdAt: now,
      updatedAt: now,
      messages: [],
    };
    this.chats.set(chat.id, chat);
    this.save(chat);
    return chat;
  }

  get(id: string): Chat | undefined {
    return this.chats.get(id);
  }

  /** All chats, newest activity first. */
  list(): Chat[] {
    return [...this.chats.values()].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  }

  /** Marks the chat as changed. Its file follows in `WRITE_DELAY_MS` at most. `touch` sets updatedAt to now. */
  save(chat: Chat, touch = true): void {
    const { id } = chat;
    if (!this.chats.has(id)) return;
    if (touch) chat.updatedAt = new Date().toISOString();
    if (!this.dir) return;
    this.changed.add(id);
    if (this.timers.has(id)) return;
    // The shutdown flushes, so the timer does not need to keep the process alive.
    this.timers.set(id, setTimeout(() => void this.flushOrLog(id), WRITE_DELAY_MS).unref());
  }

  /** Writes the changes of a chat now. Resolves when they are in its file. A failed write rejects, and the next flush tries again. */
  async flush(id: string): Promise<void> {
    clearTimeout(this.timers.get(id));
    this.timers.delete(id);
    // Two callers can wait for the same write. The first one then starts the next write, and the other one waits for that one too.
    for (let write = this.writes.get(id); write; write = this.writes.get(id)) await write.catch(() => undefined);
    const chat = this.chats.get(id);
    if (!this.changed.delete(id) || !chat) return;
    const write = this.writeFile(chat)
      .catch(error => {
        this.changed.add(id);
        throw error;
      })
      .finally(() => this.writes.delete(id));
    this.writes.set(id, write);
    await write;
  }

  /** `flush` for a caller that has nobody to tell about a failure. The chat stays complete in memory. */
  async flushOrLog(id: string): Promise<void> {
    await this.flush(id).catch(error => this.log('error', 'chat not written to disk', { id, reason: cause(error) }));
  }

  /** Writes every change that is not in a file yet. For the shutdown, so it never rejects. */
  async flushAll(): Promise<void> {
    await Promise.all([...new Set([...this.changed, ...this.writes.keys()])].map(id => this.flushOrLog(id)));
  }

  /** Forgets the chat at once, then removes its file. */
  async delete(id: string): Promise<boolean> {
    if (!this.chats.delete(id)) return false;
    clearTimeout(this.timers.get(id));
    this.timers.delete(id);
    this.changed.delete(id);
    if (!this.dir) return true;
    // A write in flight would bring the file back. No new one can start: the chat is gone from the map.
    await this.writes.get(id)?.catch(() => undefined);
    await unlink(this.file(id)).catch(error => {
      if (cause(error) !== 'ENOENT') this.log('error', 'chat file not removed', { id, reason: cause(error) });
    });
    return true;
  }

  running(chat: Chat): boolean {
    return chat.messages.some(m => m.status === 'running');
  }
}
