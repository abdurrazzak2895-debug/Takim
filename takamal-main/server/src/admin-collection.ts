import { eq } from "drizzle-orm";
import type { AppDb } from "./db";
import { adminCollection } from "./schema";
import { COLLECT_PACE_MS, type CollectCombo } from "./session-collect";

type CollectionResult = number | {
  saved: number;
  missing: number;
  skipped?: Record<string, number>;
};

function skipSummary(counts: Map<string, number>): string {
  return [...counts].filter(([, count]) => count > 0)
    .map(([reason, count]) => `${reason} ${count}`).join(", ");
}

export class AdminCollection {
  private active = false;
  private preparing = false;
  private temporaryHolds = 0;
  private categories = 0;
  private prepared = 0;
  private stopping = false;
  private note = "";
  private plan: typeof adminCollection.$inferSelect;

  constructor(private db: AppDb, private adminId: number) {
    this.plan = db.select().from(adminCollection).where(eq(adminCollection.adminId, adminId)).get()
      ?? { adminId, combos: [], processed: 0, saved: 0, empty: 0, failed: false, missing: 0, missingCombos: 0, lastRunAt: null };
    if (this.plan.processed < this.plan.combos.length) this.note = "Saved queue ready to resume.";
  }

  status() {
    const { combos, processed, saved, empty, failed } = this.plan;
    const next = combos[processed];
    return {
      active: this.active, stopping: this.stopping, remaining: combos.length - processed,
      preparing: this.preparing, categories: this.categories, prepared: this.prepared,
      missing: this.plan.missing, missingCombos: this.plan.missingCombos, lastRunAt: this.plan.lastRunAt,
      temporaryHolds: this.temporaryHolds,
      processed, saved, empty, failed, note: this.note,
      next: next ? `${next.occupationName} · ${next.city} · ${next.date}` : "",
    };
  }

  reportTemporaryHold() {
    this.temporaryHolds++;
    this.note = "Qiwa temporary seat hold created. Resolving assigned session details; the hold expires automatically. No booking or payment was submitted.";
  }

  pause() {
    if (this.active) this.stopping = true;
  }

  private launch(job: () => Promise<void>) {
    if (this.active) throw new Error("Collection is already active.");
    this.active = true;
    this.stopping = false;
    void job().catch(() => {
      this.note = "Stopped. Check the account, service and database before retrying." +
        (this.temporaryHolds
          ? ` ${this.temporaryHolds} temporary Qiwa seat hold(s) may remain until expiry; no booking or payment was submitted.`
          : "");
    }).finally(() => {
      this.preparing = false;
      this.active = false;
      this.stopping = false;
    });
  }

  prepare(groups: AsyncIterable<CollectCombo[]>) {
    this.launch(async () => { await this.buildPlan(groups); });
  }

  private async buildPlan(groups: AsyncIterable<CollectCombo[]>) {
    this.note = "Preparing dates…";
    this.preparing = true;
    this.categories = this.prepared = 0;
    const combos: CollectCombo[] = [];
    for await (const batch of groups) {
      combos.push(...batch);
      this.categories++;
      this.prepared = combos.length;
      this.note = `Prepared ${this.categories} categories · ${combos.length} combos.`;
      if (this.stopping) break;
    }
    this.preparing = false;
    // Keep the previous plan intact if preparation failed or found nothing.
    if (!combos.length) {
      this.note = "No available dates found. Existing queue unchanged.";
      return false;
    }
    const plan = { adminId: this.adminId, combos, processed: 0, saved: 0, empty: 0, failed: false, missing: 0, missingCombos: 0, lastRunAt: null };
    this.db.insert(adminCollection).values(plan)
      .onConflictDoUpdate({ target: adminCollection.adminId, set: plan }).run();
    this.plan = plan;
    this.temporaryHolds = 0;
    this.note = this.stopping ? "Preparation paused. Start can process the prepared dates." : "Queue ready.";
    return true;
  }

  private checkpoint(saved: number | null, missing = 0) {
    const progress = {
      processed: this.plan.processed + Number(saved !== null),
      saved: this.plan.saved + (saved ?? 0),
      empty: this.plan.empty + Number(saved === 0),
      failed: saved === null,
      missing: this.plan.missing + missing,
      missingCombos: this.plan.missingCombos + Number(missing > 0),
      lastRunAt: Date.now(),
    };
    this.db.update(adminCollection).set(progress).where(eq(adminCollection.adminId, this.adminId)).run();
    Object.assign(this.plan, progress);
  }

  run(once: boolean, collect: (combo: CollectCombo, onTemporaryHold: () => void) => Promise<CollectionResult>, fallback?: AsyncIterable<CollectCombo[]>) {
    if (!this.status().remaining && !fallback) throw new Error("Prepare dates first.");
    this.launch(async () => {
      if (fallback && !this.status().remaining) {
        if (!await this.buildPlan(fallback) || this.stopping) return;
      }
        const skipped = new Map<string, number>();
      while (this.status().remaining && !this.stopping) {
        const combo = this.plan.combos[this.plan.processed]!;
        this.note = "Collecting…";
        let result: CollectionResult;
        try {
          result = await collect(combo, () => this.reportTemporaryHold());
        } catch (error) {
          this.checkpoint(null);
          throw error;
        }
        const collected = typeof result === "number" ? { saved: result, missing: 0 } : result;
        const { saved, missing } = collected;
        for (const [reason, count] of Object.entries(collected.skipped ?? {})) {
          if (count > 0) skipped.set(reason, (skipped.get(reason) ?? 0) + count);
        }
        this.checkpoint(saved, missing);
        if (once && !this.stopping) {
          const reasons = skipSummary(skipped);
          this.note = saved
            ? `Saved ${saved} slot(s) for ${combo.city} · ${combo.date}.` +
              (missing ? ` Missing ${missing}${reasons ? `: ${reasons}` : ""}.` : "") +
              (this.temporaryHolds ? ` Temporary Qiwa seat holds this run: ${this.temporaryHolds}. No booking or payment was submitted.` : "")
            : `No slots saved. ${missing} missing${reasons ? `: ${reasons}` : "; no skip details available"}.` +
              (this.temporaryHolds ? ` Temporary Qiwa seat holds this run: ${this.temporaryHolds}. No booking or payment was submitted.` : "");
          return;
        }
        if (once || this.stopping || !this.status().remaining) break;
        await new Promise(resolve => setTimeout(resolve, COLLECT_PACE_MS));
      }
      const reasons = skipSummary(skipped);
      this.note = this.stopping ? "Paused."
        : `Collection complete.${reasons ? ` Skip reasons: ${reasons}.` : ""}`;
    });
  }
}
