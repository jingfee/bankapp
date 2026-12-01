import { Body, Controller, Get, Param, Post, StreamableFile } from '@nestjs/common';
import type {
  SetBalanceSettingRequest,
  SettlementBalanceResponse,
  SettlementResponse,
} from '@bankapp/shared';
import { isDay } from '../calendar';
import { InvalidInput } from '../domain-errors';
import { SettlementService } from './settlement.service';

const XLSX_TYPE = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

@Controller('settlement')
export class SettlementController {
  constructor(private readonly settlement: SettlementService) {}

  @Get()
  get(): SettlementResponse {
    return this.settlement.get();
  }

  /** Just the balance, for the start page's card. */
  @Get('balance')
  balance(): SettlementBalanceResponse {
    return { balance: this.settlement.balance() };
  }

  /** States the balance as of a day (today by default); earlier settings stay in the history. */
  @Post('balance-settings')
  setBalance(@Body() body: Partial<SetBalanceSettingRequest> | undefined): SettlementResponse {
    const { amount, asOf } = body ?? {};
    if (typeof amount !== 'number' || !Number.isFinite(amount) || Math.abs(amount) > 1e9) {
      throw new InvalidInput('amount must be a number');
    }
    if (asOf !== undefined && (typeof asOf !== 'string' || !isDay(asOf))) {
      throw new InvalidInput('asOf must be a day as YYYY-MM-DD');
    }
    if (asOf !== undefined && asOf > this.settlement.today()) {
      throw new InvalidInput('asOf cannot be in the future');
    }
    return this.settlement.setBalance(amount, asOf);
  }

  /** A past month's Excel report built with the current figures; nothing is saved on the server. */
  @Get('periods/:month/report')
  async report(@Param('month') month: string): Promise<StreamableFile> {
    const { fileName, data } = await this.settlement.downloadReport(month);
    // `filename` is a plain fallback for old clients; `filename*` carries the real name.
    const plain = fileName.normalize('NFD').replace(/[^\x20-\x7e]/g, '');
    return new StreamableFile(data, {
      type: XLSX_TYPE,
      disposition: `attachment; filename="${plain}"; filename*=UTF-8''${encodeURIComponent(fileName)}`,
    });
  }
}
