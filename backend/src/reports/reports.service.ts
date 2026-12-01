import { Inject, Injectable } from '@nestjs/common';
import { chmodSync, mkdirSync, renameSync, rmSync } from 'node:fs';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import type { SettlementPeriod } from '@bankapp/shared';
import { CLOCK, type Clock } from '../clock';
import type { AppConfig } from '../config/config';
import { APP_CONFIG } from '../config/config.module';
import { buildSettlementWorkbook, reportFileName } from './settlement-workbook';

/** Saves each past month's settlement report as an Excel file under the reports folder. */
@Injectable()
export class ReportsService {
  constructor(
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    @Inject(CLOCK) private readonly clock: Clock,
  ) {}

  path(month: string): string {
    const { dir, file } = reportFileName(month);
    return join(this.config.reportsDir, dir, file);
  }

  /** The report of a month as an Excel file, built with the figures of `period`; writes nothing. */
  async build(period: SettlementPeriod): Promise<Buffer> {
    const workbook = await buildSettlementWorkbook(period, this.wallClock(), {
      owner: this.config.ownerName,
      partner: this.config.partnerName,
    });
    return Buffer.from(await workbook.xlsx.writeBuffer());
  }

  /** The report's file name, as it is saved and as it is downloaded. */
  fileName(month: string): string {
    return reportFileName(month).file;
  }

  /** Writes the report of a past month, replacing an earlier one; throws when it cannot. */
  async write(period: SettlementPeriod): Promise<void> {
    const data = await this.build(period);
    const file = this.path(period.month);
    // The reports hold personal data: readable by the app's user only.
    mkdirSync(join(file, '..'), { recursive: true, mode: 0o700 });
    // Its own temporary name, so a scheduled rewrite and a save-again never clash.
    const partial = `${file}.${randomUUID()}.partial`;
    try {
      // Written under a temporary name, so a failed write never leaves a broken report.
      await writeFile(partial, data);
      chmodSync(partial, 0o600);
      renameSync(partial, file);
    } finally {
      rmSync(partial, { force: true });
    }
  }

  /** The time now as the owner's clock shows it, stored as UTC because spreadsheets have no time zone. */
  private wallClock(): Date {
    const text = new Intl.DateTimeFormat('sv-SE', {
      timeZone: this.config.timezone,
      dateStyle: 'short',
      timeStyle: 'medium',
    }).format(this.clock.now());
    return new Date(`${text.replace(' ', 'T')}Z`);
  }
}
