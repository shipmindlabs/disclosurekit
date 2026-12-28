# disclosurekit

The transparency rules of Article 50 of the EU AI Act, as code you can run.

Since 2 August 2026 a chatbot has to say it is a chatbot, a deep fake has to be
disclosed, and synthetic media has to carry a machine-readable mark. The rules
themselves are short. What takes the time is working out which of them apply to
your system, saying so in the right place, and being able to show months later
that you did.

This package works out which rules apply — including the one deadline the
article's own transitional rule moves — tells you what a notice must contain and
where it has to appear, and keeps the record. It does **not** write the notice,
it does **not** mark content, and it is **not** legal advice.

## What it decides

Five duties, one table. Everything `assess()` returns comes from these rows.

| Article | Who owes it | It bites when | What has to happen | What can excuse it |
|---|---|---|---|---|
| 50(1) | provider | the system interacts directly with people | tell them they are dealing with an AI, at the latest at the first interaction | the AI is obvious to a reasonably well-informed, observant person; authorised law enforcement |
| 50(2) | provider | the system generates or manipulates synthetic audio, image, video or text | embed a machine-readable mark in the content, detectable as artificially generated | assistive standard editing that does not substantially alter the input; authorised law enforcement |
| 50(3) | deployer | people are exposed to emotion recognition or biometric categorisation | tell them it is operating, at the latest at the first exposure | authorised law enforcement |
| 50(4) | deployer | the content is a deep fake of real people, places or events | disclose that it was artificially generated or manipulated | nothing removes it; an artistic, creative or satirical work changes the manner, not the duty |
| 50(4) | deployer | AI-generated text is published to inform the public on matters of public interest | disclose that the text was artificially generated | a natural or legal person holds editorial responsibility and reviewed the text |

Three readings of that table are easy to get wrong, so the code takes a position
on each:

- **A duty addressed to a role you did not claim is not your exemption.** A
  deployer of someone else's chatbot does not carry 50(1) and is not excused
  from it either; the obligation appears in neither list, because it belongs to
  the provider.
- **An artistic deep fake is still disclosed.** Filing it as an exemption would
  be this package's most damaging possible mistake. It comes back as an applied
  duty with a note about the manner.
- **A question nobody answered is not a no.** An input given as `"unknown"`
  sends the obligation to `needsReview`, and nothing there is safe to ship:
  `disclose()` refuses to build a notice while a question is open, so a wrapped
  handler fails where the service starts rather than serving requests with no
  header at all. An input left out entirely decides the same way a `false` does
  but is written into the record as `"not stated"`, because the two are not the
  same claim.

The article has applied since **2 August 2026**. One date is read: a
`placedOnMarket` earlier than that leaves Article 50(2) applied and adds a note
that Article 111(4) sets **2 December 2026** as the date by which the marking
must be in place. The date moves that deadline and never the duty, so a later
date, an `"unknown"` and an omitted field all leave 50(2) applied with nothing to
review, and a string that is not a calendar date is a `RangeError` rather than a
question. That deadline is Article 111(4) of Regulation (EU) 2024/1689, as
inserted by Regulation (EU) 2026/1744 of 8 July 2026 (OJ L, 24.7.2026). Nothing
else here reasons about dates: it reads the system as you describe it today and
assumes the article is in force. A decision taken under an older reading of the
rules is recorded as what it was, by stamping the log with the version that was
current then — `new EvidenceLog({ rules: "eu-ai-act-article-50@0" })`.

> **This is not legal advice.** It is a map of the structure of one article,
> written by engineers. It does not know your system, your national implementing
> measures or your case. The text of Regulation (EU) 2024/1689 governs, and
> where the answer matters, a lawyer does.

## What a run looks like

```console
$ npm run demo
Obligations that apply:
  Article 50(1)    People must be informed they are interacting with an AI system.
  Article 50(2)    Synthetic audio, image, video or text must be marked in a machine-readable format and detectable as artificially generated or manipulated.
  Article 50(4)    Deep fake content must be disclosed as artificially generated or manipulated.

What the notice has to get across:
  ai-system            that the person is dealing with an AI system and not with a human
  artificial-content   that the content was artificially generated or manipulated

What the person is told (en-GB):
  "You are chatting with our AI assistant. Images in this answer were generated by AI."

Not covered by saying it:
  mark-machine-readable — needs a marker; none is configured

A notice with an element left blank is refused:
  the notice is missing wording for a required element: artificial-content — that the content was artificially generated or manipulated

One request through the middleware:
  AI-Disclosure: art50-1, art50-2, art50-4-deepfake
  body: {"answer":"The office opens at nine.","disclosure":"You are chatting with our AI assistant. Images in this answer were generated by AI."}

Evidence log:
  #0 assessment 844da3ce804b…
  #1 disclosure-shown cc9f9d07e825…
  chain verifies: true
```

The block about marking is the one that matters. Telling someone in words that
content is AI-generated does not embed a machine-readable mark, and Article
50(2) asks for both. A library that reported "compliant" there would be worse
than no library.

## Use

```ts
import { withDisclosure, EvidenceLog } from "disclosurekit";

const log = new EvidenceLog();

export default withDisclosure(
  handler,
  { role: "provider", interactsWithPeople: true },
  {
    locale: "en-GB",
    text: { "ai-system": "You are chatting with our AI assistant." },
    log,
  },
);
```

Built on the Web `Request` and `Response`, so it works in Hono, Next.js route
handlers, Bun, Deno, Cloudflare Workers, or anything else fetch-shaped. The
header rides on every response; the body is only touched if you name a key with
`injectJsonKey`, because a response body belongs to the service.

Ask directly when you want to render the disclosure yourself:

```ts
import { assess, disclose } from "disclosurekit";

const profile = { role: "deployer", deepfake: true, artisticOrSatirical: true } as const;

assess(profile).applies[0].note;
// "artistic, creative or satirical work: disclose in an appropriate manner that
//  does not hamper the display or enjoyment of the work"
```

## An AI interviewer talking to job candidates

A vendor sells an interviewer that speaks to job candidates and writes the
conversation up for the employer. Article 50(1) is the whole of what this
package finds in that system, and it is addressed to the vendor rather than to
the company doing the hiring.

```ts
import { requirements } from "disclosurekit";

requirements({ role: "provider", interactsWithPeople: true });
// [{ measure: "inform-before-interaction",
//    obligations: ["art50-1"],
//    elements: [{ id: "ai-system",
//                 must: "that the person is dealing with an AI system and not
//                        with a human" }],
//    placement: { when: "at the latest at the time of the first interaction",
//                 where: "in the interface the person is already using, before
//                         they say anything to it", … },
//    satisfiedByText: true }]
```

One element, one deadline. The candidate has to know before they answer the
first question — not in the write-up afterwards, and not on a policy page
linked from the invitation.

```ts
import { withDisclosure, EvidenceLog } from "disclosurekit";

const log = new EvidenceLog();

export default withDisclosure(
  interviewHandler,
  { role: "provider", interactsWithPeople: true },
  {
    locale: "en-GB",
    text: { "ai-system": "You are being interviewed by an AI system, not by a person." },
    log,
  },
);
```

Every response from `/interview` carries `AI-Disclosure: art50-1`, and the log
holds two records: the `assessment`, written once when the handler was wrapped,
and a `disclosure-shown` for the interview that was served, with the path and
the wording that went out.

The employer running that interviewer is on the other side of the article:

```ts
const employer = assess({ role: "deployer", interactsWithPeople: true });
employer.applies;  // []
employer.excluded; // []
```

50(1) is in neither list. It is not the employer's duty and not the employer's
exemption; an employer who wants it met asks the vendor for the notice rather
than filing the obligation as handled.

An interviewer that appears as a human-looking avatar raises the one question
the package will not answer for you — whether the AI is obvious to a reasonably
well-informed, observant person. Until somebody judges it, the handler cannot
be wrapped:

```ts
withDisclosure(
  interviewHandler,
  { role: "provider", interactsWithPeople: true, obviousFromContext: "unknown" },
  notice,
);
// UnresolvedQuestions: the assessment leaves a question unanswered, and nothing
// here is safe to ship: Article 50(1): whether the use of an AI system is
// obvious to a reasonably well-informed, observant person
```

That is a start-up failure rather than a run of interviews conducted with no
header at all, which would look exactly like a system that owes nothing.

### What Article 50 does not settle for this system

**Transparency is the smaller half.** Recruitment and the evaluation of
candidates are high-risk use under Annex III point 4(a) of Regulation (EU)
2024/1689. The duties that follow — risk management, data governance, logging,
human oversight, conformity assessment, registration — sit in Chapter III, and
none of them is in this table. An `assess()` with nothing left open means the
transparency article is accounted for, and says nothing about the rest.

**A notice is not a permission.** If the interviewer infers candidates'
emotions, the deployer gets a notice requirement out of this package:

```ts
requirements({ role: "deployer", emotionRecognition: true });
// [{ measure: "inform-exposed-persons",
//    obligations: ["art50-3"],
//    elements: [{ id: "ai-system", … }, { id: "biometric-operation", … }],
//    placement: { when: "at the latest at the time of the first exposure", … },
//    satisfiedByText: true }]
```

That requirement answers how to disclose, not whether the practice is allowed.
Article 5(1)(f) prohibits AI systems that infer emotions of a natural person in
the areas of workplace and education institutions, outside medical and safety
reasons, and a notice does not make a prohibited practice lawful. Whether
"workplace" reaches a candidate who is not yet an employee is a reading of that
prohibition, and this section cites Article 5(1)(f) alone for it: the
Commission's guidelines on prohibited AI practices are where such a reading
would come from, and a paragraph nobody has checked is worse than no citation.

## The words are yours

The package knows which elements a notice has to get across, and when and where
it has to appear. It does not know your product's voice, your users or your
language, so it ships no sentences. Ask what is required, then write it:

```ts
import { requirements, disclose } from "disclosurekit";

requirements({ role: "deployer", emotionRecognition: true });
// [{ measure: "inform-exposed-persons",
//    obligations: ["art50-3"],
//    elements: [{ id: "ai-system", must: "…" }, { id: "biometric-operation", must: "…" }],
//    placement: { when: "at the latest at the time of the first exposure", … },
//    satisfiedByText: true }]
```

A notice that leaves a required element unwritten is refused, not quietly padded
with a default sentence nobody chose:

```ts
disclose({ role: "provider", interactsWithPeople: true }, { text: {} });
// IncompleteDisclosure: the notice is missing wording for a required element:
// ai-system — that the person is dealing with an AI system and not with a human
```

An unanswered question is refused one step earlier, before the wording is even
looked at, because until it is answered nobody knows what the notice owes:

```ts
disclose({ role: "provider", interactsWithPeople: "unknown" }, { text: {} });
// UnresolvedQuestions: the assessment leaves a question unanswered, and nothing
// here is safe to ship: Article 50(1): whether the system interacts directly
// with natural persons
```

What cannot be checked here is whether your sentence says what it must, in the
language you wrote it in. The check is that nothing was left blank; a person
still has to read the words. Wrapping a handler builds the notice once, so a
missing element or an open question fails where the service starts rather than
in front of a user.

## What it will not do

**It does not write your disclosure.** The elements and the placement come from
the article and are the same for everyone; the wording and the locale belong to
the product, and a stock English sentence dropped into a Portuguese interface
would serve neither the article nor the user.

**It does not decide your exemptions.** Whether the AI is "obvious to a
reasonably well-informed person", whether editing is "assistive standard
editing", whether a human held editorial responsibility — those are judgements
you make. They go in as inputs, they come back out in the record with the reason
attached, and they are never inferred.

**It does not mark content.** Machine-readable marking means C2PA Content
Credentials or a watermark, and the Content Authenticity Initiative maintains
implementations already (`c2pa-rs`, `c2pa-node`, `c2pa-js`). Writing a fourth
one here would be worse than using theirs, and a marker that merely appears to
sign is the most dangerous thing this package could ship. There is a `Marker`
interface to plug one in, and the default one reports plainly that nothing was
marked.

What it does do is keep the record of whichever marker you wired up.
`markContent(marker, target, log)` runs it and writes `content-marked` with the
marker, the method and a digest of the content that went out, or
`content-unmarked` with the reason nothing was marked:

```ts
import { markContent, UnmarkedContent, EvidenceLog } from "disclosurekit";

const log = new EvidenceLog();
await markContent(new UnmarkedContent(), { content: pixels, mediaType: "image/png" }, log);
log.entries.at(-1)?.detail.reason;
// "no marker configured: machine-readable marking under Article 50(2) is not met
//  by this deployment"
```

A marker that reports success while returning the content byte for byte is
recorded as unmarked, with the contradiction as the reason, and the result
handed back says so too. No byte changed, so there is no mark to log, whatever
the marker claims.

**It does not tell you an obligation is someone else's problem in a way you can
lean on.** Article 50 splits duties between provider and deployer; obligations
addressed to a role you did not claim appear in neither list, because they are
not your exemptions.

**It is not legal advice.** As said above the table: the map is not the
territory, and the text of Regulation (EU) 2024/1689 governs.

## The evidence log

Meeting an obligation and being able to show you met it are different problems,
and the second arrives with a letter months later. Every decision is recorded
with the inputs as they were stated, the version of the rules that read them,
the wording that was shown, and the time:

```ts
log.entries[0].detail.inputs;
// { role: "provider", interactsWithPeople: true, deepfake: "not stated", … }
log.entries[0].rules;
// "eu-ai-act-article-50@2"
```

A question nobody answered is written down as `"not stated"`, not as a no. It
decides the assessment the same way a `false` does, but it is not the same
claim, and the record should not make one on your behalf. Exemptions keep the
reason, adapted duties keep their note, and unanswered questions keep their
wording, so the file argues its own case without this code. A profile with open
questions has no notice to record — `recordDecision(log, profile)` writes the
assessment and the questions on their own.

Entries are chained by hash, so a removed or edited entry is detectable and the
check names which one:

```ts
log.verify();
// { ok: false, brokenAt: 1, reason: "contents do not match the recorded hash" }
```

This does not stop anyone from editing the file — no library can — it makes the
edit show.

### What the file can show

The log is the only thing in the room when someone asks. `coverage()` reads it
and nothing else: the last recorded assessment says which duties were owed, and
the records after it either show those duties were carried out or they do not.

```ts
import { coverage } from "disclosurekit";

coverage(log).gaps;
// ["Article 50(2) (art50-2): no record of content being marked"]
```

Three readings it takes a position on:

- **A header is not a mark.** Every response from a synthetic-content system
  names `art50-2` in `AI-Disclosure`, and the `disclosure-shown` record names it
  too. Only a `content-marked` record covers it, because only a marker marks.
- **A later mark does not unmark what already went out.** A file with one
  `content-marked` and one `content-unmarked` is a file showing content served
  without a mark, so the duty comes back uncovered, carrying the reason from the
  record that said so.
- **Evidence belongs to the system it was recorded for.** When a profile
  changes, a new `assessment` is appended; records written before it describe
  the system as it was then and do not cover what is owed now.

`covered` is true only when the chain verifies, the assessment left no question
open, and every duty owed has a record behind it. What it cannot tell you is
whether the words were the right words in the right place — that is still for a
person to read.

### Reading it without this package

`toJSONL()` writes one record per line, keys sorted and no whitespace: the same
bytes that were hashed. Each line carries its own format, hash algorithm,
timestamp and rule version, so a line taken out of the file still explains what
it is.

```ts
await writeFile("evidence.jsonl", log.toJSONL());
```

Verifying takes no dependency on this library, in anything that has JSON and
SHA-256. Drop the `hash` field, serialise the rest with sorted keys and no
whitespace, digest, compare:

```python
import hashlib, json

previous = "0" * 64
for line in open("evidence.jsonl", encoding="utf-8"):
    record = json.loads(line)
    body = {k: v for k, v in record.items() if k != "hash"}
    # ensure_ascii=False: the file holds UTF-8, not \u escapes
    canonical = json.dumps(body, sort_keys=True, separators=(",", ":"), ensure_ascii=False)
    assert hashlib.sha256(canonical.encode("utf-8")).hexdigest() == record["hash"]
    assert record["previousHash"] == previous
    previous = record["hash"]
```

When the file is read back with `EvidenceLog.fromJSONL()`, a damaged line — cut
off mid-write, or not a JSON object — is refused by number with an
`UnreadableEvidence` error.

A record outlives the code that wrote it, which is why it is a line of JSON and
not an object graph only this package can open.

## Install

Node 22.18 or newer, which runs the TypeScript sources directly. No runtime
dependencies.

```bash
npm install disclosurekit
```

## Status

Early. Article 50 is covered; the rest of the AI Act is not, and the parts below
are honest gaps rather than oversights.

| | |
|---|---|
| Covered | Article 50(1)–(5): interaction, synthetic content, emotion recognition and biometric categorisation, deep fakes, public-interest text |
| Disclosure | required elements, placement rules, your wording, `AI-Disclosure` header, optional JSON key |
| Evidence | hash-chained append-only log, inputs and rule version on every record, marker outcomes with the digest of what went out, JSONL export verifiable with SHA-256 alone |
| Reading it back | `coverage()` names the duties the file has no record behind, from the records alone |
| Not yet | ready-made UI components, marker adapters for C2PA, transform-survival checks, other articles of the Act |

The `AI-Disclosure` header is this package's own convention. No standard header
exists — the regulation says what must be communicated, not how — and it is a
machine-readable hint alongside the human-readable statement, never a substitute
for it.

## Development

```bash
npm test        # node --test, no dependencies needed
npm run demo    # the transcript above
npm run typecheck   # needs: npm i -D typescript
```

## License

MIT

Maintained by [Shipmind Labs](https://shipmindlabs.com).
