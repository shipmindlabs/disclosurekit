import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";

import { disclose } from "../src/disclosure.ts";
import {
  recordDecision,
  EvidenceLog,
  EVIDENCE_FORMAT,
  GENESIS,
  HASH_ALGORITHM,
  UnreadableEvidence,
  UnrecordableDetail,
  type Entry,
} from "../src/log.ts";
import { RULES_VERSION, type SystemProfile } from "../src/policy.ts";

const fixedClock = () => {
  let tick = 0;
  return () => new Date(Date.UTC(2026, 7, 16, 12, 0, tick++));
};

test("entries chain from the genesis anchor", () => {
  const log = new EvidenceLog({ now: fixedClock() });
  const first = log.append("assessment", { obligations: ["art50-1"] });
  const second = log.append("disclosure-shown", { path: "/chat" });

  assert.equal(first.seq, 0);
  assert.equal(first.previousHash, GENESIS);
  assert.equal(second.previousHash, first.hash);
  assert.equal(log.verify().ok, true);
});

test("an edited entry is detected, and the report names which one", () => {
  const log = new EvidenceLog({ now: fixedClock() });
  log.append("assessment", { obligations: ["art50-1"] });
  log.append("exemption-claimed", { because: "obvious from context" });
  log.append("disclosure-shown", { path: "/chat" });

  const tampered = structuredClone(log.entries) as Entry[];
  (tampered[1] as { detail: Record<string, unknown> }).detail = { because: "something else" };

  const result = EvidenceLog.fromJSON(tampered).verify();
  assert.equal(result.ok, false);
  assert.equal(result.ok === false && result.brokenAt, 1);
  assert.match(result.ok === false ? result.reason : "", /do not match the recorded hash/);
});

test("a removed entry breaks the chain", () => {
  const log = new EvidenceLog({ now: fixedClock() });
  log.append("assessment", {});
  log.append("exemption-claimed", { because: "obvious from context" });
  log.append("disclosure-shown", {});

  const without = [log.entries[0], log.entries[2]] as Entry[];
  const result = EvidenceLog.fromJSON(without).verify();
  assert.equal(result.ok, false);
  assert.equal(result.ok === false && result.brokenAt, 1);
});

// Hashing must not depend on how a caller happened to order its object keys.
test("key order does not change an entry's hash", () => {
  // Both clocks start at the same instant, so only the key order differs.
  const a = new EvidenceLog({ now: fixedClock() }).append("assessment", {
    obligations: ["art50-1"],
    role: "provider",
  });
  const b = new EvidenceLog({ now: fixedClock() }).append("assessment", {
    role: "provider",
    obligations: ["art50-1"],
  });
  assert.equal(a.hash, b.hash);
});

test("a log survives a round trip through JSON", () => {
  const log = new EvidenceLog({ now: fixedClock() });
  log.append("assessment", { obligations: ["art50-2"] });
  log.append("content-unmarked", { reason: "no marker configured" });

  const restored = EvidenceLog.fromJSON(JSON.parse(JSON.stringify(log)));
  assert.equal(restored.verify().ok, true);
  assert.deepEqual(restored.entries, log.entries);
});

test("an empty log verifies", () => {
  assert.equal(new EvidenceLog().verify().ok, true);
});

// A record has to say what it is, when it was made and which rules made it,
// without anyone having to know where it came from.
test("every entry names its format, its algorithm, its rules and its moment", () => {
  const entry = new EvidenceLog({ now: fixedClock() }).append("assessment", {});
  assert.equal(entry.format, EVIDENCE_FORMAT);
  assert.equal(entry.alg, HASH_ALGORITHM);
  assert.equal(entry.rules, RULES_VERSION);
  assert.equal(entry.at, "2026-08-16T12:00:00.000Z");
});

test("a log survives export to JSONL and back", () => {
  const log = new EvidenceLog({ now: fixedClock() });
  log.append("assessment", { obligations: ["art50-2"] });
  log.append("content-unmarked", { reason: "no marker configured" });

  const exported = log.toJSONL();
  assert.equal(exported.split("\n").filter((line) => line !== "").length, 2);

  const restored = EvidenceLog.fromJSONL(exported);
  assert.equal(restored.verify().ok, true);
  assert.deepEqual(restored.entries, log.entries);
});

// A Date used to be hashed as {} and written to the file as a string, so the
// record was never the bytes a reader would check.
test("a Date in detail is recorded as the string JSON writes, and still verifies", () => {
  const log = new EvidenceLog({ now: fixedClock() });
  const entry = log.append("disclosure-shown", {
    path: "/chat",
    shownAt: new Date(Date.UTC(2026, 7, 2, 9, 30, 0)),
    shown: [{ at: new Date(Date.UTC(2026, 7, 2, 9, 31, 0)) }],
  });

  assert.equal(entry.detail.shownAt, "2026-08-02T09:30:00.000Z");
  assert.deepEqual(entry.detail.shown, [{ at: "2026-08-02T09:31:00.000Z" }]);

  const line = log.toJSONL().split("\n")[0];
  const { hash, ...body } = JSON.parse(line) as Entry;
  assert.equal(hash, entry.hash);
  assert.equal((body.detail as Record<string, unknown>).shownAt, "2026-08-02T09:30:00.000Z");
  assert.equal(EvidenceLog.fromJSONL(log.toJSONL()).verify().ok, true);
  assert.equal(EvidenceLog.fromJSON(JSON.parse(JSON.stringify(log))).verify().ok, true);
});

// Dropping or rewriting a value quietly would make the hash a promise about
// something nobody can read back, so the call fails instead.
test("a value JSON cannot carry is refused rather than hashed as something else", () => {
  const log = new EvidenceLog({ now: fixedClock() });

  assert.throws(() => log.append("assessment", { seen: new Map([["a", 1]]) }), UnrecordableDetail);
  assert.throws(() => log.append("assessment", { count: Number.NaN }), UnrecordableDetail);
  assert.throws(() => log.append("assessment", { size: 10n }), UnrecordableDetail);
  assert.throws(
    () => log.append("assessment", { applies: [{ note: () => "later" }] }),
    (error: unknown) => {
      assert.ok(error instanceof UnrecordableDetail);
      assert.equal(error.path, "detail.applies[0].note");
      return true;
    },
  );

  // A refused detail leaves no entry behind, so the chain is untouched.
  assert.deepEqual(log.entries, []);
  assert.equal(log.verify().ok, true);
});

test("a key with no value is dropped, exactly as JSON drops it", () => {
  const a = new EvidenceLog({ now: fixedClock() }).append("assessment", {
    statement: "This face is AI-generated.",
    locale: undefined,
  });
  const b = new EvidenceLog({ now: fixedClock() }).append("assessment", {
    statement: "This face is AI-generated.",
  });
  assert.equal(a.hash, b.hash);
  assert.ok(!("locale" in a.detail));
});

// The point of the whole file: months from now the reader has the lines and a
// SHA-256 and nothing else. This test is that reader — it re-implements the
// documented recipe instead of calling verify().
test("an exported record checks out against a plain sha256, without this library", () => {
  const sortedJSON = (value: unknown): string =>
    JSON.stringify(value, (_key, item: unknown) =>
      item !== null && typeof item === "object" && !Array.isArray(item)
        ? Object.fromEntries(
            Object.entries(item as Record<string, unknown>).sort(([a], [b]) => (a < b ? -1 : 1)),
          )
        : item,
    );

  const profile: SystemProfile = { role: "deployer", deepfake: true };
  const log = new EvidenceLog({ now: fixedClock() });
  // Non-ASCII wording on purpose: the bytes that were hashed are the bytes in
  // the file, escapes and all.
  recordDecision(
    log,
    profile,
    disclose(profile, {
      text: { "artificial-content": "Ce visage a été généré par une IA." },
      locale: "fr",
    }),
  );
  log.append("disclosure-shown", { path: "/chat", shownAt: new Date(Date.UTC(2026, 7, 2, 9, 30)) });

  let previousHash = GENESIS;
  for (const line of log.toJSONL().split("\n").filter((l) => l !== "")) {
    const { hash, ...body } = JSON.parse(line) as Entry;
    assert.equal(createHash("sha256").update(sortedJSON(body), "utf8").digest("hex"), hash);
    assert.equal(body.previousHash, previousHash);
    previousHash = hash;
  }
});

// The export is not a rendering of the record, it is the record: the bytes in
// the file are the bytes that were hashed. A \u escape would still parse back
// to the same string, but it would be a different line, and the digest a reader
// computes over the line they have would no longer match the one it carries.
test("the export is the hashed bytes, non-ASCII wording intact", () => {
  const statement = "Ce visage a été généré par une IA 🎭.";
  const profile: SystemProfile = { role: "deployer", deepfake: true };
  const log = new EvidenceLog({ now: fixedClock() });
  // No locale is given, so the detail carries an undefined value that has to be
  // dropped rather than written as null.
  recordDecision(log, profile, disclose(profile, { text: { "artificial-content": statement } }));
  log.append("disclosure-shown", { path: "/galerie", statement });

  const exported = log.toJSONL();
  const lines = exported.split("\n").filter((line) => line !== "");
  assert.equal(lines.length, 2);

  // Raw UTF-8: the diacritics and the emoji stand in the file as written.
  assert.ok(exported.includes(statement));
  assert.ok(!exported.includes("\\u"));

  for (const line of lines) {
    const record = JSON.parse(line) as Entry;
    assert.deepEqual(Object.keys(record), [...Object.keys(record)].sort());
    assert.deepEqual(Object.keys(record.detail), [...Object.keys(record.detail)].sort());

    // Take the hash member back out of the line and what is left is exactly
    // what was digested — no re-serialisation involved.
    const member = `,"hash":"${record.hash}"`;
    assert.ok(line.includes(member));
    assert.equal(
      createHash("sha256").update(line.replace(member, ""), "utf8").digest("hex"),
      record.hash,
    );
  }

  const decision = JSON.parse(lines[0]) as Entry;
  assert.equal(decision.detail.statement, statement);
  assert.ok(!("locale" in decision.detail));
  assert.ok(!lines[0].includes("locale"));

  const restored = EvidenceLog.fromJSONL(exported);
  assert.equal(restored.verify().ok, true);
  assert.equal(restored.toJSONL(), exported);

  // One byte of one line, and the report says which line.
  const tampered = [lines[0], lines[1].replace("/galerie", "/galeria")]
    .map((line) => line + "\n")
    .join("");
  const reread = EvidenceLog.fromJSONL(tampered);
  const result = reread.verify();
  assert.equal(result.ok, false);
  assert.equal(result.ok === false && result.brokenAt, 1);
  assert.equal(reread.entries[1].seq, 1);
  assert.match(result.ok === false ? result.reason : "", /do not match the recorded hash/);
});

test("the wording that was shown is kept with the decision", () => {
  const profile: SystemProfile = { role: "deployer", deepfake: true };
  const log = new EvidenceLog({ now: fixedClock() });
  const entry = recordDecision(
    log,
    profile,
    disclose(profile, {
      text: { "artificial-content": "This face is AI-generated." },
      locale: "en-GB",
    }),
  );

  assert.equal(entry.detail.statement, "This face is AI-generated.");
  assert.equal(entry.detail.locale, "en-GB");
  assert.deepEqual(entry.detail.elements, ["artificial-content"]);
});

test("the record keeps the inputs as stated, questions nobody answered included", () => {
  const profile: SystemProfile = {
    role: "deployer",
    deepfake: true,
    emotionRecognition: false,
    artisticOrSatirical: "unknown",
  };
  const log = new EvidenceLog({ now: fixedClock() });
  // There is no notice to record here — disclose() refuses one while a question
  // is open — and the open question is exactly what the file has to carry.
  const entry = recordDecision(log, profile);

  const inputs = entry.detail.inputs as Record<string, unknown>;
  assert.equal(inputs.deepfake, true);
  assert.equal(inputs.emotionRecognition, false);
  assert.equal(inputs.artisticOrSatirical, "unknown");
  // Never answered is not the same claim as answered "no".
  assert.equal(inputs.publicInterestText, "not stated");

  assert.deepEqual(
    (entry.detail.applies as { obligation: string }[]).map((a) => a.obligation),
    ["art50-4-deepfake"],
  );
  assert.match(
    (entry.detail.needsReview as { question: string }[])[0].question,
    /manner of disclosure but not the duty/,
  );
  assert.equal(entry.detail.statement, undefined);
});

test("an exemption is kept with the reason that was claimed for it", () => {
  const profile: SystemProfile = {
    role: "provider",
    interactsWithPeople: true,
    obviousFromContext: true,
  };
  const log = new EvidenceLog({ now: fixedClock() });
  const entry = recordDecision(log, profile, disclose(profile));

  const excluded = entry.detail.excluded as { obligation: string; because: string }[];
  assert.deepEqual(
    excluded.map((e) => e.obligation),
    ["art50-1"],
  );
  assert.match(excluded[0].because, /reasonably well-informed/);
});

// A file this version cannot read is not a file it can vouch for.
test("a record in an unknown format is not silently accepted", () => {
  const log = new EvidenceLog({ now: fixedClock() });
  log.append("assessment", {});

  const foreign = structuredClone(log.entries) as Entry[];
  (foreign[0] as { format: string }).format = "something-else/9";

  const result = EvidenceLog.fromJSON(foreign).verify();
  assert.equal(result.ok, false);
  assert.match(result.ok === false ? result.reason : "", /format/);
});

test("a log can be stamped with the rules a past decision was made under", () => {
  const log = new EvidenceLog({ now: fixedClock(), rules: "eu-ai-act-article-50@0" });
  assert.equal(log.append("assessment", {}).rules, "eu-ai-act-article-50@0");
  assert.equal(log.verify().ok, true);
});

// A refusal is only useful if it says where to look, so each shape JSON would
// rewrite is checked for the path it is reported at.
test("a value JSON would rewrite is named by the place it sat in", () => {
  const log = new EvidenceLog({ now: fixedClock() });

  assert.throws(
    () => log.append("assessment", { shown: [{ seen: new Set(["art50-1"]) }] }),
    (error: unknown) => {
      assert.ok(error instanceof UnrecordableDetail);
      assert.equal(error.path, "detail.shown[0].seen");
      assert.match(error.message, /a Set object/);
      return true;
    },
  );

  class Timestamped {
    at = "2026-08-16T12:00:00.000Z";
  }
  assert.throws(
    () => log.append("disclosure-shown", { shown: new Timestamped() }),
    (error: unknown) => {
      assert.ok(error instanceof UnrecordableDetail);
      assert.equal(error.path, "detail.shown");
      assert.match(error.message, /a Timestamped object/);
      return true;
    },
  );

  const detail: Record<string, unknown> = { path: "/chat" };
  detail.self = detail;
  assert.throws(
    () => log.append("disclosure-shown", detail),
    (error: unknown) => {
      assert.ok(error instanceof UnrecordableDetail);
      assert.equal(error.path, "detail.self");
      assert.match(error.message, /circular reference/);
      return true;
    },
  );

  assert.throws(
    () => log.append("assessment", { count: Number.POSITIVE_INFINITY }),
    (error: unknown) => {
      assert.ok(error instanceof UnrecordableDetail);
      assert.match(error.message, /Infinity/);
      return true;
    },
  );
  assert.throws(() => log.append("assessment", { id: Symbol("art50-1") }), UnrecordableDetail);

  assert.deepEqual(log.entries, []);
  assert.equal(log.verify().ok, true);
});

// The detail is reduced before anything else happens, so a refused call costs
// neither a sequence number nor an instant from the clock.
test("a refused detail does not consume a sequence number or a timestamp", () => {
  const log = new EvidenceLog({ now: fixedClock() });
  const first = log.append("assessment", { obligations: ["art50-1"] });
  assert.throws(() => log.append("disclosure-shown", { at: 10n }), UnrecordableDetail);

  const second = log.append("disclosure-shown", { path: "/chat" });
  assert.equal(second.seq, 1);
  assert.equal(second.previousHash, first.hash);
  assert.equal(second.at, "2026-08-16T12:00:01.000Z");
  assert.equal(log.verify().ok, true);
});

test("toJSON is honoured where JSON honours it, and what it returns is checked too", () => {
  const log = new EvidenceLog({ now: fixedClock() });
  const entry = log.append("disclosure-shown", {
    window: { toJSON: () => ({ from: "2026-08-02", to: "2026-08-16" }) },
  });
  assert.deepEqual(entry.detail.window, { from: "2026-08-02", to: "2026-08-16" });

  assert.throws(
    () => log.append("disclosure-shown", { shownAt: { toJSON: () => Number.NaN } }),
    (error: unknown) => {
      assert.ok(error instanceof UnrecordableDetail);
      assert.equal(error.path, "detail.shownAt");
      return true;
    },
  );
  assert.equal(log.verify().ok, true);
});

test("null is a value JSON carries, and it is kept as one", () => {
  const log = new EvidenceLog({ now: fixedClock() });
  const entry = log.append("content-unmarked", { marker: "unmarked", hash: null });

  assert.equal(entry.detail.hash, null);
  assert.ok("hash" in entry.detail);
  assert.match(log.toJSONL(), /"hash":null/);
  assert.equal(EvidenceLog.fromJSONL(log.toJSONL()).verify().ok, true);
});

test("an object with no prototype is recorded as the object JSON would write", () => {
  const bare = Object.create(null) as Record<string, unknown>;
  bare.locale = "fr";

  const log = new EvidenceLog({ now: fixedClock() });
  const entry = log.append("disclosure-shown", { shown: bare });
  assert.deepEqual(entry.detail.shown, { locale: "fr" });
  assert.equal(log.verify().ok, true);
});

test("an empty detail is an empty object, not a missing one", () => {
  const log = new EvidenceLog({ now: fixedClock() });
  const entry = log.append("exemption-claimed");

  assert.deepEqual(entry.detail, {});
  assert.ok(log.toJSONL().includes('"detail":{}'));
  assert.equal(log.verify().ok, true);
});

// Stamping a log with an older reading of the article has to change the record,
// not just a field beside it.
test("the rules a decision was made under are inside the hash", () => {
  const current = new EvidenceLog({ now: fixedClock() }).append("assessment", {});
  const older = new EvidenceLog({
    now: fixedClock(),
    rules: "eu-ai-act-article-50@0",
  }).append("assessment", {});

  assert.equal(current.at, older.at);
  assert.notEqual(current.hash, older.hash);
});

test("a hash algorithm this version cannot compute is not vouched for", () => {
  const log = new EvidenceLog({ now: fixedClock() });
  log.append("assessment", {});

  const foreign = structuredClone(log.entries) as Entry[];
  (foreign[0] as { alg: string }).alg = "sha1";

  const result = EvidenceLog.fromJSON(foreign).verify();
  assert.equal(result.ok, false);
  assert.equal(result.ok === false && result.brokenAt, 0);
  assert.match(result.ok === false ? result.reason : "", /hash algorithm sha1/);
});

test("reordered entries are caught by their own sequence numbers", () => {
  const log = new EvidenceLog({ now: fixedClock() });
  log.append("assessment", { obligations: ["art50-1"] });
  log.append("disclosure-shown", { path: "/chat" });

  const swapped = [log.entries[1], log.entries[0]] as Entry[];
  const result = EvidenceLog.fromJSON(swapped).verify();
  assert.equal(result.ok, false);
  assert.equal(result.ok === false && result.brokenAt, 0);
  assert.match(result.ok === false ? result.reason : "", /expected seq 0, found 1/);
});

test("an empty export is an empty file, and blank lines in one are not records", () => {
  assert.equal(new EvidenceLog().toJSONL(), "");
  assert.deepEqual(EvidenceLog.fromJSONL("").entries, []);
  assert.equal(EvidenceLog.fromJSONL("\n  \n").verify().ok, true);

  const log = new EvidenceLog({ now: fixedClock() });
  log.append("assessment", {});
  log.append("disclosure-shown", { path: "/chat" });

  const padded = log
    .toJSONL()
    .split("\n")
    .filter((line) => line !== "")
    .map((line) => `${line}\n\n`)
    .join("");
  const restored = EvidenceLog.fromJSONL(padded);
  assert.deepEqual(restored.entries, log.entries);
  assert.equal(restored.verify().ok, true);
});

// A process that died mid-write leaves exactly this file behind.
test("a last line cut off mid-write is refused by its number", () => {
  const log = new EvidenceLog({ now: fixedClock() });
  log.append("assessment", { obligations: ["art50-1"] });
  log.append("disclosure-shown", { path: "/chat" });
  log.append("disclosure-shown", { path: "/chat/stream" });

  assert.throws(
    () => EvidenceLog.fromJSONL(log.toJSONL().slice(0, -4)),
    (error: unknown) => {
      assert.ok(error instanceof UnreadableEvidence);
      assert.equal(error.name, "UnreadableEvidence");
      assert.equal(error.line, 3);
      assert.match(error.message, /line 3 is not JSON/);
      return true;
    },
  );
});

test("a line that is JSON but not an object is refused by its number", () => {
  const log = new EvidenceLog({ now: fixedClock() });
  log.append("assessment", {});

  for (const line of ["[1,2]", "null", "42", '"a string"']) {
    assert.throws(
      () => EvidenceLog.fromJSONL(`${log.toJSONL()}${line}\n`),
      (error: unknown) => {
        assert.ok(error instanceof UnreadableEvidence);
        assert.equal(error.line, 2);
        assert.match(error.message, /line 2 is JSON but not an object/);
        return true;
      },
    );
  }
});

// The number has to be the one an editor shows, and the first damaged line is
// the one reported.
test("blank lines count towards the number of a refused line", () => {
  const log = new EvidenceLog({ now: fixedClock() });
  log.append("assessment", {});

  assert.throws(
    () => EvidenceLog.fromJSONL(`\n${log.toJSONL()}\n[1,2]\n{"seq":\n`),
    (error: unknown) => {
      assert.ok(error instanceof UnreadableEvidence);
      assert.equal(error.line, 4);
      assert.match(error.message, /not an object/);
      return true;
    },
  );
});

test("a blank line between records still loads and verifies", () => {
  const log = new EvidenceLog({ now: fixedClock() });
  log.append("assessment", {});
  log.append("disclosure-shown", { path: "/chat" });

  const [first, second] = log.toJSONL().split("\n");
  const restored = EvidenceLog.fromJSONL(`${first}\n\n${second}\n`);
  assert.deepEqual(restored.entries, log.entries);
  assert.equal(restored.verify().ok, true);
});

test("a restored log is a snapshot, not a view of the one it came from", () => {
  const log = new EvidenceLog({ now: fixedClock() });
  log.append("assessment", {});
  const snapshot = EvidenceLog.fromJSON(log.entries);
  log.append("disclosure-shown", { path: "/chat" });

  assert.equal(snapshot.entries.length, 1);
  assert.equal(log.entries.length, 2);
  assert.equal(snapshot.verify().ok, true);
});

// A decision recorded without a notice has no empty notice either: the keys are
// absent from the line rather than written as null.
test("a decision with no disclosure writes none of the notice keys", () => {
  const profile: SystemProfile = { role: "provider", interactsWithPeople: true };
  const log = new EvidenceLog({ now: fixedClock() });
  const entry = recordDecision(log, profile);

  for (const key of ["statement", "locale", "elements", "unmetByStatement"]) {
    assert.ok(!(key in entry.detail), `${key} should be absent`);
  }

  const [line] = log.toJSONL().split("\n");
  assert.ok(!line.includes('"statement"'));
  assert.ok(!line.includes("unmetByStatement"));
  assert.equal(log.verify().ok, true);
});
