/**
 * Test-only D1 shim over Node's built-in `node:sqlite` (`DatabaseSync`) implementing the subset
 * of `D1Database` the Worker uses. `batch()` runs inside `BEGIN IMMEDIATE … COMMIT` (rolled back
 * on error), matching D1's transactional batch semantics. Applies the real migration file.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync, type SQLInputValue } from 'node:sqlite';
import { fileURLToPath } from 'node:url';

const MIGRATIONS_DIR = fileURLToPath(new URL('../migrations', import.meta.url).href);
const MIGRATION_PATHS = readdirSync(MIGRATIONS_DIR)
  .filter(name => name.endsWith('.sql'))
  .sort()
  .map(name => join(MIGRATIONS_DIR, name));

type BindValue = string | number | null;

interface ExecResult {
  readonly rows: Record<string, unknown>[];
  readonly changes: number;
  readonly lastRowId: number;
}

export class TestD1 {
  readonly sqlite: DatabaseSync;
  /** Throws a synthetic error for statements matching this predicate (fault injection). */
  failWhen: ((sql: string) => boolean) | null = null;
  /** Runs synchronously before each statement (e.g. to simulate a concurrent writer). */
  beforeExecute: ((sql: string) => void) | null = null;
  readonly executed: string[] = [];

  constructor() {
    this.sqlite = new DatabaseSync(':memory:');
    this.sqlite.exec('PRAGMA foreign_keys = ON;');
    for (const migrationPath of MIGRATION_PATHS) {
      this.sqlite.exec(readFileSync(migrationPath, 'utf8'));
    }
  }

  prepare(sql: string): TestStatement {
    return new TestStatement(this, sql, []);
  }

  async batch(statements: ReadonlyArray<TestStatement>): Promise<D1Result[]> {
    this.beforeExecute?.('BEGIN IMMEDIATE');
    this.sqlite.exec('BEGIN IMMEDIATE');
    try {
      const results = statements.map(statement => toD1Result(statement.executeSync()));
      this.sqlite.exec('COMMIT');
      return results;
    } catch (error) {
      this.sqlite.exec('ROLLBACK');
      throw error;
    }
  }

  async exec(sql: string): Promise<{ count: number; duration: number }> {
    this.sqlite.exec(sql);
    return { count: 1, duration: 0 };
  }

  /** Synchronous helpers for assertions. */
  query<T = Record<string, unknown>>(sql: string, ...params: BindValue[]): T[] {
    return this.sqlite.prepare(sql).all(...params) as T[];
  }

  one<T = Record<string, unknown>>(sql: string, ...params: BindValue[]): T | undefined {
    return this.sqlite.prepare(sql).get(...params) as T | undefined;
  }

  run(sql: string, ...params: BindValue[]): void {
    this.sqlite.prepare(sql).run(...params);
  }

  asD1(): D1Database {
    return this as unknown as D1Database;
  }
}

const toD1Result = (result: ExecResult): D1Result => ({
  results: result.rows,
  success: true,
  meta: {
    duration: 0,
    size_after: 0,
    rows_read: result.rows.length,
    rows_written: result.changes,
    last_row_id: result.lastRowId,
    changed_db: result.changes > 0,
    changes: result.changes,
  },
});

export class TestStatement {
  private readonly db: TestD1;
  readonly sql: string;
  private readonly params: ReadonlyArray<BindValue>;

  constructor(db: TestD1, sql: string, params: ReadonlyArray<BindValue>) {
    this.db = db;
    this.sql = sql;
    this.params = params;
  }

  bind(...values: ReadonlyArray<unknown>): TestStatement {
    const params = values.map((value): BindValue => {
      if (value === undefined || value === null) {
        return null;
      }
      if (typeof value === 'boolean') {
        return value ? 1 : 0;
      }
      if (typeof value === 'string' || typeof value === 'number') {
        return value;
      }
      throw new TypeError(`Unsupported D1 bind value: ${typeof value}`);
    });
    return new TestStatement(this.db, this.sql, params);
  }

  executeSync(): ExecResult {
    this.db.executed.push(this.sql);
    this.db.beforeExecute?.(this.sql);
    if (this.db.failWhen?.(this.sql) === true) {
      throw new Error('D1_ERROR: injected failure');
    }
    const statement = this.db.sqlite.prepare(this.sql);
    const params = this.params as SQLInputValue[];
    if (statement.columns().length > 0) {
      const rows = statement.all(...params) as Record<string, unknown>[];
      return { rows: rows.map(row => ({ ...row })), changes: 0, lastRowId: 0 };
    }
    const result = statement.run(...params);
    return {
      rows: [],
      changes: Number(result.changes),
      lastRowId: Number(result.lastInsertRowid),
    };
  }

  async first<T = Record<string, unknown>>(column?: string): Promise<T | null> {
    const row = this.executeSync().rows[0];
    if (row === undefined) {
      return null;
    }
    if (column !== undefined) {
      return (row[column] ?? null) as T | null;
    }
    return row as T;
  }

  async all<T = Record<string, unknown>>(): Promise<D1Result<T>> {
    return toD1Result(this.executeSync()) as D1Result<T>;
  }

  async run(): Promise<D1Result> {
    return toD1Result(this.executeSync());
  }

  async raw<T = unknown[]>(): Promise<T[]> {
    return this.executeSync().rows.map(row => Object.values(row)) as T[];
  }
}
