import Anthropic from "@anthropic-ai/sdk";
import { sql } from "drizzle-orm";
import { db } from "./db.js";
import { llmUsage } from "./schema.js";

export const MODELS = {
  /** Per-message classification and persona chatter: cheap and fast. */
  fast: "claude-haiku-5-5",
  /** Reply assist, where a human reads every word: better judgment and tone. */
  smart: "claude-sonnet-5-5",
} as const;

// USD per million tokens (input, output). Keep in sync with Anthropic pricing.
const PRICES: Record<string, [number, number]> = {
  "claude-haiku-5-5": [0.1, 0.5],
  "claude-sonnet-5-5": [2, 10],
};

let client: Anthropic | null = null;
export function anthropic(): Anthropic {
  client ??= new Anthropic({ maxRetries: 3 });
  return client;
}

export function llmConfigured(): boolean {
  return Boolean(process.env.ANTHROPIC_API_KEY || process.env.ANTHROPIC_AUTH_TOKEN);
}

export class BudgetExceededError extends Error {
  constructor(spent: number, limit: number) {
    super(`Daily LLM budget exhausted ($${spent.toFixed(3)} of $${limit.toFixed(2)})`);
  }
}

export function dailyBudget(): number {
  return Number(process.env.DAILY_LLM_BUDGET_USD ?? 1);
}

export async function spentToday(): Promise<number> {
  const [row] = await db
    .select({ total: sql<number>`coalesce(sum(${llmUsage.costUsd}), 0)::float` })
    .from(llmUsage)
    .where(sql`${llmUsage.day} = current_date`);
  return row?.total ?? 0;
}

/** Throws BudgetExceededError if today's spend has reached DAILY_LLM_BUDGET_USD. */
export async function assertBudget(): Promise<void> {
  const [spent, limit] = [await spentToday(), dailyBudget()];
  if (spent >= limit) throw new BudgetExceededError(spent, limit);
}

type Usage = { input_tokens: number; output_tokens: number; cache_read_input_tokens?: number | null; cache_creation_input_tokens?: number | null };

/** Price a response's usage. Cache writes bill at 1.25x input, cache reads at 0.1x. */
export function costOf(model: string, usage: Usage): { input: number; costUsd: number } {
  const [inPrice, outPrice] = PRICES[model] ?? [5, 25];
  const input = usage.input_tokens + (usage.cache_creation_input_tokens ?? 0) * 1.25 + (usage.cache_read_input_tokens ?? 0) * 0.1;
  return { input, costUsd: (input * inPrice + usage.output_tokens * outPrice) / 1_000_000 };
}

export async function recordUsage(purpose: string, model: string, usage: Usage): Promise<number> {
  const { input, costUsd } = costOf(model, usage);
  await db.insert(llmUsage).values({
    purpose,
    model,
    inputTokens: Math.round(input),
    outputTokens: usage.output_tokens,
    costUsd,
  });
  return costUsd;
}
