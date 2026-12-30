import { DatabaseSync } from 'node:sqlite';
import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const currentDir = path.dirname(fileURLToPath(import.meta.url));
const migrationsDir = path.resolve(currentDir, '../../migrations');
const migrationPaths = readdirSync(migrationsDir)
  .filter(name => name.endsWith('.sql'))
  .sort()
  .map(name => path.join(migrationsDir, name));

function normalize(value) {
  if (value === undefined) return null;
  if (typeof value === 'boolean') return value ? 1 : 0;
  return value;
}

function wrapDatabase(sqlite) {
  return {
    prepare(sql) {
      let params = [];
      const statement = {
        bind(...args) {
          params = args.map(normalize);
          return statement;
        },
        async first() {
          const row = sqlite.prepare(sql).get(...params);
          return row === undefined ? null : row;
        },
        async all() {
          const results = sqlite.prepare(sql).all(...params);
          return { success: true, results, meta: { changes: 0 } };
        },
        async run() {
          const info = sqlite.prepare(sql).run(...params);
          return {
            success: true,
            results: [],
            meta: { changes: Number(info.changes), last_row_id: Number(info.lastInsertRowid) }
          };
        }
      };
      return statement;
    },
    async batch(statements) {
      const results = [];
      for (const statement of statements) {
        results.push(await statement.run());
      }
      return results;
    }
  };
}

export function createTestDb() {
  const sqlite = new DatabaseSync(':memory:');
  for (const migrationPath of migrationPaths) {
    sqlite.exec(readFileSync(migrationPath, 'utf8'));
  }
  return { db: wrapDatabase(sqlite), sqlite };
}
