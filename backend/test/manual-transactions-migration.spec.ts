import Database from 'better-sqlite3';
import { drizzle } from 'drizzle-orm/better-sqlite3';
import { migrate } from 'drizzle-orm/better-sqlite3/migrator';
import { cpSync, mkdtempSync, rmSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';

/** A database migrated up to and including migration `upTo`, that can then be migrated further. */
function migratedUpTo(upTo: number) {
  const dir = mkdtempSync(join(tmpdir(), 'mig-'));
  cpSync(join(__dirname, '../src/db/migrations'), dir, { recursive: true });
  const journalFile = join(dir, 'meta/_journal.json');
  const full = JSON.parse(readFileSync(journalFile, 'utf8'));
  const migrateTo = (idx: number) => {
    const journal = structuredClone(full);
    journal.entries = journal.entries.filter((e: { idx: number }) => e.idx <= idx);
    writeFileSync(journalFile, JSON.stringify(journal));
    migrate(db, { migrationsFolder: dir });
  };
  const sqlite = new Database(':memory:');
  const db = drizzle(sqlite);
  migrateTo(upTo);
  return {
    sqlite,
    migrateTo,
    done: () => rmSync(dir, { recursive: true }),
  };
}

const ACCOUNT = `INSERT INTO connections (id, bank_name, session_id, valid_until) VALUES (1,'S','s',0);
   INSERT INTO accounts (id, connection_id, identification_hash, uid, name, type, currency) VALUES (1,1,'h','u','L','payment','SEK');`;

describe('the manual transactions migration', () => {
  it('keeps offset refunds when the table is rebuilt', () => {
    const { sqlite, migrateTo, done } = migratedUpTo(18);
    sqlite.exec(`${ACCOUNT}
   INSERT INTO transactions (id, account_id, status, amount, currency, date, description, dedup_key, raw, fetched_at) VALUES (1,1,'booked',-10,'SEK','2026-11-01','a','k1','{}',0);
   INSERT INTO transactions (id, account_id, status, amount, currency, date, description, dedup_key, raw, fetched_at, offsets_transaction_id) VALUES (2,1,'booked',10,'SEK','2026-11-02','b','k2','{}',0,1);`);
    migrateTo(28);
    expect(
      sqlite.prepare('select id, offsets_transaction_id from transactions order by id').all(),
    ).toEqual([
      { id: 1, offsets_transaction_id: null },
      { id: 2, offsets_transaction_id: 1 },
    ]);
    expect(sqlite.pragma('foreign_key_check')).toEqual([]);
    done();
  });
});

describe('the offset amounts migration', () => {
  it('makes each existing offset one offset amount of the refund’s full amount, keeping the rest', () => {
    const { sqlite, migrateTo, done } = migratedUpTo(28);
    sqlite.exec(`${ACCOUNT}
   INSERT INTO transactions (id, account_id, status, amount, currency, date, description, dedup_key, raw, fetched_at, subcategory_id, category_confirmed) VALUES (1,1,'booked',-100,'SEK','2026-11-01','Köp','k1','{}',0,1,1);
   INSERT INTO transactions (id, account_id, status, amount, currency, date, description, dedup_key, raw, fetched_at, subcategory_id, category_confirmed, offsets_transaction_id) VALUES (2,1,'booked',60,'SEK','2026-11-02','Retur','k2','{}',0,1,1,1);
   INSERT INTO transactions (id, account_id, status, amount, currency, date, description, dedup_key, raw, fetched_at, subcategory_id, category_confirmed, offsets_transaction_id) VALUES (3,1,'booked',70.5,'SEK','2026-11-03','Retur 2','k3','{}',0,1,1,1);
   INSERT INTO transactions (id, account_id, status, amount, currency, date, description, dedup_key, raw, fetched_at, paid_by) VALUES (4,NULL,'booked',-30,'SEK','2026-11-04','Manuell','m4','{}',0,'owner');
   INSERT INTO transactions (id, account_id, status, amount, currency, date, description, dedup_key, raw, fetched_at, replaces_transaction_id) VALUES (5,1,'booked',-30,'SEK','2026-11-04','Bank','k5','{}',0,4);
   INSERT INTO transactions (id, account_id, status, amount, currency, date, description, dedup_key, raw, fetched_at) VALUES (6,1,'booked',-31,'SEK','2026-11-05','Annan','k6','{}',0);
   INSERT INTO replace_rejections (manual_transaction_id, bank_transaction_id) VALUES (4,6);`);

    migrateTo(29);

    // Refunds that together exceed their purchase are kept as they are.
    expect(
      sqlite
        .prepare('select refund_id, purchase_id, amount from offset_amounts order by refund_id')
        .all(),
    ).toEqual([
      { refund_id: 2, purchase_id: 1, amount: 60 },
      { refund_id: 3, purchase_id: 1, amount: 70.5 },
    ]);
    expect(
      sqlite
        .prepare(
          'select id, subcategory_id, category_confirmed, replaces_transaction_id from transactions order by id',
        )
        .all(),
    ).toEqual([
      { id: 1, subcategory_id: 1, category_confirmed: 1, replaces_transaction_id: null },
      { id: 2, subcategory_id: 1, category_confirmed: 1, replaces_transaction_id: null },
      { id: 3, subcategory_id: 1, category_confirmed: 1, replaces_transaction_id: null },
      { id: 4, subcategory_id: null, category_confirmed: 0, replaces_transaction_id: null },
      { id: 5, subcategory_id: null, category_confirmed: 0, replaces_transaction_id: 4 },
      { id: 6, subcategory_id: null, category_confirmed: 0, replaces_transaction_id: null },
    ]);
    expect(sqlite.prepare('select * from replace_rejections').all()).toEqual([
      { manual_transaction_id: 4, bank_transaction_id: 6 },
    ]);
    expect(sqlite.pragma('foreign_key_check')).toEqual([]);
    done();
  });
});
