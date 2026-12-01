// The brigade config contract: what a config file or station file may hold, and the JSON
// that `brigade-config resolve --json` and `brigade-config stations --json` print.
//
// Keep these two outputs stable. Another project vendors this file, so a change here is a
// change to a published interface: add optional fields freely, but never rename, retype or
// remove one without a version bump and an upgrade note.
//
// brigade-config checks the resolved config against the same shapes at run time (doctor, and
// `valid` and `problems` in resolve --json). Every top-level key brigade-config's built-in
// defaults hold (config/config.json) is valid too; they are typed loosely here for now.

/** A station or work-item kind id: lowercase kebab-case, like `render-check`. */
export type KebabId = string

/** An agent type, such as `brigade:brigade-cook`. */
export type AgentRef = string

/** One kind of work item in a station and how the fleet handles it. */
export interface Kind {
  id: KebabId
  /** The agent that cooks this kind. */
  agent: AgentRef
  /** The agent for the heavy rung. */
  heavyAgent?: AgentRef
  /** Start this kind on the heavy rung. */
  heavy?: boolean
  /** Words in a packet that make an item of this kind heavy. */
  triggers?: string[]
  /** Gate commands. Never empty: a kind cannot drop verification. */
  gate?: string[]
  /** Evidence kind ids a report for this kind must carry. */
  evidence?: string[]
  /** How a non-shell Verify runs, and a cheap command that proves it can. */
  verify?: { runner: string; probe?: string }
  /** true, or a path to a rubric, when a reviewer judges this kind against a rubric. */
  rubric?: boolean | string
  /** Path to extra prompt text for this kind's cook. */
  prompt?: string
  metrics?: Array<{ name: string; command: string; threshold: number | string; required?: boolean }>
  /** Shortcuts a cook must never take for this kind. */
  forbid?: string[]
  /** Champion versus challenger review. The object form names exactly one judge. */
  compare?: 'none' | 'champion' | {
    mode: 'champion'
    agent?: AgentRef
    command?: string
    requireLabels?: string[]
    fallback?: { agent?: AgentRef; command?: string }
  }
}

/** A setting a station declares; the chosen value lives at stationSettings.<station>.<name>. */
export interface StationSetting {
  /** A dotted name. One setting's name is never a prefix of another's. */
  name: string
  type?: 'enum' | 'string'
  values?: string[]
  default: unknown
  description: string
}

/** The station fields. A station file holds any of them, plus any other config key. */
export interface StationFields {
  kinds?: Kind[]
  evidence?: { kinds?: Array<{ id: KebabId; patterns: string[] }> }
  packet?: { template?: string; rules?: string; rulePrefix?: string; sizeBar?: { files: number; lines: number } }
  handoff?: {
    review: string[]
    apply?: { dryRun: string; command: string; effects: 'none' | 'reversible' | 'physical' }
  }
  resources?: Array<{ name: string; kind: 'mutex' | 'capacity' | 'budget'; limit?: number; unit?: string }>
  storage?: { classes?: unknown; budgetGb?: number; minFreeGb?: number; patterns?: unknown }
  review?: {
    lenses?: Array<{ id: string; title: string; lens: string }>
    bar?: unknown
    outputsRead?: 'full' | 'metadata'
    [key: string]: unknown
  }
  knowledge?: { tag?: string }
  corrections?: Array<{ name: string; command: string; bounds: unknown }>
  settings?: StationSetting[]
  /** Profile changes switched on by a setting's value, applied after the settings resolve. */
  overrides?: Array<{ when: { setting: string; in: string[] }; set: Partial<StationFields> }>
}

/** The busser's settings: the cleanup role that sweeps finished dishes. */
export interface BusserSettings {
  /** brigade-status suggests a sweep once finished dishes hold more scratch than this many MB. */
  warnScratchMb?: number
  /** Keep a dish's scratch folders this many days after they last changed. A station may set it. */
  keepScratchDays?: number
  /** null warns on how full the disk is; a number warns on .brigade/ against this budget. A station may set it. */
  diskBudgetGb?: number | null
  /** A finished dish's own lease is released once its last heartbeat is this many hours old. */
  staleLeaseHours?: number
}

/** Where fleet transitions go: a file path or a command, one JSON line per transition. */
export interface Events {
  sink?: string
}

/** What one config file or station file (config-<station>.json) may hold. */
export interface BrigadeConfigFile extends StationFields {
  $schema?: string
  /** The active station. Ignored, and reported by doctor, in a station file. */
  station?: string
  busser?: BusserSettings
  events?: Events
  /** Values for each station's own settings: stationSettings.<station>.<dotted name>. */
  stationSettings?: Record<string, Record<string, unknown>>
  [key: string]: unknown
}

/** A problem doctor found, with the source (like `team:media`) and file it came from. */
export interface ConfigProblem {
  layer: string
  file: string | null
  problem: string
}

/** `brigade-config resolve --json` (and `station show [<id>]`). */
export interface ResolveOutput {
  config: BrigadeConfigFile & { station: string }
  /** Which source set each dotted key, like `team:media` or `userConfig`. */
  provenance: Record<string, string>
  layers: Array<{ layer: string; file: string | null; present: boolean }>
  /** The file behind each source that was found. */
  origins: Record<string, string>
  station: { id: string; from: string; files: string[]; guidance: string[] }
  valid: boolean
  problems: ConfigProblem[]
}

/** `brigade-config stations --json`, read from file names without resolving each station. */
export interface StationsOutput {
  active: string
  stations: Array<{
    id: string
    active: boolean
    /** Each file that defines the station, with its source, like `defaults:code` or `team:java`. */
    files: Array<{ source: string; file: string }>
    hasGuidance: boolean
    guidance: Array<{ source: string; file: string }>
    /** The kind ids its files define or change. */
    kinds: string[]
  }>
}
