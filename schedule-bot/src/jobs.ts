import type { Env } from "./env";
import { Telegram } from "./lib/telegram";
import { cleanup, notifyChanges, processBroadcasts, sendSummaries } from "./bot/notify";
import { syncAllDue } from "./schedule/service";

export interface JobReport {
  synced: number;
  failed: number;
  changes: number;
}

export async function runJobs(env: Env): Promise<JobReport> {
  const tg = new Telegram(env.BOT_TOKEN);
  const results = await syncAllDue(env);
  const notifyResults = results.filter((r) => r.ok && !r.firstSync);
  await notifyChanges(env, tg, notifyResults);
  await sendSummaries(env, tg);
  await processBroadcasts(env, tg);
  await cleanup(env);
  return {
    synced: results.filter((r) => r.ok).length,
    failed: results.filter((r) => !r.ok).length,
    changes: notifyResults.reduce((sum, r) => sum + r.changes.length, 0),
  };
}
