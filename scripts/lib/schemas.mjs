// The verdict artifact's schema, kept in one place. brigade-validate imports it, and
// brigade-bundle writes the doc text and the return schema into workflows/config.js so the
// workflows get the same values without importing anything at run time.
//
// Plain data only: no functions, no imports. SCHEMAS.md still carries the human-facing copy of
// the verdict section, and test/scripts/schemas-single-source.test.mjs fails when the two drift.

// Finding severities, most serious first. Verdicts, review reports and red-team records share them.
export const SEVERITIES = ['blocking', 'high', 'medium', 'low']

// The two values an inspector's verdict can take.
export const VERDICT_VALUES = ['PASS', 'FAIL']

// How a comparative review rules output A against output B, and the score range for each side.
// scripts/lib/quality.mjs keeps the same values for the checks it runs.
export const COMPARISON_OUTCOMES = ['WIN', 'LOSE', 'TIE']
export const COMPARISON_SCORE = { minimum: 1, maximum: 5 }

// The verdict file's contract: frontmatter keys it must carry beyond the envelope, its body
// line budget, the body sections it must have in order, and the schema text the inspector is
// shown in its prompt (the same text SCHEMAS.md has, minus the acceptance-pass paragraph).
export const VERDICT = {
  keys: ['verdict', 'attempt_reviewed', 'reran_gate', 'findings'],
  budget: 150,
  sections: ['## Verdict', '## Findings', '## Evidence check'],
  doc: `Producer: inspector. Consumers: Planner (merge/rework decision), Analyst.

---
doc: verdict
schema: 1
dish: <dish-slug>
item: <item-slug>
role: inspector
model: <model id that wrote this file>
created: 2026-07-04T03:10:00Z
verdict: PASS                      # PASS|FAIL
attempt_reviewed: 1
reran_gate: true                  # false requires a reason in the body
findings:
  - { id: F1, severity: blocking|high|medium|low, location: "src/foo.ts:42",
      summary: <one line> }
trivial_only: false               # true = all findings annotation-only, no redispatch needed
---

Body sections, in order: \`## Verdict\` (one line), \`## Findings\` (per finding: what's
wrong, why it matters, concrete fix direction — ids matching frontmatter), \`## Evidence
check\` (what was re-run, verbatim result tail). Authority: the actual diff and the
inspector's own command runs; the cook's report is a claim, not a source.
Locations may name a media position such as clip.mp4@00:03.2 or frame 48.
An optional \`## Harness problems\` section may close the verdict: one line per tool,
credential, hook or missing-file failure you hit, naming what happened and what you did
instead; at most 8 lines.

Comparative review (the inspector's comparative mode) adds an optional \`comparison\` block. A
blind judge scores two outputs, shown only as A and B, against the station's quality bar:

\`\`\`
comparison:
  bar: ../bar.md              # the quality bar, relative to this file's folder, or absolute
  lens: motion-feel           # optional: the lens the judge looked through
  a: packs/q1-A               # the evidence pack shown as A
  b: packs/q1-B               # the evidence pack shown as B
  scores:                     # every bar dimension, a whole number from 1 to 5 per side
    - { dimension: motion, a: 2, b: 4 }
  blockers: ["A: A visible seam or flash at a cut"]   # each starts with its side; may be empty
  outcome: LOSE               # WIN|LOSE|TIE, for A against B
\`\`\`

WIN or TIE carries \`verdict: PASS\`. LOSE carries \`verdict: FAIL\` with one finding per
dimension A scored lower on. The other keys stay required; \`reran_gate: false\` is normal here,
with the reason under \`## Evidence check\`. \`brigade-validate\` reads the bar and rejects a
dimension the bar lacks, a score outside 1 to 5, a blocker with no side, and an outcome the
verdict contradicts.

Budget: ≤ 150 lines.`,
}

// What the inspector agent hands back to the execute workflow when it finishes a review.
export const SCHEMA_VERDICT_RETURN = {
  type: 'object',
  required: ['verdict', 'verdictPath', 'trivialOnly', 'findings'],
  properties: {
    verdict: { enum: VERDICT_VALUES },
    verdictPath: { type: 'string' },
    trivialOnly: { type: 'boolean' },
    findings: {
      type: 'array',
      items: {
        type: 'object',
        required: ['id', 'severity', 'location', 'summary'],
        properties: {
          id: { type: 'string' },
          severity: { enum: SEVERITIES },
          location: { type: 'string' },
          summary: { type: 'string' },
        },
      },
    },
    verdictDoc: { type: 'string' },
    // Only a comparative review sends this: the same block the verdict file carries.
    comparison: {
      type: 'object',
      required: ['a', 'b', 'scores', 'blockers', 'outcome'],
      properties: {
        bar: { type: 'string' },
        lens: { type: 'string' },
        a: { type: 'string' },
        b: { type: 'string' },
        scores: {
          type: 'array',
          items: {
            type: 'object',
            required: ['dimension', 'a', 'b'],
            properties: {
              dimension: { type: 'string' },
              a: { type: 'integer', ...COMPARISON_SCORE },
              b: { type: 'integer', ...COMPARISON_SCORE },
            },
          },
        },
        blockers: { type: 'array', items: { type: 'string' } },
        outcome: { enum: COMPARISON_OUTCOMES },
      },
    },
  },
}
