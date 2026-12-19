# Stations

Read when: a dish names a station other than `code`, a plan carries `station:`, a work item
has a `kind` its station defines, or the operator asks how a kind of work is set up.

A station is a kind of work and the settings that suit it. Code is one station; a planning
station or a media station is another. A station says which kinds of work item it has, which
agent cooks each kind, what a packet looks like, what counts as evidence, what the human
reviews at handoff, and the settings only that station cares about. With no station set, the
dish runs as the built-in `code` station, which is exactly today's fleet.

## Contents

- Defining a station
- Choosing the station
- Per-item stations
- Precedence
- The code station
- Language stations
- Profile fields
- Recipe ledger
- Station settings
- Jobs
- Kinds and routing
- Champion review
- Lessons
- Packets
- Handoff
- Worktree root
- Station agents
- Onboarding
- The artifact store
- The busser
- Not acted on yet

## Defining a station

A station is a profile of the one Brigade config, in the style of Spring profiles. Beside each
config base file, a station file `config-<id>.json` holds the settings that change for that
station, and an optional guidance file `config-<id>.md` holds its prose for the Planner:

| Location | Base file | Station file | Guidance file |
| --- | --- | --- | --- |
| plugin defaults | `<plugin>/config/config.json` | `<plugin>/config/config-<id>.json` | `<plugin>/config/config-<id>.md` |
| global (you) | `~/.brigade/config.json` | `~/.brigade/config-<id>.json` | `~/.brigade/config-<id>.md` |
| team (committed) | `<repo>/brigade.config.json` | `<repo>/brigade.config-<id>.json` | `<repo>/brigade.config-<id>.md` |
| local (you, this repo) | `.brigade/config.local.json` | `.brigade/config.local-<id>.json` | `.brigade/config.local-<id>.md` |

Only the active station's files are read. A station file holds the same keys as a base file:
a station is a partial config, not a second config system. A station that only adds to code
leaves every code value alone and changes the keys it names.

In global, a personal `lights` station, `~/.brigade/config-lights.json`:

```json
{ "maxParallel": 2, "kinds": [{ "id": "show", "agent": "brigade:brigade-cook", "gate": ["./scripts/check-show"] }] }
```

In local, one repo tunes it without restating it, `.brigade/config.local-lights.json`:

```json
{ "kinds": [{ "id": "show", "heavy": true }] }
```

Files merge the way config layers do: nested objects key by key, id-keyed lists (`kinds`,
`resources`) by `id` or `name`, anything else replaces. After every source merges, the whole
resolved config is checked, so a partial file in a team or local location can never leave a
station half-defined: a kind left with no `agent`, or an empty `gate`, fails `doctor`, and
`resolve --json` reports `valid: false` with the key path and the file. A station id is
letters, digits, `-` and `_`, starting with a letter or digit, and matches its file name
exactly, case included. Relative asset paths (a packet template, a rules file, a prompt) resolve
against the folder of the file that set them.

Read station values only through `brigade-config`: `resolve --json`, `get <key>`,
`station show [<id>]` and `station guidance [<id>]`. Never open a station file yourself; where
stations are stored is the loader's business.

## Choosing the station

The active station is the first of:

1. `--station <id>` (or `--station=<id>`) on a `brigade-config` command
2. the `BRIGADE_STATION` environment variable
3. a `station` key in the base files and the `/config` menu's station row (userConfig,
   handed to scripts as `BRIGADE_USER_STATION`), merged in source order
4. `code`

A station file that sets `station` does not change the pick, and `doctor` reports it. The menu
always hands over a value, so its own default, `code`, counts as no pick: a `station` in
`.brigade/config.md` or a base file still wins over it.

A plan carries `station: <id>` in its frontmatter (`SCHEMAS.md` § plan); absent means `code`.
Resolve the dish with `brigade-config resolve --station <id> --json` and pass the result to the
workflows as `overrides`. Before writing packets, read the station's guidance with
`brigade-config station guidance <id>` as a companion, the way `DECOMPOSE.md` is read.

### Per-item stations

A plan item may name its own station, `station: java`, when one dish touches more than one kind
of work (a Java service and a Python script, say). Resolve each distinct item station once with
`brigade-config resolve --station <id> --json` and `station guidance <id>`; the item's packet
and evidence come from its own station, and its gate is its kind's gate, then its station's
gate, then the dish gate. The dish's station covers every item that names none. An item station never changes the dish's checkpoints, tier or handoff.

## Precedence

Sources merge lowest first: defaults, `defaults:<id>`, config.md, global, `global:<id>`,
userConfig, team, `team:<id>`, local, `local:<id>`, then environment and `--set`. Within a
location the station file merges right after its base file, so a base file at a later location
beats a station file at an earlier one: a team's `maxParallel` beats a personal station's.

`brigade-config resolve --origins` shows the source and file behind each value,
`brigade-config layers` lists every source found or absent, and `brigade-config stations`
lists every station id found at any location, the files that define it, and which is active;
its `--json` also gives each file's top-level keys under `overrides`.

## The code station

`code` is the defaults. The plugin ships `config/config-code.json` with no settings in it, so
`brigade-config stations` lists it and `doctor` can tell a known station from a typo. It
declares no kinds, no packet template, no handoff apply step and no settings, so every rule,
agent, ladder and gate is today's: the code rules in `DECOMPOSE.md`, the floors and triggers
in `TIERS.md`, the PR path in `HANDOFF.md`. A repo with no station configured runs exactly as
before.

### Language stations

The plugin ships four example stations that only add to code, each a `config/config-<id>.json`
with a `config/config-<id>.md` guidance file: `java` (Maven), `python` (uv, ruff and pytest),
`typescript` (bun or npm by lockfile, `tsc --noEmit` and the repo's test script) and `kotlin`
(Gradle, with the wrapper when the repo has one). Each sets the verify command and evidence
patterns for its toolchain and carries cook guidance for the language. Pick one per dish or
per item.

### Text stations

The plugin also ships two example stations whose work is text in git, with no store and no
leases: `home` plans a smart home (kinds `plan`, `automation` and `inventory`, packet rules
`H1` to `H4`) and `lights` plans a holiday light show (kinds `show`, `schedule` and `wiring`,
packet rules `L1` to `L4`, and a `preview.target` setting). Each gates on a check script in the
repo (`./scripts/check-home`, `./scripts/check-show`), ships its packet template and rules file
beside its profile, and names one apply step for the human at handoff: `./scripts/apply-home`
(`reversible`) and `./scripts/upload-show` (`physical`). Their guidance files describe the repo
layout and the check each one expects; in a repo without the check script, writing it is the
first item.

### Media station

The plugin ships `media` (`config/config-media.json`, guidance in `config/config-media.md`) for
short video: identity, plate, keyframe, i2v, v2v-insert, asset3d, layout, comp, restore, audio,
assembly and qa. Generation kinds run on the proxies with champion review; scripting kinds and
qa run on `brigade:brigade-media-cook`, and `brigade:brigade-media-critic` is its comparative
judge. The Planner reads the media rules V1 to V6 (`packet.rules`, `templates/media-rules.md`)
and the seed lessons in `templates/media-notes.md` when drafting media packets, and copies the
quality bar (`review.bar`) into the dish before approval. Two rules set the order of work:
identity is locked before any motion item that depends on it (V4), and one shot reaches the bar
before the next starts (V5).

Its metric ids, all measured by `scripts/brigade-media-check`: `wer`, `sync_offset_ms`,
`sync_confidence`, `identity_similarity`, `loudness_lufs`, `true_peak_dbtp`, `black_frames`,
`frozen_frames`, `cuts`, `fps`, `frames`, `duration_s`, `width`, `height`
(`brigade-media-check metrics` prints units and directions).

It declares two settings that matter most. `privacy.hostedJudging` is `local-only` by default:
champion review runs the local judge, reviews read metadata only, the qa rubric is off and the
station's `toolGuard` refuses image and video reads for subagents; `people-free-only` and
`allowed` open hosted judging step by step. `judge.localCommand` names the local vision runner.

The local judge, `brigade-media-check judge --bar <bar> --a <pack> --b <pack> --lens <id> --out
<verdict.md>`, asks that runner about the two packs and writes a comparative verdict. The runner
must run on this machine; Brigade ships no model. With no runner set it exits 3, "judge
unavailable". `judge.mode` (or `--mode`) picks how it asks:

- `separate`, the default: one call per pack, with `JUDGE_MODE=single`, that pack's image in
  `JUDGE_IMAGE` (`JUDGE_IMAGE_A` and `JUDGE_IMAGE_B` unset) and a prompt that names no other
  image, side or role. The runner scores the image from 1 to 5 on each bar dimension against
  the bar's anchors and lists blockers, as `{"scores":[{"dimension","score"}],"blockers":[]}`.
  The judge pairs the scores per dimension: A wins when the mean of A minus B is at least
  `judge.tieMargin` (default 0.5, or `--tie-margin`), B wins at minus that, anything closer
  ties, and blockers keep their side. Swapping the packs mirrors the verdict exactly, so a
  runner's bias toward one position cannot tip it.
- `pairwise`: one call with both images, labelled A and B, answered with an outcome. A small
  local model measured picking A in every comparison this way, so use it only with a runner
  that passes `brigade-judge-score` on swapped pairs.

Both modes write the same verdict shape; separate mode adds `mode: separate` to the
`comparison` block. Every runner must answer `JUDGE_MODE=single`.

## Profile fields

`brigade-config doctor` checks every station file, and the resolved config as a whole:
unknown fields, prototype keys and wrong types fail and name the field and the file. `brigade-config profile-fields` prints every accepted
field name, one per line.

| Field | What it holds |
| --- | --- |
| `kinds` | The kinds of work item this station has, merged by `id`. |
| `kinds.id` | The kind's name, as a plan item's `kind` names it. |
| `kinds.agent` | The agent that cooks an item of this kind on its first attempt. |
| `kinds.heavyAgent` | The agent for heavy items and rework of this kind. |
| `kinds.enabled` | `false` hides a kind from the Planner, so a station can switch off a kind it inherits. |
| `kinds.ladder` | This kind's own cook ladder, in place of the tier's. |
| `kinds.heavy` | `true` starts every item of this kind on the heavy rung (a station floor). |
| `kinds.triggers` | Short descriptions of what makes this kind hard; a match sets `heavy: true`. |
| `kinds.gate` | Commands that prove an item of this kind done; never empty. Absent means the item station's gate, then the dish gate. |
| `kinds.evidence` | The evidence kinds an item of this kind must show. |
| `kinds.verify` | How the kind is verified: a `runner` and an optional `probe`. |
| `kinds.verify.runner` | The command that runs this kind's check. |
| `kinds.verify.probe` | A cheap command that proves the runner can start, tried before dispatch. |
| `kinds.rubric` | Path to the rubric a reviewer scores this kind against. |
| `kinds.prompt` | Path to extra instructions added to this kind's agent prompt. |
| `kinds.agentSpec` | The kind's `agent` defined inline, registered at run time instead of shipped as a file (see Station agents). |
| `kinds.agentSpec.description` | When to hand work to the agent: the line the model reads in its agent listing. Required. |
| `kinds.agentSpec.prompt` | Path to a markdown file holding the agent's whole system prompt. Required, and never empty. |
| `kinds.agentSpec.tools` | The tools the agent may call; absent means every tool the parent session has. |
| `kinds.agentSpec.disallowedTools` | Tools the agent may never call. |
| `kinds.agentSpec.model` | An alias like `sonnet` or `opus`, a full model id, or `inherit`. A reviewer may not be haiku-class. |
| `kinds.agentSpec.effort` | `low`, `medium`, `high`, `xhigh` or `max`. |
| `kinds.agentSpec.offered` | `false` keeps the agent out of the model's agent listing, so only execute dispatches it. Defaults to `true`. |
| `kinds.execution` | Where each operation of the kind runs and what it needs. Closed: only `cook`, `job` and `verify`. |
| `kinds.execution.cook` | The `cook` operation's `placement` and `requires`. A proxy kind uses `job`, any other kind uses `cook`. |
| `kinds.execution.cook.placement` | `local`, `prefer-fleet` or `fleet`. A station never pins a host, so `fleet:<name>` is refused. `fleet` is refused on a kind with an `agentSpec`. |
| `kinds.execution.cook.requires` | What a machine must offer, checked by the fleet module (`executionOS`, `tools`, `labels`, `cpu`, `ramGiB` and the rest). |
| `kinds.execution.job` | The `job` operation's `placement` and `requires`. A proxy kind uses `job`, any other kind uses `cook`. |
| `kinds.execution.job.placement` | `local`, `prefer-fleet` or `fleet`. A station never pins a host, so `fleet:<name>` is refused. `fleet` is refused on a kind with an `agentSpec`. |
| `kinds.execution.job.requires` | What a machine must offer, checked by the fleet module (`executionOS`, `tools`, `labels`, `cpu`, `ramGiB` and the rest). |
| `kinds.execution.verify` | The `verify` operation's `placement` and `requires`. |
| `kinds.execution.verify.placement` | `local`, `prefer-fleet` or `fleet`. A station never pins a host, so `fleet:<name>` is refused. `fleet` is refused on a kind with an `agentSpec`. |
| `kinds.execution.verify.requires` | What a machine must offer, checked by the fleet module (`executionOS`, `tools`, `labels`, `cpu`, `ramGiB` and the rest). |
| `kinds.metrics` | Measured checks: `name`, `command`, `threshold` and optional `required`. |
| `kinds.metrics.name` | The metric's name in reports. |
| `kinds.metrics.command` | The command that measures it. |
| `kinds.metrics.threshold` | The value the measurement must meet. |
| `kinds.metrics.required` | `true` makes a missed threshold fail the item. |
| `kinds.forbid` | Shortcuts a cook of this kind must never take, one per entry. |
| `kinds.compare` | `none` or `champion`: whether new work is judged against the current best. |
| `kinds.compare.mode` | `champion` to judge new work against the current best. |
| `kinds.compare.agent` | The agent that judges a comparison. |
| `kinds.compare.command` | A local command that judges a comparison instead of an agent. |
| `kinds.compare.requireLabels` | Labels every judged output must carry. |
| `kinds.compare.fallback` | What judges when the first judge cannot run. |
| `kinds.compare.fallback.agent` | The fallback judging agent. |
| `kinds.compare.fallback.command` | The fallback judging command. |
| `evidence` | Extra evidence kinds the station recognises. `brigade-evidence` reads the active station's on its own. |
| `evidence.kinds` | Each extra kind: an `id` and the command `patterns` that count as it. |
| `evidence.kinds.id` | The evidence kind's name. |
| `evidence.kinds.patterns` | Regular expressions over a command that mark it as this kind. |
| `packet` | The station's packet shape. |
| `packet.template` | Path to the station's packet template; it replaces the template's `(code)` sections. |
| `packet.rules` | Path to the station's own packet rules. |
| `packet.rulePrefix` | The letter the station's own rules are numbered under, beside P and D. |
| `packet.sizeBar` | The station's size bar: `files` and `lines`, in place of the code limits. |
| `packet.sizeBar.files` | The most files one packet may touch. |
| `packet.sizeBar.lines` | About how many changed lines one packet should stay under. |
| `handoff` | What the human gets at handoff. |
| `handoff.review` | The things the human reviews at handoff, one line each. |
| `handoff.apply` | The one apply step the human runs after handoff: `dryRun`, `command` and `effects`. |
| `handoff.apply.dryRun` | The command that shows what apply would change; its output rides the handoff. |
| `handoff.apply.command` | The command the human runs to apply; the fleet never runs it. |
| `handoff.apply.effects` | `none`, `reversible` or `physical`: what applying changes in the world. |
| `resources` | Shared things that need a lease: `name`, `kind` (`mutex`, `capacity` or `budget`), `limit`, `unit`. |
| `resources.name` | The resource's name, used to merge and to lease. |
| `resources.kind` | `mutex`, `capacity` or `budget`. |
| `resources.limit` | How many holders, or how much budget, at once. |
| `resources.unit` | The unit a budget counts in. |
| `resources.workerResource` | Binds the resource to one a worker machine reports. Never inferred from the name. Not allowed on a `budget`. |
| `resources.workerResource.resource` | `gpu`, `vram`, `cpu`, `ram`, `disk` or `host-mutex`. `host-mutex` binds only a `mutex` resource, the others only a `capacity` one. |
| `resources.workerResource.factor` | A positive number converting units. Defaults to 1. |
| `storage` | Where outputs outside git go and how long they stay: `classes`, `budgetGb`, `minFreeGb`, `patterns`. |
| `storage.classes` | Retention classes for stored outputs. |
| `storage.budgetGb` | The disk the store may use, in GB; wins over `store.budgetGb` while the station is active. |
| `storage.minFreeGb` | Free disk to keep, in GB. |
| `storage.patterns` | Paths that go to the store instead of git. |
| `toolGuard` | Tool calls refused for subagents while the station is in play, as the repo's station or an open dish's plan station: `reason`, `denyReads`, `denyTools`. |
| `toolGuard.reason` | The refusal text a guarded agent sees. |
| `toolGuard.denyReads` | Regular expressions over a file path; a matching Read is refused. |
| `toolGuard.denyTools` | Regular expressions over a tool name; a matching tool is refused. |
| `review` | How the station is reviewed: `lenses` (`id`, `title`, `lens`) and a quality `bar`. |
| `review.lenses` | Extra review lenses for this station. `brigade-pr redteam` adds the active station's to the red-team brief. |
| `review.lenses.id` | The lens id. |
| `review.lenses.title` | The lens title in reports. |
| `review.lenses.lens` | What the reviewer hunts for through this lens. |
| `review.bar` | The quality bar reviewers score against. |
| `review.outputsRead` | `full` or `metadata`: how much of an output a reviewer may read. |
| `knowledge` | Where the station's lessons go: a `tag` added to its heuristics. |
| `knowledge.tag` | The tag added to this station's heuristics. |
| `corrections` | Fixes a runner may apply without asking: `name`, `command` and `bounds`. |
| `corrections.name` | The correction's name. |
| `corrections.command` | The command that applies it. |
| `corrections.bounds` | The limits it may not go past. |
| `settings` | Settings this station declares, each with a `name`, a `default` and a `description`. |
| `settings.name` | A dotted setting name, mapped to nested JSON under `stationSettings`. |
| `settings.type` | `enum`, `string` or `number`. |
| `settings.values` | The allowed values for an `enum` setting. |
| `settings.default` | The value used when nobody picks one. |
| `settings.description` | One line on what the setting does. |
| `overrides` | Profile changes a setting switches on: `when` a setting has a value, `set` these fields. |
| `overrides.when` | The condition: a setting and the values that switch the override on. |
| `overrides.when.setting` | The setting the condition reads. |
| `overrides.when.in` | The values that switch it on. |
| `overrides.set` | A piece of the profile merged in when it is on; nothing in it is required. |
| `stationSettings` | The values you chose for a station's settings, under the station's id. |
| `events` | Where execute reports item transitions; any layer except a committed team file may set it. |
| `events.sink` | `{ "file": <path> }` or `{ "command": [argv] }`; gets one JSON line per transition and never blocks the dish. |

A kind's agent that matches the reviewer roles (`inspector`, `reviewer`) may not run on a
haiku-class model; `doctor` fails it.

## Recipe ledger

A station that experiments records every run in a recipe ledger: a JSON Lines file, one row per
run, append-only, with no frontmatter and no database, kept in git beside the recipes. Write and
check it only with `scripts/brigade-ledger`. A row, shown here across lines:

```json
{ "id": "r2", "hash": "sha256:<hex>", "recipe": { "tempo": 120, "palette": "warm", "out": "renders/r2" },
  "parent": "r1", "delta": [{ "key": "out", "change": "changed", "from": "renders/r1", "to": "renders/r2" },
  { "key": "tempo", "change": "changed", "from": 110, "to": 120 }],
  "experiment": "tempo-sweep", "vary": ["tempo"],
  "metrics": { "word error rate": { "value": 0.08, "unit": "ratio", "tool": "caption-check", "tool_version": "2.1" },
               "sync offset": { "value": 40, "unit": "ms", "tool": "sync-probe", "tool_version": "0.9" } } }
```

- `id`: `r1`, `r2` and so on, or one given with `--id`. `hash`: sha256 of the recipe as
  canonical JSON (keys sorted at every depth, no whitespace).
- `parent` and `delta`: the run this one changed, and each top-level key changed, added or
  removed with its old and new value. A row with no parent has an empty delta.
- `experiment` and `vary`: the first row of an experiment declares the variables it may change,
  so a designed experiment can vary several at once. A later row that declares a different list
  is refused.
- `metrics` (optional): what a run measured, each with `value`, `unit`, `tool` and
  `tool_version`. Metrics are results, never recipe changes.

`brigade-ledger lint <ledger>` recomputes every hash and delta and fails any row that changed a
key its experiment did not declare, naming the row and the key; `out` is ignored by default
because an output path differs on every run. `brigade-ledger note <ledger> <row> --champion
<champions/<target>.md> --out <file>` turns the champion's row and champion record into a
pattern-kind note (recipe, parent, delta, metrics, scores and why) and prints the knowledge-base
ingest command, built from `kb.ingest_args` with `--kind pattern` and the tags
`<station tag>,recipe,champion`. When the previous champion has a note, `--supersedes <path>`
records it in the new note for the retro to act on. The script never runs the command: the retro
files the note on the operator's yes (`RETRO.md` Layer 2), never a cook.

## Station settings

A station can declare its own settings, so a concern that belongs to one kind of work lives in
that station's files instead of becoming a Brigade key. A station's settings belong to that
station, and Brigade itself declares none. Three fields work together:

- `settings` declares each setting: a dotted `name`, an optional `type` (`enum`, `string` or
  `number`) and `values`, a `default` and a one-line `description`.
- `overrides` lists profile changes: `when` a setting's value is `in` a list, `set` merges a
  fragment into the station's fields. Kinds merge by `id` and resources by `name`, so a fragment
  names only what changes: a kind's `id` and its new `gate`, without restating its `agent`.
- `stationSettings` holds the values you pick, in any layer, under the station id. A dotted
  name maps onto nested JSON.

A made-up example: a `lights` station for a holiday light show declares whether a show may
drive the real controller during review, and turns on a stricter gate when it may. The
declarations sit in `brigade.config-lights.json`; the chosen value can sit in any layer:

```json
{
  "settings": [
    { "name": "preview.target", "type": "enum", "values": ["simulator", "controller"],
      "default": "simulator", "description": "Where a show plays during review." }
  ],
  "overrides": [
    { "when": { "setting": "preview.target", "in": ["controller"] },
      "set": { "kinds": [{ "id": "show", "gate": ["./scripts/check-show --strict"] }] } }
  ]
}
```

The value, in `.brigade/config.local.json` or any other layer:

```json
{ "stationSettings": { "lights": { "preview": { "target": "controller" } } } }
```

`brigade-config get stationSettings.lights.preview.target` prints the value and the layer it
came from, or the declared default. `doctor` fails an undeclared setting, a value outside
`values`, a `number` setting whose default or value is not a number, and an override that
names an unknown setting. It checks an override's `set` on its own only for types and unknown
keys, then checks the station as it would be with the override merged in, so a fragment that
adds a kind with no `agent` fails. When an override is on,
`brigade-config get kinds --json` names it as the source, like
`override:preview.target=controller`.

## Jobs

A kind whose work is a long local job (a render, a transcription, a model run) names the proxy
as its agent: `"agent": "brigade:brigade-proxy"` and `"heavyAgent": "brigade:brigade-proxy-heavy"`
(`TIERS.md` § Proxy rungs). Its items carry a run recipe instead of a code packet: the plan item
sets `recipe`, the `recipe_sha256` locked at plan approval, and the `resources` it leases
(`SCHEMAS.md` § run_recipe and § plan).

Execute launches the job and returns with the item `running` (`EXECUTE.md` § Jobs run by a
proxy). `scripts/brigade-job` starts each job detached in its own process group and tracks it
through files in `.brigade/dishes/<dish>/runs/<id>/`: `pid`, `started`, `heartbeat` and
`exit`. The wrapper that writes them is a per-job process that ends with its job, not a
daemon. `brigade-job watch --all` runs as a session monitor and prints a line when a job
changes state; the session then resumes the item. A dead, stalled or timed-out job fails its
item, and the ladder decides any retry.

For job items, the proxy acts on the station's `resources` (one `brigade-coord res-acquire`
per declared resource, with its kind, limit and unit) and `corrections` (only those the recipe
lists, within their bounds). A proxy measures against the recipe's thresholds and never judges
quality; reviewers keep that.

## Kinds and routing

`kinds` is a list keyed by `id`. A plan item's `kind` names one of its station's kinds, and a
kind with `enabled: false` is not offered. Execute looks the kind up in the resolved settings and
dispatches the item to that kind's `agent`, or its `heavyAgent` when the item is heavy, up the
kind's own `ladder` when it has one and the tier's ladder otherwise. A kind with `heavy: true`
starts on the heavy rung. The gate for an item is the first that is set: its kind's `gate`, then
its station's gate, then the dish gate. One dish can mix kinds. An item with no kind, or a station
with no kinds, routes exactly as the code fleet does today (`EXECUTE.md`).

## Champion review

A kind with `compare.mode: champion` judges new work, the challenger, against the best output so
far for one dimension of the quality bar, the champion. Execute drives it through
`scripts/brigade-champion`; nothing here is done by hand.

1. `prepare` checks the bar's metric gates against the item's metrics report. A failing gate
   ends the review: no pairing, no judges. Otherwise it writes the pairing file and links each
   side's pack under a neutral name, `packs/q1-A` and `packs/q1-B`, so a judge cannot tell
   the champion from its path. A seeded random number picks the sides, so a rerun with the same
   seed gives the same sides. With no champion yet there are no pairs.
2. Judges score A against B through the bar, one verdict per lens, `<pair_id>.md` or
   `<pair_id>--<lens>.md`, never seeing the pairing file.
3. `decide` maps A and B back to challenger and champion and averages the challenger's lead on
   each dimension.
4. `record` promotes a win to `champions/<target>.md` (`SCHEMAS.md` § champion).

The pairing file (`compare/<item>/pairing.json` in the dish) holds `item`, `target`, `seed`,
`champion` (null for none), `challenger`, `challenger_pack`, `champion_pack` and `pairs`, each
`{ pair_id, a, b, a_pack, b_pack, a_pack_source, b_pack_source, champion_side }`, where
`a_pack` and `b_pack` are the neutral links and the `_source` keys the real packs. Only
execute and `decide` read it; handing it to a judge breaks the blind.

The decision, in order: the challenger loses when any metric gate fails, when any dimension drops
by 1.0 or more on average, or when it shows a blocker the champion does not. Otherwise it wins
when the target dimension rose on average, loses when it fell, and ties when it did not move. A
tie keeps the champion. The first challenger with every gate passing becomes the first champion.

A command judge (`compare.command`) is run as
`<command> --bar <bar> --a <packA> --b <packB> --lens <lens id> --out <verdict path>`. Exit 0
means the verdict was written, 3 means the judge is unavailable (try the fallback), anything
else is a judge error. Before `review.compare.gating` is set, score the judge with
`brigade-judge-score` on pairs with known answers.

Any station command (a station's gate, `kinds.verify`, a metric, a correction, a compare or
fallback judge, a media adapter or local judge setting) may name the plugin's own scripts as
`"${CLAUDE_PLUGIN_ROOT}/scripts/..."`. That variable is often empty in a workflow agent's or
subagent's shell, so execute puts the plugin folder (two levels up from the validator the
planner passes) in its place before handing the command on, and the scripts put in their own
plugin folder before running one. A command that does not name the variable runs as written.

On a win the store keeps the new champion under `champion` and moves the old one to
`superseded`, which is never pruned. The old champion stays on disk and in `previous`, so the
human can revert at handoff.

## Lessons

A station's lessons are heuristics filed under its tag: `knowledge.tag`, else `station-<id>`. A
`station-{station}` segment in `kb.search_args` or `kb.ingest_args` expands to that tag on the
active station and drops out on code (`CONFIG.md`), so station lessons are filed and searched
apart from code lessons. At dish start the Planner runs the station-tagged search and reads the
station's guidance with `brigade-config station guidance <id>`, which carries the lessons a
brain-upgrade pass absorbed under a `## Lessons` heading. That pass (`RETRO.md` Layer 3) writes
lessons only into the guidance file of a station the plugin ships, `config/config-<id>.md` in
the plugin source, never into the shared skill, and skips team and personal stations, whose
owners keep their own guidance. A guidance file is prose for the Planner: `doctor` accepts any
text in it, a `## Lessons` section included.

## Packets

A packet for a station other than code follows the universal P and D rules in `DECOMPOSE.md`,
plus the station's own rules (`packet.rules`, numbered under `packet.rulePrefix`), under its
`packet.sizeBar`. Its shape comes from `packet.template`, which replaces the sections of
`templates/work-packet.md` marked `(code)`. The cook and inspector agents
(`../../agents/brigade-cook.md`, `../../agents/brigade-cook-heavy.md`,
`../../agents/brigade-inspector.md`) skip steps marked `(code)` on such a packet. The Verify step, real evidence and the inspector gate stay.

## Handoff

`handoff.review` lists what the human reviews. `handoff.apply` names one step that changes
the world (a host, a controller, a purchase): a `dryRun` command, the `command` itself and its
`effects` (`none`, `reversible` or `physical`). The handoff shows the recorded dry-run output
and the command; the fleet never runs it. The human checkpoints stay two: plan approval and
handoff. Full rules: `HANDOFF.md` § 4.

## Worktree root

Every station works in git, and every cook works in a worktree. The `worktreeRoot` setting
picks where worktrees go (default `.brigade/worktrees` in the repo); `brigade-config get
worktreeRoot` prints the absolute path in use. When the repo's build tool scans the whole tree
(a project graph, a workspace glob), set `worktreeRoot` outside the repo or remove landed item
worktrees before a full gate: nested worktrees once joined a project graph and broke the gate.

## Station agents

A station can ship its own agents. A station agent is named `brigade:<station>-<role>`, with
role `cook`, `inspector`, `critic` or `scout` (for example `brigade:lights-cook`), and it
gets the same end-of-run artifact check and turn budget as the shipped agents.

A kind may also define its agent inline with `agentSpec` instead of shipping a file. The Claude
Code hooks module registers it at session start as the kind's `agent`, `brigade:<name>`, hides
it from the model's agent listing when `offered` is `false`, and gives it the same end-of-run
artifact check as the shipped agents when its name ends in `-cook`, `-inspector`, `-critic` or
`-scout`. `doctor` checks the name, refuses a name a shipped agent already has, and needs a
non-empty prompt file and description. Without the hooks module (Codex, or an older Claude Code)
the agent does not exist: `doctor` still passes, but each rung that names it fails with no result,
so the item climbs its ladder to the kind's `heavyAgent` (the tier's heavy cook when it names
none), and is blocked once the ladder runs out. Shipped agents stay files; the code station
never uses `agentSpec`.

## Onboarding

`/brigade:onboard` asks which station a repo works in, from the stations `brigade-config
stations` lists, and records the pick as `- station: <id>` under `## Repo`. A folder that is
not inside a git work tree is offered `git init` first, and only after the operator agrees.

## The artifact store

Outputs too large for git (renders, frames, datasets) go to the artifact store through
`brigade-store`, never into a commit. A cook runs `brigade-store put <file> --class <c> --dish
<dish> --by <item> --name <declared output>` and lists the row in its report's `artifacts`
(`SCHEMAS.md` § report); `brigade-scope --report` then checks each name against the item's
`outputs`. The store lives at `store.root` (default `.brigade/store` in the main checkout,
shared by every worktree) and is plain files: content by sha256, an append-only manifest, and
free-text labels in a file beside it.

Every stored object carries a retention class. `source`, `final`, `champion`, `superseded`
and `evidence` are never pruned; only `intermediate` and `lost` can be. The disk budget is the
station's `storage.budgetGb` when set, else `store.budgetGb`; `brigade-store du` and
`brigade-status` measure against it and warn at 90%. Read the root and the budget through
`brigade-config` (`get store.root` prints the absolute path), never from a file.

## The busser

The busser cleans up after finished dishes on every station: item worktrees under the
worktree root and branches proven merged, plus dish scratch. It runs a dry run first, removes
only what the dry run proves safe, and refuses dirty or unmerged work and lists it.

With an artifact store, it also prunes the `intermediate` and `lost` objects a finished dish
stored after it started, through `brigade-store prune`, and records the bytes in
`extra.bytes_freed_store`. It never touches `source`, `final`, `champion`, `superseded` or
`evidence` objects, or anything stored before the dish began. Caches the plan lists under
`disposable_caches` (approved with the plan) are removed; any other cache under the store's
`cache/` folder is only listed with its size. `extra.budget_used_pct` is measured against the
store's budget when one is set, with `budget_warning` at 90% or more.

## Not acted on yet

`doctor` checks every field in the table, but these still change nothing when set:

- `kinds.evidence`, `kinds.forbid` and `kinds.prompt`: no script, workflow or hook reads them,
  and execute adds no kind prompt to an agent's. Quote what an item needs into its packet.
- `kinds.metrics`, beyond the quality bar's metric gates: a job item's proxy measures the metrics
  its recipe lists, not its kind's, and nothing enforces `required`. Copy the metrics an item needs
  into its recipe or packet.
- `kinds.rubric`: `brigade-rehearse` counts a kind with a rubric as one a reviewer can verify,
  but no reviewer is handed the rubric.
- `storage.classes` and `storage.minFreeGb`: the store keeps its own fixed retention classes and
  checks no free disk.

Setting them is safe; they change nothing until their mechanism lands.

These act:

- `resources`: execute leases each one an item names through `brigade-coord res-acquire`, for
  cooks and job items alike (see Jobs).
- `corrections`: execute hands a job item's proxy the station's correction commands, and the
  proxy applies only those its recipe lists, within their bounds.
- `knowledge.tag`: the tag a `station-{station}` segment in `kb.search_args` and
  `kb.ingest_args` expands to, and the tag `brigade-ledger note` files a champion's note under
  (see Lessons).
- `storage.budgetGb` is the store's disk budget (see The artifact store), and `/brigade:onboard`
  writes `storage.patterns` into a `# brigade store` block in `.gitignore`.
- `review.lenses`: `brigade-pr redteam` adds the active station's lenses to the red-team brief,
  after the `review.redTeam` lenses.
- `kinds.compare` and `review.bar`: execute runs champion review through `brigade-champion` (see
  Champion review), judging against the bar the plan locks, which starts from `review.bar`.
- `review.outputsRead`: with `metadata`, execute's comparative review and an outputs review read
  only the outputs' metadata, never the media itself.
