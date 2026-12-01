import type { INestApplication } from '@nestjs/common';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import request from 'supertest';
import { hashPassword } from '../src/auth/password-hash';
import { SessionService } from '../src/auth/session.service';
import { SESSION_COOKIE } from '../src/auth/session-cookie';
import { eq } from 'drizzle-orm';
import type { AppConfig } from '../src/config/config';
import type { AppDatabase } from '../src/db/database';
import { offsetAmounts, transactions } from '../src/db/schema';
import {
  RateLimitError,
  type AuthorisationRequest,
  type EnableBankingAccount,
  type EnableBankingBalance,
  type EnableBankingBank,
  type EnableBankingClient,
  type EnableBankingSession,
  type EnableBankingTransaction,
  type RequestOptions,
  type TransactionsRequestOptions,
} from '../src/enable-banking/enable-banking-client';

export const TEST_PASSWORD = 'correct horse';
const TEST_PASSWORD_HASH = hashPassword(TEST_PASSWORD);

export const testConfig: AppConfig = {
  applicationId: 'test-application-id',
  privateKeyPath: '/not/used/in/tests.pem',
  redirectUrl: 'http://localhost:3000/api/connections/callback',
  dataDir: '/not/used/in/tests',
  reportsDir: mkdtempSync(join(tmpdir(), 'bankapp-reports-')),
  timezone: 'Europe/Stockholm',
  scheduledSyncs: false,
  syncTimes: ['06:00', '18:00'],
  username: 'owner',
  // The hash of TEST_PASSWORD, made once so tests do not pay for scrypt on every start.
  passwordHash: TEST_PASSWORD_HASH,
  ownerName: 'Jag',
  partnerName: 'Partner',
};

/** Stands in for Enable Banking in backend tests. */
export class FakeEnableBankingClient implements EnableBankingClient {
  banks: EnableBankingBank[] = [];
  failWith: Error | undefined;
  /** Makes `startAuthorisation` fail, as Enable Banking does when it rejects the request. */
  failAuthorisationWith: Error | undefined;
  requestedCountries: string[] = [];
  authorisations: AuthorisationRequest[] = [];
  /** What the bank returns when the owner completes BankID; `createSession` fails if unset. */
  session: EnableBankingSession | undefined;
  redeemedCodes: string[] = [];
  /** The sessions revoked, in order. */
  deletedSessions: string[] = [];
  /** Makes `deleteSession` fail, as Enable Banking does when it refuses to revoke. */
  failDeleteWith: Error | undefined;
  /** Balances by account `uid`; an account without an entry has none. */
  balances = new Map<string, EnableBankingBalance[]>();
  /** Account `uid`s whose balances the bank refuses to return. */
  failingBalances = new Set<string>();
  /** While set, balance requests wait for it, so a sync can be observed while running. */
  holdBalances: Promise<void> | undefined;
  /** Account `uid`s whose requests the bank answers with a rate limit. */
  rateLimited = new Set<string>();
  requestedBalances: string[] = [];
  /** The options of every balance request, in order. */
  balanceOptions: (RequestOptions | undefined)[] = [];
  /** What the bank describes each account as, by `uid`; an account without an entry fails. */
  accountDetails = new Map<string, EnableBankingAccount>();
  /** Account `uid`s whose details the bank answers with a rate limit. */
  rateLimitedDetails = new Set<string>();
  requestedDetails: string[] = [];
  /** Transactions by account `uid`; an account without an entry has none. */
  transactions = new Map<string, EnableBankingTransaction[]>();
  /** Account `uid`s whose transactions the bank refuses to return. */
  failingTransactions = new Set<string>();
  requestedTransactions: string[] = [];
  /** The options of every transaction request, in order. */
  transactionOptions: (TransactionsRequestOptions | undefined)[] = [];

  listBanks(country: string): Promise<EnableBankingBank[]> {
    this.requestedCountries.push(country);
    return this.failWith ? Promise.reject(this.failWith) : Promise.resolve(this.banks);
  }

  startAuthorisation(request: AuthorisationRequest): Promise<{ url: string }> {
    this.authorisations.push(request);
    if (this.failAuthorisationWith) return Promise.reject(this.failAuthorisationWith);
    return Promise.resolve({ url: `https://bankid.example/auth?bank=${request.bank}` });
  }

  createSession(code: string): Promise<EnableBankingSession> {
    this.redeemedCodes.push(code);
    return this.session
      ? Promise.resolve(this.session)
      : Promise.reject(new Error('Enable Banking refused the code'));
  }

  deleteSession(sessionId: string): Promise<void> {
    this.deletedSessions.push(sessionId);
    return this.failDeleteWith ? Promise.reject(this.failDeleteWith) : Promise.resolve();
  }

  async getBalances(accountUid: string, options?: RequestOptions): Promise<EnableBankingBalance[]> {
    this.requestedBalances.push(accountUid);
    this.balanceOptions.push(options);
    await this.holdBalances;
    if (this.rateLimited.has(accountUid)) throw new RateLimitError('Too many requests');
    if (this.failingBalances.has(accountUid)) throw new Error('The bank refused the request');
    return this.balances.get(accountUid) ?? [];
  }

  getAccountDetails(accountUid: string): Promise<EnableBankingAccount> {
    this.requestedDetails.push(accountUid);
    if (this.rateLimitedDetails.has(accountUid)) {
      return Promise.reject(new RateLimitError('Too many requests'));
    }
    const details = this.accountDetails.get(accountUid);
    return details ? Promise.resolve(details) : Promise.reject(new Error('No details'));
  }

  getTransactions(
    accountUid: string,
    options?: TransactionsRequestOptions,
  ): Promise<EnableBankingTransaction[]> {
    this.requestedTransactions.push(accountUid);
    this.transactionOptions.push(options);
    if (this.failingTransactions.has(accountUid)) {
      return Promise.reject(new Error('The bank refused the request'));
    }
    return Promise.resolve(this.transactions.get(accountUid) ?? []);
  }
}

export function bank(name: string, overrides: Partial<EnableBankingBank> = {}): EnableBankingBank {
  return {
    name,
    country: 'SE',
    logoUrl: null,
    beta: false,
    maximumConsentSeconds: 90 * 24 * 3600,
    ...overrides,
  };
}

const cookies = new WeakMap<INestApplication, string>();

/**
 * Requests to `app` as the signed-in owner; every route except login and health needs a session.
 * Use plain supertest to test what happens without one.
 */
export function api(app: INestApplication) {
  let cookie = cookies.get(app);
  if (cookie === undefined) {
    cookie = `${SESSION_COOKIE}=${app.get(SessionService).create()}`;
    cookies.set(app, cookie);
  }
  const server = app.getHttpServer();
  const signedIn = (method: 'get' | 'post' | 'put' | 'patch' | 'delete') => (url: string) =>
    request(server)[method](url).set('Cookie', cookie);
  return {
    get: signedIn('get'),
    post: signedIn('post'),
    put: signedIn('put'),
    patch: signedIn('patch'),
    delete: signedIn('delete'),
  };
}

/**
 * Stores an offset amount of `refund` against `purchase` straight in the database, by default
 * the refund's full amount, as a single offset is.
 */
export function storeOffset(
  db: AppDatabase,
  refund: number,
  purchase: number,
  amount = db.select().from(transactions).where(eq(transactions.id, refund)).get()!.amount,
): void {
  db.insert(offsetAmounts).values({ refundId: refund, purchaseId: purchase, amount }).run();
}

/** The purchases a refund is offset against, with the offset amounts, read straight from the database. */
export function storedOffsets(db: AppDatabase, refund: number) {
  return db
    .select({ purchaseId: offsetAmounts.purchaseId, amount: offsetAmounts.amount })
    .from(offsetAmounts)
    .where(eq(offsetAmounts.refundId, refund))
    .all();
}
