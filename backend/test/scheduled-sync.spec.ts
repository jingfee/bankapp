import type { INestApplication } from '@nestjs/common';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DATABASE } from '../src/db/database.module';
import type { AppDatabase } from '../src/db/database';
import { syncRuns } from '../src/db/schema';
import { createApp } from '../src/app';
import { FakeEnableBankingClient, api, testConfig } from './support';

describe('scheduled syncs', () => {
  let app: INestApplication;
  let reportsDir: string;

  beforeEach(() => {
    reportsDir = mkdtempSync(join(tmpdir(), 'bankapp-scheduled-report-test-'));
    vi.useFakeTimers({
      toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date'],
    });
  });

  afterEach(async () => {
    await app?.close();
    vi.useRealTimers();
    rmSync(reportsDir, { recursive: true, force: true });
  });

  async function startAt(
    now: string,
    scheduledSyncs: boolean,
    syncTimes = testConfig.syncTimes,
  ): Promise<void> {
    vi.setSystemTime(new Date(now));
    app = await createApp({
      config: { ...testConfig, scheduledSyncs, syncTimes, reportsDir },
      enableBanking: new FakeEnableBankingClient(),
      database: { inMemory: true },
    });
    await app.init();
  }

  const runs = () =>
    (app.get(DATABASE) as AppDatabase)
      .select({ trigger: syncRuns.trigger, startedAt: syncRuns.startedAt })
      .from(syncRuns)
      .all()
      .map((run) => ({ trigger: run.trigger, startedAt: run.startedAt.toISOString() }));

  it('syncs at the configured times, Stockholm time, when the flag is on', async () => {
    // 2026-07-01 is CEST (UTC+2): 06:00 local is 04:00 UTC and 18:00 local is 16:00 UTC.
    await startAt('2026-07-01T03:00:00Z', true);

    await vi.advanceTimersByTimeAsync(59 * 60 * 1000);
    expect(runs()).toEqual([]);

    await vi.advanceTimersByTimeAsync(2 * 60 * 1000);
    expect(runs()).toEqual([{ trigger: 'scheduled', startedAt: '2026-07-01T04:00:00.000Z' }]);

    await vi.advanceTimersByTimeAsync(12 * 60 * 60 * 1000);
    expect(runs().map((run) => run.startedAt)).toEqual([
      '2026-07-01T04:00:00.000Z',
      '2026-07-01T16:00:00.000Z',
    ]);
    expect(runs().every((run) => run.trigger === 'scheduled')).toBe(true);
  });

  it('follows winter time too', async () => {
    // 2026-12-01 is CET (UTC+1): 06:00 local is 05:00 UTC.
    await startAt('2026-12-01T04:30:00Z', true);

    await vi.advanceTimersByTimeAsync(31 * 60 * 1000);

    expect(runs()).toEqual([{ trigger: 'scheduled', startedAt: '2026-12-01T05:00:00.000Z' }]);
  });

  it('syncs at times that are not on the hour', async () => {
    // 2026-07-01 is CEST (UTC+2).
    await startAt('2026-07-01T00:00:00Z', true, ['05:30', '11:00', '16:45', '21:15']);

    await vi.advanceTimersByTimeAsync(24 * 60 * 60 * 1000);

    expect(runs().map((run) => run.startedAt)).toEqual([
      '2026-07-01T03:30:00.000Z',
      '2026-07-01T09:00:00.000Z',
      '2026-07-01T14:45:00.000Z',
      '2026-07-01T19:15:00.000Z',
    ]);
  });

  it('never syncs on a schedule when the flag is off', async () => {
    await startAt('2026-07-01T00:00:00Z', false);

    await vi.advanceTimersByTimeAsync(24 * 60 * 60 * 1000);

    expect(runs()).toEqual([]);
  });

  it('rewrites the previous month’s settlement report after each scheduled sync', async () => {
    // 2026-12-01 is CET (UTC+1): 06:00 local is 05:00 UTC.
    await startAt('2026-12-01T04:30:00Z', true);
    await api(app)
      .post('/api/settlement/balance-settings')
      .send({ amount: 100, asOf: '2026-11-01' })
      .expect(201);
    const november = join(reportsDir, '2026', '2026-11 Avräkning november 2026.xlsx');
    expect(existsSync(november)).toBe(false);

    await vi.advanceTimersByTimeAsync(31 * 60 * 1000);
    await vi.waitFor(() => expect(existsSync(november)).toBe(true));
    expect(existsSync(join(reportsDir, '2026', '2026-12 Avräkning december 2026.xlsx'))).toBe(
      false,
    );
  });
});
