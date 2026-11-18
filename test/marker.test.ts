import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";

import { EvidenceLog } from "../src/log.ts";
import {
  markContent,
  UnmarkedContent,
  type Marker,
  type MarkResult,
  type MarkTarget,
} from "../src/marker.ts";

const fixedClock = () => {
  let tick = 0;
  return () => new Date(Date.UTC(2026, 7, 16, 12, 0, tick++));
};

const sha256 = (content: Uint8Array | string): string => {
  const hash = createHash("sha256");
  if (typeof content === "string") {
    hash.update(content, "utf8");
  } else {
    hash.update(content);
  }
  return hash.digest("hex");
};

/** A fake that really does write something into the content. */
class AppendedComment implements Marker {
  readonly name = "appended-comment";

  async mark(target: MarkTarget): Promise<MarkResult> {
    return {
      marked: true,
      method: "text-comment",
      content: `${String(target.content)}\n<!-- artificially generated -->`,
    };
  }
}

/** The dangerous fake: it reports a signature and changes nothing. */
class PretendSigner implements Marker {
  readonly name = "pretend-signer";

  async mark(target: MarkTarget): Promise<MarkResult> {
    return { marked: true, method: "c2pa", content: target.content, detail: "signed" };
  }
}

/** A marker that writes into bytes rather than into text. */
class EmbeddedChunk implements Marker {
  readonly name = "embedded-chunk";

  async mark(target: MarkTarget): Promise<MarkResult> {
    return {
      marked: true,
      method: "c2pa",
      content: new Uint8Array([...(target.content as Uint8Array), 0x63, 0x32, 0x70, 0x61]),
    };
  }
}

/** Claims a mark and hands the same content back in a different wrapper. */
class ReEncoder implements Marker {
  readonly name = "re-encoder";

  async mark(target: MarkTarget): Promise<MarkResult> {
    return {
      marked: true,
      method: "c2pa",
      content: new TextEncoder().encode(String(target.content)),
    };
  }
}

/** Reports no mark, and does not say why. */
class SilentFailure implements Marker {
  readonly name = "silent";

  async mark(target: MarkTarget): Promise<MarkResult> {
    return { marked: false, method: "none", content: target.content };
  }
}

/** The marker whose signing service is down. */
class BrokenMarker implements Marker {
  readonly name = "broken";

  async mark(): Promise<MarkResult> {
    throw new Error("signing service unreachable");
  }
}

test("a real mark reaches the log with its method and a digest of what went out", async () => {
  const log = new EvidenceLog({ now: fixedClock() });
  const result = await markContent(
    new AppendedComment(),
    { content: "A poem about the sea.", mediaType: "text/plain" },
    log,
  );

  assert.equal(result.marked, true);
  assert.match(String(result.content), /artificially generated/);

  const [entry] = log.entries;
  assert.equal(entry.kind, "content-marked");
  assert.equal(entry.detail.marker, "appended-comment");
  assert.equal(entry.detail.method, "text-comment");
  assert.equal(entry.detail.mediaType, "text/plain");
  assert.equal(entry.detail.hash, sha256(result.content));
  assert.notEqual(entry.detail.hash, sha256("A poem about the sea."));
  assert.equal(log.verify().ok, true);
});

// The claim is not the evidence. A marker that changed no byte embedded no
// mark, and a log that took its word for it would be worse than no log.
test("a marker that claims a mark and changes nothing is recorded as unmarked", async () => {
  const log = new EvidenceLog({ now: fixedClock() });
  const pixels = new Uint8Array([0x89, 0x50, 0x4e, 0x47]);
  const result = await markContent(
    new PretendSigner(),
    { content: pixels, mediaType: "image/png" },
    log,
  );

  assert.equal(result.marked, false);
  assert.equal(result.content, pixels);
  assert.match(result.detail ?? "", /no byte differs from the input/);

  assert.deepEqual(
    log.entries.map((entry) => entry.kind),
    ["content-unmarked"],
  );
  const [entry] = log.entries;
  assert.equal(entry.detail.marker, "pretend-signer");
  assert.equal(entry.detail.method, "c2pa");
  assert.equal(entry.detail.mediaType, "image/png");
  assert.match(String(entry.detail.reason), /reported a mark by c2pa/);
  assert.match(String(entry.detail.reason), /nothing was marked/);
  assert.equal(entry.detail.hash, undefined);
  assert.equal(log.verify().ok, true);
});

test("the default marker writes the gap it leaves, with the article behind it", async () => {
  const log = new EvidenceLog({ now: fixedClock() });
  const result = await markContent(
    new UnmarkedContent(),
    { content: "generated text", mediaType: "text/plain" },
    log,
  );

  assert.equal(result.marked, false);
  assert.equal(result.content, "generated text");

  const [entry] = log.entries;
  assert.equal(entry.kind, "content-unmarked");
  assert.equal(entry.detail.marker, "unmarked");
  assert.equal(entry.detail.method, "none");
  assert.match(String(entry.detail.reason), /not met by this deployment/);
});

test("marker records chain with the rest of the evidence and survive the export", async () => {
  const log = new EvidenceLog({ now: fixedClock() });
  log.append("assessment", { obligations: ["art50-2"] });
  await markContent(new AppendedComment(), { content: "One", mediaType: "text/plain" }, log);
  await markContent(new PretendSigner(), { content: "Two", mediaType: "text/plain" }, log);

  assert.deepEqual(
    log.entries.map((entry) => entry.kind),
    ["assessment", "content-marked", "content-unmarked"],
  );
  assert.equal(EvidenceLog.fromJSONL(log.toJSONL()).verify().ok, true);
});

test("a mark in bytes is digested as the bytes that went out", async () => {
  const log = new EvidenceLog({ now: fixedClock() });
  const pixels = new Uint8Array([0x89, 0x50, 0x4e, 0x47]);
  const result = await markContent(
    new EmbeddedChunk(),
    { content: pixels, mediaType: "image/png" },
    log,
  );

  assert.equal(result.marked, true);
  assert.equal((result.content as Uint8Array).length, 8);

  const [entry] = log.entries;
  assert.equal(entry.kind, "content-marked");
  assert.equal(entry.detail.hash, sha256(result.content));
  assert.notEqual(entry.detail.hash, sha256(pixels));
  assert.equal(entry.detail.reason, undefined);
  assert.equal(log.verify().ok, true);
});

// The check is over bytes, so content that only changed representation changed
// nothing: a string and its UTF-8 encoding are the same content, and a marker
// that hands one back for the other has still marked nothing.
test("content handed back re-encoded rather than marked is recorded as unmarked", async () => {
  const log = new EvidenceLog({ now: fixedClock() });
  const text = "A poem about the sea.";
  const result = await markContent(new ReEncoder(), { content: text, mediaType: "text/plain" }, log);

  assert.equal(result.marked, false);
  assert.equal(result.content, text);
  assert.match(result.detail ?? "", /no byte differs from the input/);

  const [entry] = log.entries;
  assert.equal(entry.kind, "content-unmarked");
  assert.equal(entry.detail.marker, "re-encoder");
  assert.equal(log.verify().ok, true);
});

test("a marker that reports no mark and gives no reason is recorded saying so", async () => {
  const log = new EvidenceLog({ now: fixedClock() });
  const result = await markContent(
    new SilentFailure(),
    { content: "generated text", mediaType: "text/plain" },
    log,
  );

  assert.equal(result.marked, false);

  const [entry] = log.entries;
  assert.equal(entry.kind, "content-unmarked");
  assert.equal(entry.detail.marker, "silent");
  assert.equal(entry.detail.reason, "the marker reported no mark and gave no reason");
  assert.equal(log.verify().ok, true);
});

// A marker that threw marked nothing, and a record for a run that never
// finished would be a line about something that did not happen.
test("a marker that throws leaves the log untouched", async () => {
  const log = new EvidenceLog({ now: fixedClock() });

  await assert.rejects(
    () => markContent(new BrokenMarker(), { content: "generated text", mediaType: "text/plain" }, log),
    /signing service unreachable/,
  );

  assert.deepEqual(log.entries, []);
  assert.equal(log.verify().ok, true);
});

// The record has to prove which content went out without becoming a copy of it:
// the digest is recomputable from the content, the content is not in the file.
test("the record keeps a digest of what went out, not the content", async () => {
  const log = new EvidenceLog({ now: fixedClock() });
  const content = "Draft minutes of the board meeting.";
  await markContent(new AppendedComment(), { content, mediaType: "text/plain" }, log);

  const exported = log.toJSONL();
  assert.ok(!exported.includes("board meeting"));
  assert.ok(exported.includes(sha256(`${content}\n<!-- artificially generated -->`)));
});
