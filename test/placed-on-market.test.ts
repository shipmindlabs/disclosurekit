import { test } from "node:test";
import assert from "node:assert/strict";

import { coverage } from "../src/coverage.ts";
import { disclose } from "../src/disclosure.ts";
import { EvidenceLog, recordDecision } from "../src/log.ts";
import { markContent, type Marker } from "../src/marker.ts";
import { DISCLOSURE_HEADER, withDisclosure } from "../src/middleware.ts";
import { assess, type SystemProfile } from "../src/policy.ts";

const DEADLINE = /2 December 2026/;

const synthetic: SystemProfile = { role: "provider", generatesSyntheticContent: true };
const placedEarly: SystemProfile = { ...synthetic, placedOnMarket: "2026-05-01" };

const handler = () => new Response("pixels", { headers: { "content-type": "image/png" } });

const appendedComment: Marker = {
  name: "appended-comment",
  mark: async (target) => ({
    marked: true,
    method: "text-comment",
    content: `${String(target.content)}\n<!-- artificially generated -->`,
  }),
};

// The day Article 50 starts to apply is already too late for the transition.
test("the deadline is recorded up to the day before Article 50 applied, and not on it", () => {
  const exported = (placedOnMarket: string) => {
    const log = new EvidenceLog();
    recordDecision(log, { ...synthetic, placedOnMarket });
    return log.toJSONL();
  };

  assert.match(exported("2024-02-29"), DEADLINE);
  assert.match(exported("2026-08-01"), DEADLINE);
  assert.doesNotMatch(exported("2026-08-02"), DEADLINE);
  assert.doesNotMatch(exported("2027-01-01"), DEADLINE);
});

for (const placedOnMarket of [
  "",
  "2026",
  "2026-8-2",
  "02.08.2026",
  "2026-02-30",
  "2025-02-29",
  "2026-13-01",
  "2026-00-10",
  "2026-05-00",
  "2026-05-01T00:00:00Z",
  " 2026-05-01",
  "2026-05-01\n",
  "Unknown",
]) {
  test(`${JSON.stringify(placedOnMarket)} is refused and leaves nothing in the log`, () => {
    const profile: SystemProfile = { ...synthetic, placedOnMarket };
    const log = new EvidenceLog();
    const refused = (error: unknown) => {
      assert.ok(error instanceof RangeError);
      assert.ok(error.message.includes(JSON.stringify(placedOnMarket)));
      return true;
    };

    assert.throws(() => withDisclosure(handler, profile, { log }), refused);
    assert.throws(() => recordDecision(log, profile), refused);
    assert.deepEqual(log.entries, []);
  });
}

// The date would be written into the record either way, so it has to be readable
// even where no duty in the profile turns on it.
test("an unreadable date is refused even when the marking duty is not owed", () => {
  assert.throws(() => assess({ role: "deployer", placedOnMarket: "last spring" }), RangeError);
  assert.throws(() => disclose({ role: "provider", placedOnMarket: "last spring" }), RangeError);
});

test("the record keeps the date as stated, and tells unknown from not stated", () => {
  const recorded = (profile: SystemProfile) => {
    const entry = recordDecision(new EvidenceLog(), profile);
    return (entry.detail.inputs as Record<string, unknown>).placedOnMarket;
  };

  assert.equal(recorded(placedEarly), "2026-05-01");
  assert.equal(recorded({ ...synthetic, placedOnMarket: "unknown" }), "unknown");
  assert.equal(recorded(synthetic), "not stated");
});

test("an unknown date opens no question and leaves the mark owed", () => {
  const log = new EvidenceLog();
  recordDecision(log, { ...synthetic, placedOnMarket: "unknown" });

  const report = coverage(log);
  assert.deepEqual(report.open, []);
  assert.deepEqual(report.gaps, [
    "Article 50(2) (art50-2): no record of content being marked",
  ]);
  assert.doesNotMatch(log.toJSONL(), DEADLINE);
});

// A later deadline is still a deadline: only a mark covers the duty.
test("the later deadline does not cover the mark, and a mark does", async () => {
  const log = new EvidenceLog();
  recordDecision(log, placedEarly);
  assert.deepEqual(coverage(log).gaps, [
    "Article 50(2) (art50-2): no record of content being marked",
  ]);

  await markContent(appendedComment, { content: "one", mediaType: "text/plain" }, log);

  const restored = EvidenceLog.fromJSONL(log.toJSONL());
  assert.equal(restored.verify().ok, true);
  assert.equal(coverage(restored).covered, true);
  assert.match(restored.toJSONL(), DEADLINE);
});

test("a system placed early still names the marking duty on every response", async () => {
  const log = new EvidenceLog();
  const response = await withDisclosure(handler, placedEarly, { log })(
    new Request("https://example.com/render"),
  );

  assert.equal(response.headers.get(DISCLOSURE_HEADER), "art50-2");
  assert.equal(await response.text(), "pixels");
  assert.equal(coverage(log).covered, false);
});

test("an exemption comes before the deadline, which then has nothing to move", () => {
  const log = new EvidenceLog();
  const entry = recordDecision(log, { ...placedEarly, assistiveEditingOnly: true });

  assert.deepEqual(entry.detail.applies, []);
  assert.deepEqual(
    (entry.detail.excluded as { obligation: string }[]).map((item) => item.obligation),
    ["art50-2"],
  );
  assert.doesNotMatch(log.toJSONL(), DEADLINE);
  assert.equal(coverage(log).covered, true);
});

test("an early date does not settle an exemption nobody has answered", () => {
  const log = new EvidenceLog();
  recordDecision(log, { ...placedEarly, assistiveEditingOnly: "unknown" });

  const report = coverage(log);
  assert.deepEqual(
    report.open.map((question) => question.obligation),
    ["art50-2"],
  );
  assert.deepEqual(report.obligations, []);
  assert.equal(report.covered, false);
  assert.doesNotMatch(log.toJSONL(), DEADLINE);
});

test("the deadline is noted on the marking duty and on no other", () => {
  const { applies } = assess({
    ...placedEarly,
    role: "both",
    interactsWithPeople: true,
    emotionRecognition: true,
    deepfake: true,
    publicInterestText: true,
  });

  assert.equal(applies.length, 5);
  assert.deepEqual(
    applies.filter((duty) => duty.note !== undefined).map((duty) => duty.obligation.id),
    ["art50-2"],
  );
});
