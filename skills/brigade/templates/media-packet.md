# Media packet template

The media station's packet shape. It replaces the `(code)` sections of `work-packet.md`
(Contracts, Preconditions and hazards, Conventions); Goal, Current behavior, Steps, Acceptance
criteria and Out of scope keep their place. Hold every packet to the universal P and D rules and
to the media rules V1 to V6 in `media-rules.md`, under the station's size bar (at most 3 files
and about 120 changed lines of scripts or recipes per packet).

Cooks never see this file. Write each section into the packet itself.

## <item-slug> - <one sentence: the output this item makes or fixes>

- kind: <identity | plate | keyframe | i2v | v2v-insert | asset3d | layout | comp | restore | audio | assembly | qa>
- experiment: <id, or none>
- variables: <the variables this run changes on purpose, or "none: fixes one local defect">
- locks: <the things this item must keep fixed, such as the identity reference or the plate>
- resources: <gpu GB, blender, disk GB, from the station's resources>
- budget: <the most runs and the most wall time this item may spend>
- premise: <the one fact this packet relies on, and the command that proves it>

### Inputs

Store ids with their hashes, never paths into someone's working folder.

| input | store id | sha256 | what it is |
| --- | --- | --- | --- |
| plate | <store:id> | <hash> | <one line> |

### Recipe

The full recipe, never a delta from another run: tool, model and its version, every parameter
(size, frames, steps, seed, guidance, strength, masks, prompts), and the inputs by store id. A
reader must be able to repeat the run from this section alone.

### Command

The exact command the runner starts, checked at plan time (the Planner ran its probe or a dry
run and pasted the output below it). A command that was not checked is not a command yet.

### Outputs

| output | path or store id | retention class |
| --- | --- | --- |
| <name> | <path> | <champion, final, evidence or intermediate> |

### Acceptance

Mechanical, measured with `brigade-media-check` and gated on thresholds:

| metric | threshold | required |
| --- | --- | --- |
| <metric id> | <threshold> | <yes or advisory> |

Judged, scored against the station's quality bar by a comparative judge, never by the cook:

- <bar dimension>: <what a win looks like for this item>

### Declared variables

For an experiment only: the design (one variable, full or fractional factorial), each variable
with its levels, and what stays fixed. A challenger that changes anything not listed here fails
review (V3).
