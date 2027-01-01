// The brigade config contract: what a config file or station file may hold, and the JSON
// that `brigade-config resolve --json` and `brigade-config stations --json` print.
//
// Keep these two outputs stable. Another project vendors this file, so a change here is a
// change to a published interface: add optional fields freely, but never rename, retype or
// remove one without a version bump and an upgrade note.
//
// This file is the source of truth for the config. scripts/brigade-schema turns BrigadeConfig
// into schemas/brigade-config.schema.json, and brigade-config checks every file and the whole
// resolved config against that schema at run time (doctor, and `valid` and `problems` in
// resolve --json). Core objects that other tools extend keep an open index signature.

/** A station or work-item kind id: lowercase kebab-case, like `render-check`. */
export type KebabId = string

/** An agent type, such as `brigade:brigade-cook`. */
export type AgentRef = string

/**
 * An agent a station defines inline instead of shipping an agents/*.md file. The Claude Code
 * hooks module registers it at session start as the kind's `agent`, which must read
 * `brigade:<name>`. Without that module (Codex, or an older Claude Code) the agent does not exist.
 */
export interface KindAgentSpec {
  /** When to hand work to this agent: the line the model reads in its agent listing. */
  description: string
  /** Path to a markdown file holding the agent's whole system prompt, relative to the file that set it. */
  prompt: string
  /** Tools the agent may call. Absent means every tool the parent session has. */
  tools?: string[]
  /** Tools the agent may never call. */
  disallowedTools?: string[]
  /** An alias like sonnet or opus, a full model id, or inherit. */
  model?: string
  /** How hard the agent thinks. */
  effort?: 'low' | 'medium' | 'high' | 'xhigh' | 'max'
  /** false keeps the agent out of the model's agent listing, so only execute dispatches it. Defaults to true. */
  offered?: boolean
}

/** What an operation needs from a machine. Checked by the fleet module's validators. */
export interface FleetRequires {
  executionOS?: Array<'linux' | 'macos' | 'windows'>
  agent?: string
  account?: string
  tools?: string[]
  labels?: string[]
  cpu?: number
  ramGiB?: number
  scratchGiB?: number
  wallMinutes?: number
  display?: boolean
  gpu?: unknown
}

/** Where one operation of a kind runs and what it requires. A station never pins a host. */
export interface ExecutionPlacement {
  /** local, prefer-fleet or fleet. */
  placement?: string
  requires?: FleetRequires
}

/** Where each operation of a kind runs. */
export interface KindExecution {
  cook?: ExecutionPlacement
  job?: ExecutionPlacement
  verify?: ExecutionPlacement
}

/** Binds a station resource to one a worker machine reports. */
export interface WorkerResource {
  resource: 'gpu' | 'vram' | 'cpu' | 'ram' | 'disk' | 'host-mutex'
  /** Unit conversion, a positive number. Defaults to 1. */
  factor?: number
}

/** One kind of work item in a station and how the fleet handles it. */
export interface Kind {
  id: KebabId
  /** The agent that cooks this kind. */
  agent: AgentRef
  /** The agent for the heavy rung. */
  heavyAgent?: AgentRef
  /** false switches the kind off, so a later source can drop a kind an earlier one added. */
  enabled?: boolean
  /** Start this kind on the heavy rung. */
  heavy?: boolean
  /** The cook ladder for this kind, as agent types tried in order, in place of the tier's ladder. */
  ladder?: AgentRef[]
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
  /** The kind's agent, defined inline and registered at run time instead of shipped as a file. */
  agentSpec?: KindAgentSpec
  /** Where each operation runs and what it requires. */
  execution?: KindExecution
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
  /** A number setting's default and chosen value must be numbers. */
  type?: 'enum' | 'string' | 'number'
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
  resources?: Array<{ name: string; kind: 'mutex' | 'capacity' | 'budget'; limit?: number; unit?: string; workerResource?: WorkerResource }>
  storage?: { classes?: unknown; budgetGb?: number; minFreeGb?: number; patterns?: unknown }
  /**
   * Tool calls refused for subagents while this station is active: a Read of a file whose path
   * matches denyReads, or any tool whose name matches denyTools. Patterns are case-insensitive
   * regular expressions. The main session is never guarded.
   */
  toolGuard?: { reason: string; denyReads?: string[]; denyTools?: string[] }
  review?: {
    compare?: Partial<ReviewCompare>
    lenses?: Array<{ id: string; title: string; lens: string }>
    bar?: unknown
    outputsRead?: 'full' | 'metadata'
    [key: string]: unknown
  }
  knowledge?: { tag?: string }
  corrections?: Array<{ name: string; command: string; bounds: unknown }>
  settings?: StationSetting[]
  /** Profile changes switched on by a setting's value, applied after the settings resolve. */
  overrides?: Array<{ when: { setting: string; in: string[] }; set: StationFragment }>
}

/**
 * A kind as an override fragment gives it: every field optional. The fragment merges into the kind
 * with the same id, so it names only what changes; a kind the station does not have yet still
 * needs an agent once merged, and doctor checks that.
 */
export interface KindFragment {
  id?: KebabId
  agent?: AgentRef
  heavyAgent?: AgentRef
  enabled?: boolean
  heavy?: boolean
  ladder?: AgentRef[]
  triggers?: string[]
  gate?: string[]
  evidence?: string[]
  verify?: { runner?: string; probe?: string }
  rubric?: boolean | string
  prompt?: string
  agentSpec?: Partial<KindAgentSpec>
  execution?: KindExecution
  metrics?: Array<{ name?: string; command?: string; threshold?: number | string; required?: boolean }>
  forbid?: string[]
  compare?: 'none' | 'champion' | {
    mode?: 'champion'
    agent?: AgentRef
    command?: string
    requireLabels?: string[]
    fallback?: { agent?: AgentRef; command?: string }
  }
}

/**
 * What an override merges into its station: any piece of the station fields apart from settings
 * and overrides, with nothing required at any depth. The merge fills the rest in from the
 * station, the same way one config layer patches another, and doctor checks the station as merged.
 */
export interface StationFragment {
  kinds?: KindFragment[]
  evidence?: { kinds?: Array<{ id?: KebabId; patterns?: string[] }> }
  packet?: { template?: string; rules?: string; rulePrefix?: string; sizeBar?: { files?: number; lines?: number } }
  handoff?: {
    review?: string[]
    apply?: { dryRun?: string; command?: string; effects?: 'none' | 'reversible' | 'physical' }
  }
  resources?: Array<{ name?: string; kind?: 'mutex' | 'capacity' | 'budget'; limit?: number; unit?: string; workerResource?: Partial<WorkerResource> }>
  storage?: { classes?: unknown; budgetGb?: number; minFreeGb?: number; patterns?: unknown }
  toolGuard?: { reason?: string; denyReads?: string[]; denyTools?: string[] }
  review?: {
    lenses?: Array<{ id?: string; title?: string; lens?: string }>
    bar?: unknown
    outputsRead?: 'full' | 'metadata'
    [key: string]: unknown
  }
  knowledge?: { tag?: string }
  corrections?: Array<{ name?: string; command?: string; bounds?: unknown }>
}

/** The busser's settings: the cleanup role that sweeps finished dishes. */
export interface BusserSettings {
  /** brigade-status suggests a sweep once finished dishes hold more scratch than this many MB. */
  warnScratchMb: number
  /** Keep a dish's scratch folders this many days after they last changed. A station may set it. */
  keepScratchDays: number
  /** null warns on how full the disk is; a number warns on .brigade/ against this budget. A station may set it. */
  diskBudgetGb: number | null
  /** A finished dish's own lease is released once its last heartbeat is this many hours old. */
  staleLeaseHours: number
  [key: string]: unknown
}

/** Resource leases: the holds runs take on shared things like a GPU, a render slot or a budget. */
export interface LeaseSettings {
  /**
   * Minutes an item waits for a resource that other dishes hold before execute reports it
   * blocked. Waiting on an item of the same run never times out, since that item always ends.
   * @exclusiveMinimum 0
   */
  waitMinutes: number
  /**
   * brigade-status marks a resource hold stale once its run's heartbeat is older than this many
   * minutes. Only a hint: a lease never expires on its own.
   * @exclusiveMinimum 0
   */
  staleAfterMinutes: number
  [key: string]: unknown
}

/** The artifact store: where large outputs live outside git, and how much disk it may use. */
export interface StoreSettings {
  /** The store folder. A relative path is read from the main checkout and ~ is your home folder. */
  root: string
  /** The disk the store may use, in GB; null sets no budget. A station's storage.budgetGb wins over it. */
  budgetGb: number | null
}

/**
 * Where fleet transitions go, one JSON line each: appended to a file, or written to the stdin
 * of a command given as argv (no shell). Sending never blocks the fleet; a failure produces one
 * warning. A command sink may only come from a personal source (global, local, the
 * environment or --set), never from the committed team files or a shipped station file, so a
 * cloned repo cannot make anyone run a command.
 */
export type EventSink = { file: string } | { command: string[] }

export interface Events {
  sink?: EventSink
}

/** How much process a dish gets. */
export type Tier = 'one-star' | 'two-star' | 'three-star'

/** An entry in a list that later sources merge by id. */
export interface IdEntry {
  id: string
  enabled?: boolean
  [key: string]: unknown
}

export interface Policy {
  scoutCap: number | null
  planCheck: 'always' | 'triggers' | 'never' | null
  retro: string | boolean | null
  heavyShareWarn: number
  /** True sends first attempts to the heavy cook at every tier, the old three-star ladder. */
  heavyFirst?: boolean
  /** Context size, in tokens, at which a planner finishes its wave, writes its ledger and resumes in a fresh session. A whole number from 20000 to 200000. */
  plannerContextBudget: number
  [key: string]: unknown
}

/**
 * Champion review: how many comparative critics run, whether the judge's outcome gates a
 * promotion, and the saved benchmark score that earns that right. Only the operator turns
 * gating on, and only after brigade-judge-score passes on the judge.
 */
export interface ReviewCompare {
  /** How many comparative critics run; null means one per station review lens. A whole number, 1 or more. */
  critics: number | null
  /** true lets the judge's outcome gate promotions; while false each promotion is marked judge unvalidated. */
  gating: boolean
  /** Path to a saved passing brigade-judge-score output; null when there is none. */
  scoreRecord: string | null
  [key: string]: unknown
}

export interface Review {
  /** Champion review settings. */
  compare: ReviewCompare
  dimensions: IdEntry[]
  redTeam: {
    required: boolean
    findingFormat: string
    ruleNamespace: string
    severities: Array<{ id: string; meaning?: string; [key: string]: unknown }>
    lenses: Array<{ id: string; title?: string; lens?: string; enabled?: boolean; [key: string]: unknown }>
    reviewerOrder: string[]
    reviewers: Record<string, { name?: string; bin?: string; model?: string; securityModel?: string; find?: string; review?: string; verify?: string; [key: string]: unknown }>
    [key: string]: unknown
  }
  /** Station review lenses, the station's quality bar and what reviewers may read of outputs. */
  lenses?: Array<{ id: string; title: string; lens: string }>
  bar?: unknown
  outputsRead?: 'full' | 'metadata'
  [key: string]: unknown
}

export interface PrTemplate {
  sections: Array<{ id: string; title?: string; kind?: string; required?: boolean; requiredWhen?: string; hint?: string; [key: string]: unknown }>
  validation: Array<{ id: string; run?: string; required?: boolean; paths?: string[]; [key: string]: unknown }>
  uiPaths: string[]
  size: { maxChangedLines: number; maxStackDepth: number; enforce: 'error' | 'warning'; exclude: string[]; [key: string]: unknown }
  [key: string]: unknown
}

export interface Writing {
  preset: string
  rules: Record<string, string[]>
  checks: Record<string, Record<string, unknown>>
  [key: string]: unknown
}

/** The whole resolved config: every key the built-in defaults hold, plus the station fields. */
export interface BrigadeConfig extends Omit<StationFields, 'review'> {
  $schema?: string
  /** The active station. Ignored, and reported by doctor, in a station file. */
  station: string
  tier: Tier
  mainBranch: string
  /** The model the Planner session should be on; null takes the tier's planning row. */
  plannerModel: string | null
  /** @minimum 1 */
  maxParallel: number
  workingMemory: boolean
  gate: string[]
  policy: Policy
  /** The agent type for each role; null means the role's built-in default. */
  models: {
    scout: string | null
    cook: string | null
    cookRetry: string | null
    cookHeavy: string | null
    inspector: string | null
    analyst: string | null
    design: string | null
    steward: string | null
    designer: string | null
    /** The proxy that runs a local job from a recipe; null means brigade:brigade-proxy. */
    proxy: string | null
    /** The heavy proxy rung; null means brigade:brigade-proxy-heavy. */
    proxyHeavy: string | null
    [role: string]: string | null
  }
  budgets: { enabled: boolean; softFraction: number; finalReserve: number; [key: string]: unknown }
  circuitBreaker: { maxLadderExhausts: number; maxTotalFails: number; [key: string]: unknown }
  graphite: { restack: boolean; platform: boolean; [key: string]: unknown }
  kb: { enabled: boolean; cli: string | null; search_args: string[]; ingest_args: string[]; [key: string]: unknown }
  /** Where dish worktrees go; null means <repo>/.brigade/worktrees. */
  worktreeRoot: string | null
  remotePr: boolean
  /** The artifact store for outputs that stay out of git. */
  store: StoreSettings
  contextSources: Array<{ id: string; type?: 'static-file' | 'mcp' | 'skill' | 'command'; enabled?: boolean; [key: string]: unknown }>
  review: Review
  prTemplate: PrTemplate
  prompts: Record<string, { append?: string[]; [key: string]: unknown }>
  writing: Writing
  /** The busser: the cleanup role that sweeps finished dishes. */
  busser: BusserSettings
  /** Resource leases: how long an item waits for a resource other dishes hold, and when status calls a hold stale. */
  leases: LeaseSettings
  events?: Events
  /** Values for each station's own settings: stationSettings.<station>.<dotted name>. */
  stationSettings?: Record<string, Record<string, unknown>>
}

/** What one config file or station file (config-<station>.json) may hold: any part of it. */
export type BrigadeConfigFile = DeepPartial<BrigadeConfig>
type DeepPartial<T> = T extends unknown[] ? T : T extends object ? { [K in keyof T]?: DeepPartial<T[K]> } : T

/** A problem doctor found, with the source (like `team:media`) and file it came from. */
export interface ConfigProblem {
  layer: string
  file: string | null
  problem: string
}

/** `brigade-config resolve --json` (and `station show [<id>]`). */
export interface ResolveOutput {
  config: BrigadeConfig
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
    /**
     * The top-level keys each of its files sets, sorted, keyed by source like `defaults:java`.
     * Read from the files, not resolved. Newer than the other fields, so it is optional.
     */
    overrides?: Record<string, string[]>
  }>
}
