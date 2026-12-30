import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { z } from 'zod';
import {
  ErrorCodeSchema,
  LLM_LIMITS,
  LlmProviderIdSchema,
  type Budget,
  type BudgetStatus,
  type UsageResponse,
} from '@ai-locator/shared';
import { AppError } from '../errors.js';
import { JsonFileStore } from '../storage/json-file-store.js';

/**
 * Usage ledger (architecture §14.1) and budget enforcement (§14.2).
 * One record per provider call (retries included, because each one can be billed). Records hold
 * counts and costs only, never prompts, replies or keys. Days and months use the machine's local
 * time zone.
 */
const UsageRecordSchema = z.strictObject({
  id: z.uuid(),
  at: z.iso.datetime(),
  provider: LlmProviderIdSchema,
  model: z.string().max(100),
  feature: z.string().max(50),
  inputTokens: z.int().nonnegative(),
  outputTokens: z.int().nonnegative(),
  costUsd: z.number().nonnegative(),
  estimated: z.boolean(),
  outcome: z.enum(['success', 'error']),
  errorCode: ErrorCodeSchema.nullable(),
});
export type UsageRecord = z.infer<typeof UsageRecordSchema>;

const LedgerSchema = z.strictObject({
  schemaVersion: z.literal(1),
  records: z.array(UsageRecordSchema),
});

function dayKey(d: Date): string {
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${d.getFullYear()}-${m}-${day}`;
}
const monthKey = (d: Date): string => dayKey(d).slice(0, 7);
const round = (usd: number): number => Math.round(usd * 1e6) / 1e6;

export class UsageStore {
  private readonly store: JsonFileStore;
  private records: UsageRecord[] | null = null;
  private readonly reservations = new Map<string, number>();

  constructor(
    dataDir: string,
    private readonly now: () => Date = () => new Date(),
  ) {
    this.store = new JsonFileStore(join(dataDir, 'llm-usage.json'));
  }

  private async load(): Promise<UsageRecord[]> {
    if (this.records) return this.records;
    const parsed = LedgerSchema.safeParse(await this.store.read().catch(() => undefined));
    this.records = parsed.success ? parsed.data.records : [];
    return this.records;
  }

  async record(entry: Omit<UsageRecord, 'id' | 'at'>, retentionDays: number): Promise<void> {
    await this.store.exclusive(async () => {
      const records = await this.load();
      records.push({ id: randomUUID(), at: this.now().toISOString(), ...entry });
      const cutoff = this.now().getTime() - retentionDays * 86_400_000;
      // Keep at least the current month so monthly budgets stay correct.
      const monthStart = new Date(this.now().getFullYear(), this.now().getMonth(), 1).getTime();
      const keepFrom = Math.min(cutoff, monthStart);
      let kept = records.filter((r) => Date.parse(r.at) >= keepFrom);
      if (kept.length > LLM_LIMITS.maxUsageRecords) {
        kept = kept.slice(kept.length - LLM_LIMITS.maxUsageRecords);
      }
      this.records = kept;
      await this.store.write({ schemaVersion: 1, records: kept });
    });
  }

  async clear(): Promise<void> {
    await this.store.exclusive(async () => {
      this.records = [];
      await this.store.write({ schemaVersion: 1, records: [] });
    });
  }

  /** Reserves a worst-case cost so concurrent requests cannot jointly overspend. */
  reserve(usd: number): string {
    const id = randomUUID();
    this.reservations.set(id, usd);
    return id;
  }

  release(reservationId: string): void {
    this.reservations.delete(reservationId);
  }

  async status(budget: Budget, estimateUsd?: number): Promise<BudgetStatus> {
    const records = await this.load();
    const now = this.now();
    const today = dayKey(now);
    const month = monthKey(now);
    let spentToday = 0;
    let spentMonth = 0;
    let requestsToday = 0;
    for (const r of records) {
      const d = new Date(r.at);
      if (monthKey(d) === month) spentMonth += r.costUsd;
      if (dayKey(d) === today) {
        spentToday += r.costUsd;
        requestsToday += 1;
      }
    }
    const reserved = [...this.reservations.values()].reduce((a, b) => a + b, 0);
    const pending = this.reservations.size;
    const warnings: string[] = [];
    const share = budget.warnAtPercent / 100;
    if (budget.dailyUsd !== null && spentToday >= budget.dailyUsd * share) {
      warnings.push(
        `Daily spend is at ${Math.round((spentToday / budget.dailyUsd) * 100)}% of the limit`,
      );
    }
    if (budget.monthlyUsd !== null && spentMonth >= budget.monthlyUsd * share) {
      warnings.push(
        `Monthly spend is at ${Math.round((spentMonth / budget.monthlyUsd) * 100)}% of the limit`,
      );
    }
    if (budget.maxRequestsPerDay !== null && requestsToday >= budget.maxRequestsPerDay * share) {
      warnings.push(`${requestsToday} of ${budget.maxRequestsPerDay} daily requests used`);
    }

    const result: BudgetStatus = {
      budget,
      spentTodayUsd: round(spentToday),
      spentThisMonthUsd: round(spentMonth),
      requestsToday,
      reservedUsd: round(reserved),
      warnings,
    };
    if (estimateUsd !== undefined) {
      result.allowed =
        this.violation(
          budget,
          spentToday,
          spentMonth,
          requestsToday,
          reserved,
          pending,
          estimateUsd,
        ) === null;
    }
    return result;
  }

  /** Throws LLM_BUDGET_EXCEEDED when a call with this worst-case cost would exceed a limit. */
  async assertWithinBudget(budget: Budget, estimateUsd: number): Promise<BudgetStatus> {
    const status = await this.status(budget, estimateUsd);
    if (status.allowed === false) {
      const reason = this.violation(
        budget,
        status.spentTodayUsd,
        status.spentThisMonthUsd,
        status.requestsToday,
        status.reservedUsd,
        this.reservations.size,
        estimateUsd,
      );
      throw new AppError(
        402,
        'LLM_BUDGET_EXCEEDED',
        `Request blocked: ${reason ?? 'budget limit reached'}`,
        [{ path: 'estimatedMaxCostUsd', message: String(estimateUsd) }],
      );
    }
    return status;
  }

  private violation(
    budget: Budget,
    spentToday: number,
    spentMonth: number,
    requestsToday: number,
    reserved: number,
    pending: number,
    estimate: number,
  ): string | null {
    if (budget.dailyUsd !== null && spentToday + reserved + estimate > budget.dailyUsd) {
      return `daily budget of $${budget.dailyUsd} would be exceeded`;
    }
    if (budget.monthlyUsd !== null && spentMonth + reserved + estimate > budget.monthlyUsd) {
      return `monthly budget of $${budget.monthlyUsd} would be exceeded`;
    }
    if (
      budget.maxRequestsPerDay !== null &&
      requestsToday + pending + 1 > budget.maxRequestsPerDay
    ) {
      return `daily limit of ${budget.maxRequestsPerDay} requests reached`;
    }
    return null;
  }

  async summary(period: 'day' | 'month' | 'all', budget: Budget): Promise<UsageResponse> {
    const records = await this.load();
    const now = this.now();
    const from =
      period === 'day'
        ? new Date(now.getFullYear(), now.getMonth(), now.getDate())
        : period === 'month'
          ? new Date(now.getFullYear(), now.getMonth(), 1)
          : null;
    const selected = from ? records.filter((r) => Date.parse(r.at) >= from.getTime()) : records;

    type Bucket = UsageResponse['byProvider'][number];
    const empty = (key: string): Bucket => ({
      key,
      requests: 0,
      errors: 0,
      inputTokens: 0,
      outputTokens: 0,
      costUsd: 0,
    });
    const add = (bucket: Bucket, r: UsageRecord): void => {
      bucket.requests += 1;
      if (r.outcome === 'error') bucket.errors += 1;
      bucket.inputTokens += r.inputTokens;
      bucket.outputTokens += r.outputTokens;
      bucket.costUsd = round(bucket.costUsd + r.costUsd);
    };
    const group = (keyOf: (r: UsageRecord) => string): Bucket[] => {
      const map = new Map<string, Bucket>();
      for (const r of selected) {
        const key = keyOf(r);
        const bucket = map.get(key) ?? empty(key);
        add(bucket, r);
        map.set(key, bucket);
      }
      return [...map.values()].sort((a, b) => b.costUsd - a.costUsd);
    };
    const totals = empty('total');
    for (const r of selected) add(totals, r);

    return {
      period,
      from: from ? from.toISOString() : null,
      totals: {
        requests: totals.requests,
        errors: totals.errors,
        inputTokens: totals.inputTokens,
        outputTokens: totals.outputTokens,
        costUsd: totals.costUsd,
      },
      byProvider: group((r) => r.provider),
      byModel: group((r) => `${r.provider}/${r.model}`),
      byFeature: group((r) => r.feature),
      budget: await this.status(budget),
      recordsKept: records.length,
    };
  }
}
