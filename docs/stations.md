---
title: Stations
description: Set Brigade up for a kind of work other than code, and see what changes and what never does.
---

Brigade was built to cook code. A station lets the same fleet work on another kind of task,
such as planning documents or a holiday light show, with the agents, checks and handoff that
suit that work. If you never set a station, nothing changes: every dish runs as the built-in
`code` station, which is today's fleet exactly.

## What a station holds

A station is a named block of settings. It can say:

- which **kinds** of work item it has, and which agent cooks each kind
- what proves an item of each kind done (its **gate**) and what counts as evidence
- which kinds start on the stronger model, and what makes a kind hard
- what a **work packet** looks like, and the station's own packet rules and size limits
- what you review at **handoff**, and the one apply step you run yourself afterwards
- settings that only this station cares about

The full field list lives in
[`skills/brigade/STATIONS.md`](../skills/brigade/STATIONS.md). `brigade-config profile-fields`
prints every accepted field name.

## Defining one

A station is a profile of your normal [config](configuration.md#stations): a file named
`config-<id>.json` next to a config file you already have, holding only the settings that
change for that kind of work, plus an optional `config-<id>.md` with guidance for the Planner.
Put a station in your home folder to use it in every repo, `~/.brigade/config-planning.json`:

```json
{
  "kinds": [{ "id": "plan-doc", "agent": "brigade:brigade-cook", "gate": ["./scripts/check-plan"] }]
}
```

Commit it at a repo root as `brigade.config-planning.json` to share it with your team. Tune it
for one repo in `.brigade/config.local-planning.json` without restating it:

```json
{ "kinds": [{ "id": "plan-doc", "heavy": true }] }
```

Files for the same station merge, and kinds merge by `id`, so the local file adds `heavy` and
keeps the agent and gate. Brigade checks the merged result as a whole, so a kind left with no
agent or no gate fails `brigade-config doctor`.

The plugin ships four language stations you can use as they are or copy: `java` (Maven, with
the wrapper when the repo has one), `python` (uv, pytest and ruff), `typescript` (bun or npm,
whichever the lockfile names, with `tsc` and the repo's test script) and `kotlin` (Gradle,
with the wrapper when the repo has one). All four only add to code.

## Example text stations

Two more shipped stations show work that is not code at all. Both keep everything as text in
git and need no store and no leases.

- **`home`** plans a smart home: a device inventory, plans for routines, and automation
  files. An automation that acts on a lock, a door, an alarm or heating starts on the stronger
  model. At handoff you run `./scripts/apply-home` yourself to install the automations.
- **`lights`** plans a holiday light show: a channel map, a cue sheet per song and a schedule.
  A show that times cues across more than one controller starts on the stronger model, and
  wiring changes always do. At handoff you run `./scripts/upload-show` yourself, and Brigade
  says plainly that it switches real lights.

Each one expects a check script in your repo (`./scripts/check-home` or `./scripts/check-show`)
as its gate; its guidance file, shown by `brigade-config station guidance <id>`, says what the
check must catch. Copy either one into `~/.brigade/` or your repo and change what fits your
house.

## Picking one

The first of these wins: `--station <id>` on a `brigade-config` command, the
`BRIGADE_STATION` environment variable, and a `station` key in your config. The menu always
passes a value along, so its own default, `code`, counts as no pick and a station your repo
config names still wins. That key can come
from `- station: <id>` under `## Repo` in `.brigade/config.md`, your global file, the
**Default station** row in the plugin's `/config` menu, the team file or your local file, with
later ones winning. With none of them, the station is `code`. The menu lists the stations the
plugin ships; pick a team's own station in a config file.

A plan names its station with `station: <id>` in its frontmatter, and a single plan item can
name its own, such as `station: java` for the one Java item in a dish that is otherwise
Python. That item gets its packet, gate and evidence from its own station; every other item
uses the dish's.

```bash
brigade-config stations                # the stations you have, their files, and the active one
brigade-config station show java       # one station's values, each with where it came from
brigade-config resolve --origins       # everything, with the source and file behind each value
brigade-config doctor                  # checks every station file and the merged result
```

Everything in Brigade reads station values from `brigade-config`, never from your files
directly.

## How a dish changes

- **Routing.** Each plan item's `kind` picks its agent and gate from the station. One dish can
  mix kinds. Items with no kind run as they do today.
- **Packets.** Packets follow the universal packet rules plus the station's own, and the
  station's packet template replaces the code-only parts of the standard one. The cook and
  inspector skip their code-only steps.
- **Hard work.** A kind can start on the stronger model (`heavy: true`) or list its own
  `triggers`; the Planner marks matching items heavy.
- **Handoff.** You see what the station says to review. If the station has an apply step, you
  get its recorded dry run and the command, and you run it. The fleet never applies work to the
  world.

## Lessons and recipes

A station keeps its lessons apart from code. Give your knowledge-base arguments a
`station-{station}` tag, as in `brigade,heuristic,active,station-{station}`, and Brigade fills in
the station's own tag (its `knowledge.tag`, or `station-<id>`), or drops it on code. At dish
start the Planner also searches the station's lessons and reads its guidance, and the retro
reports the station's metrics and tags each lesson it proposes with the station. When a lesson
earns a place in the plugin, it goes into that station's guidance, never the shared skill.

A station that experiments can record every run in a recipe ledger with
`brigade-ledger append`, check that each run changed only the variables its experiment declared
with `brigade-ledger lint`, and turn a winning recipe into a knowledge-base note with
`brigade-ledger note`. See [Scripts](scripts.md#brigade-ledger).

## What never changes

- You still have exactly two checkpoints: approve the plan, review the handoff.
- Every item still passes the inspector, with real command output as evidence. No station can
  skip the acceptance pass or the evidence requirement.
- Work still lives in git, and every cook works in its own worktree. The `worktreeRoot`
  setting picks where worktrees go (default `.brigade/worktrees`).

## Extras in Claude Code

Claude Code sessions with Brigade's hooks module get a few extras on top of the scripts. Claude
Code builds without the hooks module work the same without them.

- **Station guide.** When your repo's station is not `code` and has a `config-<id>.md`, the
  brigade skill loads with that guidance already appended, so the Planner reads it once.
- **Inline agents.** A kind can define its agent in the station file with `agentSpec` instead of
  shipping an agent file; the module registers it when the session starts.
- **Guards.** Subagents may not force-delete branches, force-remove worktrees or `git clean -fdx`,
  and a station's `toolGuard` (such as the media station's local-only privacy) is enforced for
  every subagent.
- **Jobs.** While a dish is open the status line shows `station: <id>, <n> jobs`, and the session
  is told once when each long job ends.
- **Typed tools.** `mcp__brigade__brigade_config`, `mcp__brigade__brigade_station` and
  `mcp__brigade__busser_dry_run` answer with the same JSON as the scripts, read-only.

## Fleet placement

A kind can say where each of its operations runs. `execution.cook`, `execution.job` and
`execution.verify` each take a `placement` (`local`, `prefer-fleet` or `fleet`) and a `requires`
block listing what a machine must offer, such as its OS, tools, labels, CPU or RAM. A station
file never names a host: `fleet:mac1` is refused, and the fleet module picks a machine that
meets `requires`. A kind with an `agentSpec` cannot use `fleet`.

A resource can carry `workerResource { resource, factor }` to bind it to something a worker
machine reports (`gpu`, `vram`, `cpu`, `ram`, `disk` or `host-mutex`). The binding is never
guessed from the resource's name, and `factor` converts units.

```json
{
  "kinds": [
    {
      "id": "render",
      "agent": "brigade:brigade-proxy",
      "execution": { "job": { "placement": "prefer-fleet", "requires": { "labels": ["gpu"] } } }
    }
  ],
  "resources": [
    { "name": "gpu-slots", "kind": "capacity", "limit": 1, "workerResource": { "resource": "gpu", "factor": 1 } }
  ]
}
```

A kind with `execution.job` needs a proxy `agent`, since only proxy kinds run jobs. `kinds` and
`resources` are lists, each entry carrying its `id` or `name`.

Fleet machines in examples are `mac1`, `linux1` and `gpu1`.

## Media station

The plugin ships a `media` station for short video. Pick it with `--station media` or
`- station: media` in `.brigade/config.md`. Generation kinds (identity, keyframe, i2v,
v2v-insert, restore, audio) run on the proxies and go through champion review; scripting kinds
(plate, asset3d, layout, comp, assembly) and qa run on the media cook. Every metric comes from
`scripts/brigade-media-check`, which uses ffmpeg and local tools only and never a hosted service.

Whether pictures may reach a hosted model is the station's own setting, and the default keeps
everything on your machine:

```json
{ "stationSettings": { "media": { "privacy": { "hostedJudging": "local-only" } } } }
```

`local-only` judges with a local runner, reviews read metadata only, and refuses image and
video reads for every subagent. `people-free-only` lets outputs labelled `people-free` go to the
hosted critic. `allowed` sends contact sheets to it. `brigade-config station show media` lists
every setting with its default.

### media-cook

`brigade:brigade-media-cook` (haiku) implements scripting packets with ffmpeg, headless Blender
and edit scripts. It never opens an image or video file; it works from scripts and metric lines,
so creative judgement stays with the plan and the critics.

### media-critic

`brigade:brigade-media-critic` (sonnet) compares two evidence packs labelled only A and B against
the dish's quality bar through one lens, and writes a comparative verdict. It never knows which
side is the current best.

### media-qa

```bash
brigade-media-check qa clip.mp4 --spec '{ "width": 1080, "height": 1920, "fps": 24, "duration_s": [5, 30], "black_frames": 0, "frozen_frames": 0, "cuts": 0, "loudness_lufs": [-16, 1], "true_peak_dbtp": -1 }'
brigade-media-check qa clip.mp4 --spec spec.json --cmd "<the recipe command>"
```

Checks size, frame rate, frame count, duration, black and frozen frames, cuts inside one shot,
loudness and true peak with ffprobe and ffmpeg, and prints one JSON line per metric with
`pass`. With `--cmd` it also fails a frame-rate chain that uses minterpolate. Exit 1 means a
check failed; exit 3 means ffmpeg is missing. `brigade-media-check metrics` lists every metric
id with its unit and how its threshold reads.

### media adapters

`wer` (word error rate from a local Whisper), `syncnet` (lip sync offset and confidence) and
`identity` (similarity to a reference from local image embeddings) are optional. Each prints a
metric line, or `{ "name": ..., "unavailable": "<reason>" }` with exit 3 when its local tool is
missing, which counts as a missed metric. To turn them on:

- `wer`: install `mlx_whisper` so it is on your PATH; it uses the Whisper weights you already
  have. `--transcript <file>` skips the model and scores a transcript you have.
- `syncnet`: install a lip sync model that prints `AV offset` and `Confidence` lines and set
  `stationSettings.media.adapters.syncnet` to its command (it gets the clip in `MEDIA_CLIP`).
- `identity`: set `stationSettings.media.adapters.identity` to a command that prints a cosine
  similarity for the images in `IMAGE_A` and `IMAGE_B`.

### sync-offset

```bash
brigade-media-check sync-offset clip.mp4 measurements.json --max-ms 120 --out fixed.mp4
```

Fits the measured offsets (`{ "windows": [{ "t_s": 0, "offset_ms": 80 }] }`) to a drift and
delays the picture by the growing amount. It refuses, with exit 2 and no output, a correction
larger than `--max-ms`.

### beat-align

```bash
brigade-media-check beat-align music.wav beats.json marks.json --max-stretch 6 --out bed.wav
```

Re-times a music bed so each beat (`{ "times_s": [...] }`) lands on its narration mark, segment
by segment. It refuses, with exit 2 and no output, any segment that needs more stretch than the
percent allowed.

### media-local-judge

`brigade-media-check judge --bar <bar> --a <pack> --b <pack> --lens <id> --out <verdict.md>`
compares two packs through one lens with a vision runner on your machine and writes a
comparative verdict. Brigade ships no model: set `stationSettings.media.judge.localCommand` to
your runner. The `BRIGADE_JUDGE_LOCAL_CMD` environment variable, when set, takes precedence
over that setting. With no runner it exits 3, "judge unavailable", and champion review is skipped.

By default the judge scores each pack on its own (`judge.mode: separate`). It calls the runner
once per pack with `JUDGE_MODE=single`, the pack's image in `JUDGE_IMAGE` and a prompt in
`JUDGE_PROMPT_FILE` that describes one picture and the bar's anchors and blockers, and never
mentions another image. The runner prints
`{ "scores": [{ "dimension": "<id>", "score": 1-5 }], "blockers": ["<what it saw>"] }`. The judge
then compares the scores: A wins when its mean score beats B's by at least `judge.tieMargin`
(0.5 unless you set it), B wins the other way, and anything closer is a tie. Because neither
call knows which side it is scoring, swapping the packs always mirrors the result.

```json
{ "stationSettings": { "media": { "judge": { "localCommand": "/path/to/runner", "mode": "separate", "tieMargin": 0.5 } } } }
```

`judge.mode: pairwise` shows the runner both images at once, in `JUDGE_IMAGE_A` and
`JUDGE_IMAGE_B`, and reads `{ "outcome": "A" | "B" | "TIE", "scores": [...], "blockers": [] }`.
Small local models favour whichever image comes first (one picked A in every comparison it was
given), so keep pairwise for runners that pass `brigade-judge-score` with swapped pairs. Your
runner must handle `JUDGE_MODE=single` either way; `--mode` and `--tie-margin` override the
settings for one run.

## Onboarding and cleanup

`/brigade:onboard` offers the stations you have and records your pick. In a folder with no git
yet, it offers `git init` and waits for your yes.

The busser cleans up after finished dishes on every station: merged worktrees and branches and
dish scratch. It always shows a dry run first and never removes dirty or unmerged work.
