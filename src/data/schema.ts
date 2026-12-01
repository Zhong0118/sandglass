export const SANDGLASS_SCHEMA_V1 = [
  `CREATE TABLE IF NOT EXISTS sandglass_kv (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL,
    updated_at INTEGER NOT NULL
  )`,
  // 菜单栏的操作队列（F9）：只有主窗口写快照，菜单栏的操作先排在这里，主窗口套用后删除
  `CREATE TABLE IF NOT EXISTS sandglass_outbox (
    seq INTEGER PRIMARY KEY AUTOINCREMENT,
    id TEXT NOT NULL UNIQUE,
    op TEXT NOT NULL,
    created_at INTEGER NOT NULL
  )`,
] as const;
