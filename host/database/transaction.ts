import type { DatabaseSync } from 'node:sqlite';

export function transaction<T>(db: DatabaseSync, write: () => T): T {
  db.exec('BEGIN IMMEDIATE');
  try {
    const result = write();
    db.exec('COMMIT');
    return result;
  } catch (error) {
    try {
      db.exec('ROLLBACK');
    } catch (rollbackError) {
      throw new AggregateError([error, rollbackError], 'SQLite transaction and rollback failed', {
        cause: rollbackError,
      });
    }
    throw error;
  }
}
