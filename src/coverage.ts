/**
 * What the evidence file can show, and what it cannot.
 *
 * `assess()` says what a system owes and `disclose()` builds the notice, but on
 * the day someone asks, only the file is in the room. So this reads the records
 * and nothing else: the last recorded assessment says which duties were owed,
 * and the records after it either show those duties were carried out or they do
 * not.
 *
 * It is a reading of the file, not a verdict on a deployment. A record that a
 * notice went out is not proof it was the right notice in the right place; a
 * person still has to read it. What this can do is name the duty with no record
 * behind it at all, which is the gap nobody notices until it is the one being
 * asked about.
 */

import type { Entry, EvidenceLog, VerifyResult } from "./log.ts";
import type { Measure } from "./policy.ts";

const KNOWN_MEASURES: ReadonlySet<string> = new Set<Measure>([
  "inform-before-interaction",
  "mark-machine-readable",
  "inform-exposed-persons",
  "disclose-artificial-content",
]);

export type OpenQuestion = {
  readonly obligation: string;
  readonly article: string;
  readonly question: string;
};

export type ObligationCoverage = {
  readonly obligation: string;
  readonly article: string;
  readonly measure: Measure;
  /** True when the records show the measure was actually carried out. */
  readonly covered: boolean;
  /** The seq of every record that bears on it, including the ones against it. */
  readonly entries: readonly number[];
  /** What the records say, whichever way they say it. */
  readonly because: string;
};

export type Coverage = {
  /** The rules version the governing assessment was recorded under. */
  readonly rules?: string;
  /** When that assessment was recorded. */
  readonly assessedAt?: string;
  /** The chain, as the log itself reports it. */
  readonly chain: VerifyResult;
  /** Questions the assessment left open. Nothing under them is settled. */
  readonly open: readonly OpenQuestion[];
  readonly obligations: readonly ObligationCoverage[];
  /** True only when the chain holds, nothing is open, and every duty has a record. */
  readonly covered: boolean;
  /** One line for each thing standing between this file and showing compliance. */
  readonly gaps: readonly string[];
};

/** Read a log and report which of the duties it records were carried out. */
export function coverage(log: EvidenceLog): Coverage {
  const chain = log.verify();
  const gaps: string[] = [];
  if (!chain.ok) {
    gaps.push(`the chain does not verify at record #${chain.brokenAt}: ${chain.reason}`);
  }

  const assessment = log.entries.findLast((entry) => entry.kind === "assessment");
  if (assessment === undefined) {
    gaps.push("the file records no assessment, so it does not say which duties were owed at all");
    return { chain, open: [], obligations: [], covered: false, gaps };
  }

  const open = openQuestions(assessment);
  for (const question of open) {
    gaps.push(`${question.article} is unanswered: ${question.question}`);
  }

  // A record written when the system was described differently does not answer
  // for how it is described now, so the window starts at the assessment that
  // governs — the last one written.
  const since = log.entries.filter((entry) => entry.seq >= assessment.seq);

  const { owed, unreadable } = applied(assessment);
  gaps.push(...unreadable);

  const obligations = owed.map((duty) => coverageOf(duty, since));
  for (const duty of obligations) {
    if (!duty.covered) gaps.push(`${duty.article} (${duty.obligation}): ${duty.because}`);
  }

  return {
    rules: assessment.rules,
    assessedAt: assessment.at,
    chain,
    open,
    obligations,
    covered: gaps.length === 0,
    gaps,
  };
}

type Owed = { readonly obligation: string; readonly article: string; readonly measure: Measure };

function coverageOf(duty: Owed, since: readonly Entry[]): ObligationCoverage {
  const base = { obligation: duty.obligation, article: duty.article, measure: duty.measure };

  if (duty.measure === "mark-machine-readable") {
    const marked = since.filter((entry) => entry.kind === "content-marked");
    const unmarked = since.filter((entry) => entry.kind === "content-unmarked");
    const entries = [...marked, ...unmarked].map((entry) => entry.seq).sort((a, b) => a - b);

    // A later mark does not unmark what already went out: content recorded as
    // unmarked is a record of this duty not being met for that content.
    if (unmarked.length > 0) {
      const reasons = [...new Set(unmarked.map(reasonOf))].join("; ");
      const also = marked.length > 0 ? `content was marked ${times(marked.length)}, but ` : "";
      return {
        ...base,
        covered: false,
        entries,
        because: `${also}content went out unmarked ${times(unmarked.length)}: ${reasons}`,
      };
    }
    if (marked.length === 0) {
      return { ...base, covered: false, entries, because: "no record of content being marked" };
    }
    return {
      ...base,
      covered: true,
      entries,
      because: `content was marked and recorded ${times(marked.length)}`,
    };
  }

  const shown = since.filter(
    (entry) => entry.kind === "disclosure-shown" && namedIn(entry).has(duty.obligation),
  );
  return {
    ...base,
    covered: shown.length > 0,
    entries: shown.map((entry) => entry.seq),
    because:
      shown.length > 0
        ? `the notice went out and was recorded ${times(shown.length)}`
        : "no record of a notice going out for it",
  };
}

function applied(assessment: Entry): { owed: readonly Owed[]; unreadable: readonly string[] } {
  const owed: Owed[] = [];
  const unreadable: string[] = [];
  for (const item of asArray(assessment.detail.applies)) {
    const record = asObject(item);
    const obligation = str(record.obligation) ?? "an obligation the record does not name";
    const article = str(record.article) ?? "an article the record does not name";
    const measure = str(record.measure);
    if (measure !== undefined && KNOWN_MEASURES.has(measure)) {
      owed.push({ obligation, article, measure: measure as Measure });
      continue;
    }
    // Passing it in silence would read as a duty with nothing against it.
    unreadable.push(
      `record #${assessment.seq} applies ${article} by ${measure ?? "no measure it names"}, ` +
        "which this version of the rules cannot check",
    );
  }
  return { owed, unreadable };
}

function openQuestions(assessment: Entry): readonly OpenQuestion[] {
  return asArray(assessment.detail.needsReview).map((item) => {
    const record = asObject(item);
    return {
      obligation: str(record.obligation) ?? "an obligation the record does not name",
      article: str(record.article) ?? "an article the record does not name",
      question: str(record.question) ?? "a question the record does not name",
    };
  });
}

function namedIn(entry: Entry): Set<string> {
  return new Set(asArray(entry.detail.obligations).filter((id) => typeof id === "string"));
}

function reasonOf(entry: Entry): string {
  return str(entry.detail.reason) ?? "no reason recorded";
}

const times = (count: number) => (count === 1 ? "once" : `${count} times`);

function asArray(value: unknown): readonly unknown[] {
  return Array.isArray(value) ? value : [];
}

function asObject(value: unknown): Readonly<Record<string, unknown>> {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function str(value: unknown): string | undefined {
  return typeof value === "string" ? value : undefined;
}
