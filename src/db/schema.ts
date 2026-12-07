import * as SQLite from 'expo-sqlite';

export type AppDatabase = SQLite.SQLiteDatabase;

// The data hooks open the database concurrently on mount. On a fresh install, parallel opens race
// in expo-sqlite's directory creation (check-then-mkdirs) and one fails with ERR_OPEN_DATABASE,
// so all callers share one open.
let database: Promise<AppDatabase> | null = null;

export function openDatabase(): Promise<AppDatabase> {
  database ??= SQLite.openDatabaseAsync('babytrack.db').catch((e) => {
    database = null;
    throw e;
  });
  return database;
}

// Both data hooks call runMigrations on mount; share one run so the one-time steps never interleave.
let migrations: Promise<void> | null = null;

export function runMigrations(db: AppDatabase): Promise<void> {
  migrations ??= migrate(db).catch((e) => {
    migrations = null;
    throw e;
  });
  return migrations;
}

async function migrate(db: AppDatabase): Promise<void> {
  await db.execAsync(`
    CREATE TABLE IF NOT EXISTS contractions (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      started_at TEXT NOT NULL,
      ended_at TEXT,
      duration_seconds INTEGER,
      strength INTEGER,
      note TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      synced INTEGER NOT NULL DEFAULT 0
    );

    CREATE TABLE IF NOT EXISTS feedings (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      milk_type TEXT,
      started_at TEXT NOT NULL,
      ended_at TEXT,
      duration_minutes INTEGER,
      amount_ml INTEGER,
      note TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      synced INTEGER NOT NULL DEFAULT 0
    );

    CREATE TABLE IF NOT EXISTS sleeps (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      sleep_type TEXT,
      started_at TEXT NOT NULL,
      ended_at TEXT,
      duration_minutes INTEGER,
      note TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      synced INTEGER NOT NULL DEFAULT 0
    );

    CREATE TABLE IF NOT EXISTS sync_queue (
      id TEXT PRIMARY KEY,
      operation TEXT NOT NULL,
      payload TEXT NOT NULL,
      created_at TEXT NOT NULL,
      attempts INTEGER NOT NULL DEFAULT 0
    );
  `);

  const version = (await db.getFirstAsync<{ user_version: number }>('PRAGMA user_version'))
    ?.user_version ?? 0;
  if (version < 1) {
    // v1: feedings used to be stored under a local id while the server assigned its own.
    // Drop synced rows so the next sync re-downloads them under their server ids.
    await db.withTransactionAsync(async () => {
      await db.execAsync('DELETE FROM feedings WHERE synced = 1; PRAGMA user_version = 1;');
    });
  }
  if (version < 2) {
    // v2: contractions had the same local-vs-server id split. Not deleted (some may exist only
    // on this phone): synced = 2 marks them for matching against the server on the next sync.
    // The legacy CREATE/FINALIZE/DELETE contraction queue rows were never processed; drop them.
    await db.withTransactionAsync(async () => {
      await db.execAsync(`
        UPDATE contractions SET synced = 2 WHERE synced = 1;
        DELETE FROM sync_queue WHERE json_extract(payload, '$.feedingId') IS NULL;
        PRAGMA user_version = 2;
      `);
    });
  }
}
