// Small configs that must satisfy the types: the shipped defaults, the empty code station, and
// two language stations. tsc checks them in the gate.
import type { BrigadeConfigFile, Kind, KindFragment, StationFields, StationFragment } from './config'

// tsc reads JSON strings as plain string, so config/config.json itself is checked against the
// generated schema instead (brigade-config doctor --file config/config.json --full). This
// literal keeps the commonest defaults honest at the type level.
export const defaults = {
  tier: 'two-star',
  mainBranch: 'main',
  station: 'code',
  plannerModel: null,
  maxParallel: 4,
  workingMemory: true,
  gate: [],
  policy: { scoutCap: null, planCheck: null, retro: null, heavyShareWarn: 0.2, plannerContextBudget: 120000 },
  prTemplate: { size: { maxChangedLines: 400, maxStackDepth: 5, enforce: 'error', exclude: ['**/*.lock'] } },
} satisfies BrigadeConfigFile

export const code = {} satisfies BrigadeConfigFile

export const java = {
  kinds: [
    { id: 'compile', agent: 'brigade:brigade-cook', gate: ['./gradlew build'], evidence: ['build'] },
    { id: 'migrate', agent: 'brigade:brigade-cook-heavy', heavy: true, ladder: ['brigade:brigade-cook', 'brigade:brigade-cook-heavy'] },
    { id: 'docs', agent: 'brigade:brigade-cook', enabled: false },
  ],
  evidence: { kinds: [{ id: 'build', patterns: ['gradlew (build|check)'] }] },
  packet: { rulePrefix: 'J', sizeBar: { files: 4, lines: 300 } },
} satisfies BrigadeConfigFile

export const python = {
  kinds: [{ id: 'typing', agent: 'brigade:brigade-cook', gate: ['mypy .'], verify: { runner: 'mypy', probe: 'mypy --version' } }],
  settings: [{ name: 'python.version', type: 'enum', values: ['3.12', '3.13'], default: '3.13', description: 'Which Python the gate runs.' }],
  overrides: [{ when: { setting: 'python.version', in: ['3.12'] }, set: { packet: { rulePrefix: 'P' } } }],
  events: { sink: { file: '/path/to/events.jsonl' } },
} satisfies BrigadeConfigFile

// A station whose kind defines its agent inline, registered at run time as brigade:lab-cook.
export const lab = {
  kinds: [{
    id: 'experiment',
    agent: 'brigade:lab-cook',
    agentSpec: {
      description: 'Runs one lab experiment packet and reports the measurements.',
      prompt: 'agents/lab-cook.md',
      tools: ['Read', 'Bash', 'Write'],
      disallowedTools: ['WebFetch'],
      model: 'sonnet',
      effort: 'high',
      offered: false,
    },
  }],
} satisfies BrigadeConfigFile

// A made-up lights station whose override tightens one kind's gate. The fragment names the kind
// by id and leaves its agent out, since the merge keeps the agent the station already gave it.
export const lights = {
  kinds: [{ id: 'show', agent: 'brigade:brigade-cook', gate: ['./scripts/check-show'] }],
  settings: [{ name: 'preview.target', type: 'enum', values: ['simulator', 'controller'], default: 'simulator', description: 'Where a show plays.' }],
  overrides: [{
    when: { setting: 'preview.target', in: ['controller'] },
    set: { kinds: [{ id: 'show', gate: ['./scripts/check-show --strict'] }], packet: { sizeBar: { files: 4 } } },
  }],
} satisfies BrigadeConfigFile

// The fragment types are written out by hand, so these keep them in step with the full ones:
// the same keys, and any whole kind or profile is also a valid fragment.
type SameKeys<A, B> = [Exclude<A, B> | Exclude<B, A>] extends [never] ? true : false
type OverridableFields = Omit<StationFields, 'settings' | 'overrides'>
export const fragmentKeys: SameKeys<keyof StationFragment, keyof OverridableFields> = true
export const kindFragmentKeys: SameKeys<keyof KindFragment, keyof Kind> = true
export const wholeKindIsAFragment = (kind: Kind): KindFragment => kind
export const wholeProfileIsAFragment = (fields: OverridableFields): StationFragment => fields
