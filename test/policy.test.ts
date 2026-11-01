import { test } from "node:test";
import assert from "node:assert/strict";

import { assess, measures, type SystemProfile } from "../src/policy.ts";

const ids = (list: readonly { obligation: { id: string } }[]) => list.map((a) => a.obligation.id);

test("a chatbot has to say it is a chatbot", () => {
  const result = assess({ role: "provider", interactsWithPeople: true });
  assert.deepEqual(ids(result.applies), ["art50-1"]);
  assert.deepEqual(measures(result), ["inform-before-interaction"]);
});

test("an obligation addressed to the other role is not yours to hold or to be exempt from", () => {
  // Article 50(1) binds the provider; a deployer of someone else's chatbot does
  // not answer for it, so it appears in neither list.
  const deployer = assess({ role: "deployer", interactsWithPeople: true });
  assert.deepEqual(ids(deployer.applies), []);
  assert.deepEqual(ids(deployer.excluded), []);

  const both = assess({ role: "both", interactsWithPeople: true });
  assert.deepEqual(ids(both.applies), ["art50-1"]);
});

test("an exemption is recorded with its reason rather than silently dropping the duty", () => {
  const result = assess({
    role: "provider",
    interactsWithPeople: true,
    obviousFromContext: true,
  });
  assert.deepEqual(ids(result.applies), []);
  assert.equal(result.excluded.length, 1);
  assert.match(result.excluded[0].because, /reasonably well-informed/);
});

// The mistake that would matter most: an artistic deepfake still has to be
// disclosed. The article changes the manner, not the duty.
test("an artistic deepfake keeps the duty and gains a note about the manner", () => {
  const result = assess({ role: "deployer", deepfake: true, artisticOrSatirical: true });
  assert.deepEqual(ids(result.applies), ["art50-4-deepfake"]);
  assert.deepEqual(ids(result.excluded), []);
  assert.match(result.applies[0].note ?? "", /does not hamper the display or enjoyment/);
});

test("editorial responsibility exempts public-interest text, and nothing else does", () => {
  const reviewed = assess({
    role: "deployer",
    publicInterestText: true,
    humanEditorialReview: true,
  });
  assert.deepEqual(ids(reviewed.applies), []);
  assert.deepEqual(ids(reviewed.excluded), ["art50-4-text"]);

  const unreviewed = assess({ role: "deployer", publicInterestText: true });
  assert.deepEqual(ids(unreviewed.applies), ["art50-4-text"]);
});

test("the law-enforcement carve-out reaches several obligations at once", () => {
  const profile: SystemProfile = {
    role: "both",
    interactsWithPeople: true,
    generatesSyntheticContent: true,
    emotionRecognition: true,
    lawEnforcementAuthorised: true,
  };
  const result = assess(profile);
  assert.deepEqual(ids(result.applies), []);
  assert.deepEqual(ids(result.excluded).sort(), ["art50-1", "art50-2", "art50-3"]);
  for (const exclusion of result.excluded) {
    assert.match(exclusion.because, /criminal offences/);
  }
});

test("a system that triggers nothing produces no obligations and no noise", () => {
  const result = assess({ role: "both" });
  assert.deepEqual(ids(result.applies), []);
  assert.deepEqual(ids(result.excluded), []);
  assert.deepEqual(ids(result.needsReview), []);
  assert.deepEqual(measures(result), []);
});

test("a system can carry several obligations at once", () => {
  const result = assess({
    role: "both",
    interactsWithPeople: true,
    generatesSyntheticContent: true,
    deepfake: true,
  });
  assert.deepEqual(ids(result.applies).sort(), ["art50-1", "art50-2", "art50-4-deepfake"]);
  assert.deepEqual([...measures(result)].sort(), [
    "disclose-artificial-content",
    "inform-before-interaction",
    "mark-machine-readable",
  ]);
});

test("an unanswered trigger is a question, not a no", () => {
  const result = assess({ role: "provider", interactsWithPeople: "unknown" });
  assert.deepEqual(ids(result.applies), []);
  assert.deepEqual(ids(result.excluded), []);
  assert.deepEqual(ids(result.needsReview), ["art50-1"]);
  assert.match(result.needsReview[0].question, /interacts directly with natural persons/);
});

test("an omitted field is a no and raises nothing to review", () => {
  const result = assess({ role: "both", interactsWithPeople: false });
  assert.deepEqual(ids(result.applies), []);
  assert.deepEqual(ids(result.needsReview), []);
});

test("a question about someone else's duty is not yours to answer either", () => {
  const result = assess({ role: "deployer", interactsWithPeople: "unknown" });
  assert.deepEqual(ids(result.applies), []);
  assert.deepEqual(ids(result.excluded), []);
  assert.deepEqual(ids(result.needsReview), []);
});

test("an unanswered exemption suspends the duty instead of granting or denying it", () => {
  const result = assess({
    role: "provider",
    generatesSyntheticContent: true,
    assistiveEditingOnly: "unknown",
  });
  assert.deepEqual(ids(result.applies), []);
  assert.deepEqual(ids(result.excluded), []);
  assert.deepEqual(ids(result.needsReview), ["art50-2"]);
  assert.match(result.needsReview[0].question, /assistive standard editing/);
});

test("one yes settles a trigger its other half left open", () => {
  const settled = assess({
    role: "deployer",
    emotionRecognition: true,
    biometricCategorisation: "unknown",
  });
  assert.deepEqual(ids(settled.applies), ["art50-3"]);
  assert.deepEqual(ids(settled.needsReview), []);

  const open = assess({
    role: "deployer",
    emotionRecognition: false,
    biometricCategorisation: "unknown",
  });
  assert.deepEqual(ids(open.applies), []);
  assert.deepEqual(ids(open.needsReview), ["art50-3"]);
});

// The duty to disclose a deep fake never depends on the answer, so an
// unanswered artistic claim leaves only the manner open.
test("an unanswered artistic claim keeps the deepfake duty and asks about the manner", () => {
  const result = assess({ role: "deployer", deepfake: true, artisticOrSatirical: "unknown" });
  assert.deepEqual(ids(result.applies), ["art50-4-deepfake"]);
  assert.equal(result.applies[0].note, undefined);
  assert.deepEqual(ids(result.needsReview), ["art50-4-deepfake"]);
  assert.match(result.needsReview[0].question, /manner of disclosure but not the duty/);
});

test("an unanswered law-enforcement claim reaches every obligation it could exempt", () => {
  const result = assess({
    role: "both",
    interactsWithPeople: true,
    generatesSyntheticContent: true,
    emotionRecognition: true,
    lawEnforcementAuthorised: "unknown",
  });
  assert.deepEqual(ids(result.applies), []);
  assert.deepEqual(ids(result.excluded), []);
  assert.deepEqual(ids(result.needsReview).sort(), ["art50-1", "art50-2", "art50-3"]);
});

// The date moves the deadline for the mark. It never moves the duty, so it can
// only ever add a note to an applied obligation.
test("a system on the market before the article applied carries the 111(4) deadline", () => {
  const result = assess({
    role: "provider",
    generatesSyntheticContent: true,
    placedOnMarket: "2026-05-01",
  });
  assert.deepEqual(ids(result.applies), ["art50-2"]);
  assert.deepEqual(ids(result.needsReview), []);
  assert.match(result.applies[0].note ?? "", /111\(4\)/);
  assert.match(result.applies[0].note ?? "", /2 December 2026/);
});

test("a later date, an unknown and an omitted field leave the duty without a note", () => {
  for (const placedOnMarket of ["2026-08-02", "2027-01-15", "unknown", undefined]) {
    const result = assess({ role: "provider", generatesSyntheticContent: true, placedOnMarket });
    assert.deepEqual(ids(result.applies), ["art50-2"]);
    assert.equal(result.applies[0].note, undefined);
    assert.deepEqual(ids(result.needsReview), []);
  }
});

// A string nobody can read as a date is not an unanswered question: there is no
// duty waiting on it, only a field that has to be fixed.
test("a string that is not a calendar date is refused, and the field is named", () => {
  assert.throws(
    () =>
      assess({
        role: "provider",
        generatesSyntheticContent: true,
        placedOnMarket: "2026-02-30",
      }),
    (error: unknown) => {
      assert.ok(error instanceof RangeError);
      assert.match(error.message, /placedOnMarket/);
      return true;
    },
  );

  assert.throws(
    () => assess({ role: "provider", placedOnMarket: "last spring" }),
    (error: unknown) => {
      assert.ok(error instanceof RangeError);
      assert.match(error.message, /placedOnMarket/);
      return true;
    },
  );
});

test("an exemption still comes before the deadline note", () => {
  const result = assess({
    role: "provider",
    generatesSyntheticContent: true,
    placedOnMarket: "2026-05-01",
    lawEnforcementAuthorised: true,
  });
  assert.deepEqual(ids(result.applies), []);
  assert.deepEqual(ids(result.excluded), ["art50-2"]);
});
