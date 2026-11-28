import { invoke } from '@tauri-apps/api/core';
import type { SandglassSnapshot } from '../domain/types';
import { createSeedSnapshot } from './seed';
import { normalizeSnapshot, type RawSnapshot } from './normalize';
import { SANDGLASS_SCHEMA_V1 } from './schema';

export { normalizeSnapshot };

const BROWSER_STORAGE_KEY = 'sandglass.snapshot.v3';

export function isTauriRuntime(): boolean {
  return typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;
}

export function isStressPreview(): boolean {
  return import.meta.env.DEV && typeof window !== 'undefined' && !isTauriRuntime()
    && new URLSearchParams(window.location.search).has('stress');
}

/** 本地数据存在但无法解析：原文已另存备份，绝不能用演示数据覆盖 */
export class SnapshotCorruptError extends Error {
  constructor(public readonly backupKey: string, cause: unknown) {
    super(
      `本地数据无法解析，已原样备份为「${backupKey}」，未做任何覆盖。` +
        `（${cause instanceof Error ? cause.message : String(cause)}）`,
    );
    this.name = 'SnapshotCorruptError';
  }
}

const UPSERT_SQL = `INSERT INTO sandglass_kv (key, value, updated_at)
  VALUES (?, ?, ?)
  ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`;

class SandglassRepository {
  private sqliteInitialized = false;
  /** 开发用大数据集（?stress）：只在内存里，不保存 */
  private ephemeral = false;

  private async ensureSqlite(): Promise<void> {
    if (this.sqliteInitialized || !isTauriRuntime()) return;
    await invoke('execute_transaction', {
      statements: SANDGLASS_SCHEMA_V1.map((sql) => ({ sql, params: [] })),
    });
    this.sqliteInitialized = true;
  }

  private parseOrBackup(raw: string, backup: (key: string) => Promise<void>): Promise<SandglassSnapshot> {
    try {
      return Promise.resolve(normalizeSnapshot(JSON.parse(raw) as RawSnapshot));
    } catch (err) {
      const backupKey = `snapshot.corrupt.${Date.now()}`;
      return backup(backupKey).then(
        () => {
          throw new SnapshotCorruptError(backupKey, err);
        },
        () => {
          throw new SnapshotCorruptError(`${backupKey}（备份失败，原始数据仍在 snapshot 键中）`, err);
        },
      );
    }
  }

  /**
   * 读取快照。只有在「确认不存在任何快照」时才写入演示数据；
   * 读取或解析失败一律抛错交给界面处理，不回退、不覆盖。
   */
  async load(): Promise<SandglassSnapshot> {
    if (isTauriRuntime()) {
      await this.ensureSqlite();
      const url = await invoke<string>('get_database_url');
      const { default: Database } = await import('@tauri-apps/plugin-sql');
      const db = await Database.load(url);
      const rows = await db.select<Array<{ value: string }>>(
        'SELECT value FROM sandglass_kv WHERE key = ?',
        ['snapshot'],
      );
      if (rows.length > 0 && rows[0].value) {
        return this.parseOrBackup(rows[0].value, (key) =>
          invoke('execute_transaction', {
            statements: [{ sql: UPSERT_SQL, params: [key, rows[0].value, Date.now()] }],
          }),
        );
      }
      const seed = createSeedSnapshot();
      await this.save(seed);
      return seed;
    }

    if (isStressPreview()) {
      this.ephemeral = true;
      const { createStressSnapshot } = await import('./stressSeed');
      return createStressSnapshot();
    }

    let raw: string | null = null;
    try {
      raw = window.localStorage.getItem(BROWSER_STORAGE_KEY);
    } catch {
      raw = null;
    }
    if (raw) {
      const value = raw;
      return this.parseOrBackup(value, async (key) => {
        window.localStorage.setItem(`${BROWSER_STORAGE_KEY}.${key}`, value);
      });
    }
    const seed = createSeedSnapshot();
    await this.save(seed);
    return seed;
  }

  /** 保存失败会抛出，由调用方提示用户 */
  async save(snapshot: SandglassSnapshot): Promise<void> {
    if (this.ephemeral) return;
    const serialized = JSON.stringify(snapshot);
    if (isTauriRuntime()) {
      await this.ensureSqlite();
      await invoke('execute_transaction', {
        statements: [{ sql: UPSERT_SQL, params: ['snapshot', serialized, Date.now()] }],
      });
      return;
    }
    window.localStorage.setItem(BROWSER_STORAGE_KEY, serialized);
  }
}

export const sandglassRepository = new SandglassRepository();
