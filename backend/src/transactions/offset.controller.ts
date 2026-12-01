import { Body, Controller, Get, Inject, Param, Put, Query } from '@nestjs/common';
import type {
  OffsetAmountRequest,
  OffsetCandidatesResponse,
  TransactionDetails,
} from '@bankapp/shared';
import { loadTransactionDetails } from '../accounts/transaction-details';
import { DATABASE } from '../db/database.module';
import type { AppDatabase } from '../db/database';
import { InvalidInput, NoSuchTransaction } from '../domain-errors';
import { isWholeNumber, parseId } from './ids';
import { Offset } from './offset';

@Controller('transactions')
export class OffsetController {
  constructor(
    private readonly offset: Offset,
    @Inject(DATABASE) private readonly db: AppDatabase,
  ) {}

  /** Purchases the money-in transaction could be offset against, ranked, or found by `q`. */
  @Get(':id/offset-candidates')
  candidates(@Param('id') id: string, @Query('q') q?: string): OffsetCandidatesResponse {
    return this.offset.candidates(parseId(id, new NoSuchTransaction()), q);
  }

  /** Sets the refund's offset amounts, one per purchase; an empty list removes the offset. */
  @Put(':id/offset')
  link(@Param('id') id: string, @Body() body: unknown): TransactionDetails {
    const transactionId = parseId(id, new NoSuchTransaction());
    this.offset.link(transactionId, parseOffsets(body));
    return loadTransactionDetails(this.db, transactionId) ?? failMissing();
  }
}

/** Reads `SetTransactionOffsetRequest`; amounts are positive kronor in whole öre. */
function parseOffsets(body: unknown): OffsetAmountRequest[] {
  const { offsets } = (body ?? {}) as { offsets?: unknown };
  if (!Array.isArray(offsets)) throw new InvalidInput('offsets must be a list');
  return offsets.map((part: unknown) => {
    const { purchaseId, amount } = (part ?? {}) as { purchaseId?: unknown; amount?: unknown };
    if (!isWholeNumber(purchaseId)) throw new InvalidInput('purchaseId must be a transaction id');
    if (
      typeof amount !== 'number' ||
      !Number.isFinite(amount) ||
      amount <= 0 ||
      Math.abs(amount * 100 - Math.round(amount * 100)) > 1e-6
    ) {
      throw new InvalidInput('amount must be a positive amount in kronor, in whole öre');
    }
    return { purchaseId, amount };
  });
}

function failMissing(): never {
  throw new NoSuchTransaction();
}
