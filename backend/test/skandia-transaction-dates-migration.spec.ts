import Database from 'better-sqlite3';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const folder = join(__dirname, '../src/db/migrations');
const migrations = readdirSync(folder)
  .filter((name) => name.endsWith('.sql'))
  .sort();
const target = migrations.findIndex((name) => name.includes('skandia_transaction_dates'));

function apply(sqlite: Database.Database, names: string[]): void {
  for (const name of names) {
    for (const statement of readFileSync(join(folder, name), 'utf8').split(
      '--> statement-breakpoint',
    )) {
      sqlite.exec(statement);
    }
  }
}

describe('the Skandia transaction dates migration', () => {
  it('re-dates booked transactions by when their entry reference says they were made', () => {
    const sqlite = new Database(':memory:');
    apply(sqlite, migrations.slice(0, target));
    sqlite.exec(`
      INSERT INTO connections (id, bank_name, session_id, valid_until) VALUES (1, 'Skandia', 's', 0);
      INSERT INTO accounts (id, connection_id, identification_hash, uid, name, type, currency)
        VALUES (1, 1, 'h', 'u', 'Lönekonto', 'payment', 'SEK');`);
    const insert = sqlite.prepare(`
      INSERT INTO transactions
        (account_id, status, amount, currency, booking_date, transaction_date, date, description, entry_reference, dedup_key, raw, fetched_at)
      VALUES (1, ?, -10, 'SEK', '2027-01-04', ?, ?, ?, ?, 'ref:' || ?, '{}', 0)`);
    const add = (
      description: string,
      reference: string,
      { status = 'booked', made = null as string | null } = {},
    ) => insert.run(status, made, made ?? '2027-01-04', description, reference, reference);
    add('made earlier', '2026-12-31-10.15.30.123456');
    add('other reference', '1234567890');
    add('impossible day', '2026-02-30-10.15.30.123456');
    add('after booking', '2027-01-05-10.15.30.123456');
    add('has a date', '2026-12-31-10.15.30.000001', { made: '2027-01-02' });
    add('pending', '2026-12-31-10.15.30.000002', { status: 'pending' });

    apply(sqlite, migrations.slice(target, target + 1));

    expect(
      sqlite
        .prepare(
          'SELECT description, transaction_date, date, booking_date, dedup_key FROM transactions ORDER BY id',
        )
        .raw()
        .all(),
    ).toEqual([
      ['made earlier', '2026-12-31', '2026-12-31', '2027-01-04', 'ref:2026-12-31-10.15.30.123456'],
      ['other reference', null, '2027-01-04', '2027-01-04', 'ref:1234567890'],
      ['impossible day', null, '2027-01-04', '2027-01-04', 'ref:2026-02-30-10.15.30.123456'],
      ['after booking', null, '2027-01-04', '2027-01-04', 'ref:2027-01-05-10.15.30.123456'],
      ['has a date', '2027-01-02', '2027-01-02', '2027-01-04', 'ref:2026-12-31-10.15.30.000001'],
      ['pending', null, '2027-01-04', '2027-01-04', 'ref:2026-12-31-10.15.30.000002'],
    ]);
  });
});
