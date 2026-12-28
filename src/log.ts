/**
 * An append-only record of what was disclosed, when, and on what grounds.
 *
 * Meeting a transparency obligation and being able to show that you met it are
 * two different problems, and the second one is the one that arrives with a
 * regulator's letter months later. Two things follow. Entries are chained by
 * hash, so a removed or edited entry can be detected — not so that anyone is
 * prevented from editing the file, which no library can do. And every entry
 * names its own format, hash algorithm, timestamp and rule version, so that the
 * record can be read and re-verified by anything that can parse JSON and
 * compute a SHA-256, long after this package is gone from the project.
 *
 * The recipe, for whoever has only the file: take a record, remove its `hash`
 * field, serialise what is left as JSON with object keys sorted and no
 * whitespace, SHA-256 it, compare. `previousHash` is the hash of the record
 * before it; the first one is GENESIS.
 *
 * For that recipe to hold, what is hashed has to be what a JSON reader will
 * get: a detail is reduced to plain JSON on the way in, and a value JSON
 * cannot carry is refused rather than hashed as something nobody will read
 * back.
 */

import { createHash } from "node:crypto";

import type { Disclosure } from "./disclosure.ts";
import { assess, inputsOf, RULES_VERSION, type SystemProfile } from "./policy.ts";

export type EventKind =
  | "assessment"
  | "disclosure-shown"
  | "content-marked"
  | "content-unmarked"
  | "exemption-claimed";

/** The shape of a record, carried by every record so that a line explains itself. */
export const EVIDENCE_FORMAT = "disclosurekit.evidence/1";

/** The digest taken over a record's canonical JSON, written down for the same reason. */
export const HASH_ALGORITHM = "sha256";

export type Entry = {
  readonly format: string;
  readonly alg: string;
  readonly seq: number;
  readonly at: string;
  readonly kind: EventKind;
  /** The version of the rules the decision was made under. */
  readonly rules: string;
  readonly detail: Readonly<Record<string, unknown>>;
  readonly previousHash: string;
  readonly hash: string;
};

/** The chain's anchor: there is no entry before the first one. */
export const GENESIS = "0".repeat(64);

/**
 * Raised instead of recording a detail that JSON cannot carry.
 *
 * A `Map`, a `BigInt`, a `NaN`, a cycle: each one would be dropped or rewritten
 * on its way through JSON, so the record would no longer be the bytes a reader
 * gets, and the hash would be a promise about something nobody can see. Better
 * a loud failure at the call site than a line that does not verify.
 */
export class UnrecordableDetail extends Error {
  /** Where in the detail the offending value sat, e.g. `detail.shown[0].at`. */
  readonly path: string;

  constructor(path: string, what: string) {
    super(
      `the detail cannot be recorded: ${path} is ${what}, which JSON cannot carry, ` +
        "and a record is hashed as the bytes a JSON reader will get",
    );
    this.name = "UnrecordableDetail";
    this.path = path;
  }
}

/**
 * Raised instead of loading a file with a line that is not a record.
 *
 * A write cut off halfway leaves a line that does not parse, and an array or a
 * bare value parses but can never be a record. Either way the reader needs to
 * know which line to look at.
 */
export class UnreadableEvidence extends Error {
  /** The physical line in the file, counted from 1 with blank lines included. */
  readonly line: number;

  constructor(line: number, why: string, options?: ErrorOptions) {
    super(`the evidence cannot be read: line ${line} is ${why}`, options);
    this.name = "UnreadableEvidence";
    this.line = line;
  }
}

/**
 * Reduce a value to what JSON can carry, or refuse it.
 *
 * `toJSON` is honoured exactly where `JSON.stringify` honours it, so a Date is
 * recorded as the string it serialises to rather than as the empty object a
 * naive walk would see. Keys whose value is `undefined` are dropped, as JSON
 * drops them; everything else JSON would silently change is an error.
 */
function plainJSON(value: unknown, path: string, seen: Set<object>): unknown {
  if (value !== null && typeof value === "object") {
    const { toJSON } = value as { toJSON?: unknown };
    if (typeof toJSON === "function") {
      return plainJSON((toJSON as () => unknown).call(value), path, seen);
    }
  }

  switch (typeof value) {
    case "string":
    case "boolean":
      return value;
    case "number":
      if (!Number.isFinite(value)) throw new UnrecordableDetail(path, `the number ${value}`);
      return value;
    case "bigint":
      throw new UnrecordableDetail(path, "a bigint");
    case "function":
      throw new UnrecordableDetail(path, "a function");
    case "symbol":
      throw new UnrecordableDetail(path, "a symbol");
    case "undefined":
      throw new UnrecordableDetail(path, "undefined");
  }

  if (value === null) return null;

  const object = value as object;
  if (seen.has(object)) throw new UnrecordableDetail(path, "a circular reference");
  seen.add(object);
  try {
    if (Array.isArray(object)) {
      return object.map((item, index) => plainJSON(item, `${path}[${index}]`, seen));
    }
    const prototype = Object.getPrototypeOf(object) as unknown;
    if (prototype !== Object.prototype && prototype !== null) {
      throw new UnrecordableDetail(path, `a ${object.constructor?.name ?? "non-plain"} object`);
    }
    const plain: Record<string, unknown> = {};
    for (const [key, item] of Object.entries(object)) {
      if (item === undefined) continue;
      plain[key] = plainJSON(item, path === "" ? `detail.${key}` : `${path}.${key}`, seen);
    }
    return plain;
  } finally {
    seen.delete(object);
  }
}

/** Stable stringify, so an unchanged entry always hashes the same. */
function canonical(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value) ?? "null";
  if (Array.isArray(value)) return "[" + value.map(canonical).join(",") + "]";
  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, v]) => v !== undefined)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  return "{" + entries.map(([k, v]) => JSON.stringify(k) + ":" + canonical(v)).join(",") + "}";
}

function digest(parts: Omit<Entry, "hash">): string {
  return createHash(HASH_ALGORITHM).update(canonical(parts)).digest("hex");
}

/** Parse one line of an export. Whether the record holds is for `verify()` to say. */
function readLine(text: string, line: number): Entry {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch (cause) {
    throw new UnreadableEvidence(line, "not JSON", { cause });
  }
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    throw new UnreadableEvidence(line, "JSON but not an object");
  }
  return value as Entry;
}

export type VerifyResult =
  | { readonly ok: true }
  | { readonly ok: false; readonly brokenAt: number; readonly reason: string };

export class EvidenceLog {
  #entries: Entry[] = [];
  #now: () => Date;
  #rules: string;

  /**
   * The clock is injectable so that tests are not at the mercy of one. The rule
   * version is injectable so that a decision taken under an older reading of
   * the article can be recorded as what it was.
   */
  constructor(options: { now?: () => Date; entries?: readonly Entry[]; rules?: string } = {}) {
    this.#now = options.now ?? (() => new Date());
    this.#rules = options.rules ?? RULES_VERSION;
    if (options.entries) this.#entries = [...options.entries];
  }

  get entries(): readonly Entry[] {
    return this.#entries;
  }

  append(kind: EventKind, detail: Record<string, unknown> = {}): Entry {
    const recorded = plainJSON(detail, "", new Set<object>()) as Record<string, unknown>;
    const previous = this.#entries.at(-1);
    const withoutHash = {
      format: EVIDENCE_FORMAT,
      alg: HASH_ALGORITHM,
      seq: this.#entries.length,
      at: this.#now().toISOString(),
      kind,
      rules: this.#rules,
      detail: recorded,
      previousHash: previous?.hash ?? GENESIS,
    };
    const entry: Entry = { ...withoutHash, hash: digest(withoutHash) };
    this.#entries.push(entry);
    return entry;
  }

  /** Recompute the chain and report the first entry that does not hold. */
  verify(): VerifyResult {
    let previousHash = GENESIS;
    for (const [index, entry] of this.#entries.entries()) {
      if (entry.seq !== index) {
        return { ok: false, brokenAt: index, reason: `expected seq ${index}, found ${entry.seq}` };
      }
      if (entry.previousHash !== previousHash) {
        return { ok: false, brokenAt: index, reason: "does not follow the previous entry" };
      }
      // A record this version cannot read is not one it can vouch for either.
      if (entry.format !== EVIDENCE_FORMAT) {
        return {
          ok: false,
          brokenAt: index,
          reason: `record format ${entry.format} is not one this version can verify`,
        };
      }
      if (entry.alg !== HASH_ALGORITHM) {
        return {
          ok: false,
          brokenAt: index,
          reason: `hash algorithm ${entry.alg} is not one this version can verify`,
        };
      }
      const { hash, ...rest } = entry;
      if (digest(rest) !== hash) {
        return { ok: false, brokenAt: index, reason: "contents do not match the recorded hash" };
      }
      previousHash = hash;
    }
    return { ok: true };
  }

  toJSON(): readonly Entry[] {
    return this.entries;
  }

  static fromJSON(entries: readonly Entry[]): EvidenceLog {
    return new EvidenceLog({ entries });
  }

  /**
   * The export: one record per line, keys sorted, no whitespace — the same
   * bytes that were hashed, so a line can be checked where it lies. A line per
   * record also means the file appends, greps and splits with tools that have
   * never heard of this package.
   */
  toJSONL(): string {
    return this.#entries.map((entry) => canonical(entry) + "\n").join("");
  }

  /**
   * Read an export back. Blank lines are skipped; the first line that is not a
   * JSON object throws `UnreadableEvidence`. The chain is not checked here —
   * that is what `verify()` is for.
   */
  static fromJSONL(text: string): EvidenceLog {
    const entries: Entry[] = [];
    for (const [index, line] of text.split("\n").entries()) {
      if (line.trim() === "") continue;
      entries.push(readLine(line, index + 1));
    }
    return new EvidenceLog({ entries });
  }
}

/**
 * Record one disclosure decision: the inputs exactly as they were stated, what
 * the rules made of them, and the words that were shown.
 *
 * The disclosure is optional because a profile with open questions has none —
 * `disclose()` refuses to build one — and that is precisely the case worth
 * writing down: the assessment, the inputs, and the questions still owed.
 *
 * The record is written to be legible on its own. It repeats the article and
 * the summary of each obligation rather than only its id, keeps the reason for
 * every exemption and the text of every unanswered question, and names the
 * questions nobody answered — because the reader months from now will have the
 * file and not this code.
 */
export function recordDecision(
  log: EvidenceLog,
  profile: SystemProfile,
  disclosure?: Disclosure,
): Entry {
  const assessment = assess(profile);
  return log.append("assessment", {
    inputs: inputsOf(profile),
    applies: assessment.applies.map(({ obligation, note }) => ({
      obligation: obligation.id,
      article: obligation.article,
      measure: obligation.measure,
      summary: obligation.summary,
      ...(note === undefined ? {} : { note }),
    })),
    excluded: assessment.excluded.map(({ obligation, because }) => ({
      obligation: obligation.id,
      article: obligation.article,
      because,
    })),
    needsReview: assessment.needsReview.map(({ obligation, question }) => ({
      obligation: obligation.id,
      article: obligation.article,
      question,
    })),
    unmetByStatement: disclosure?.unmetByStatement,
    elements: disclosure?.elements,
    statement: disclosure?.statement,
    locale: disclosure?.locale,
  });
}
