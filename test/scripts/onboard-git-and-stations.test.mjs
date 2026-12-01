// Pins for onboarding's git and station steps in brigade-onboard: detect reports whether the
// folder is in a git work tree and which stations exist, git-init makes a repo only when asked
// and never edits git config, and store-block writes the station's storage patterns into
// .gitignore. Each test runs the real script against a throwaway folder.
// Run with `node --test test/scripts/*.test.mjs`.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')
const ONBOARD = path.join(ROOT, 'scripts', 'brigade-onboard')
const CONFIG = path.join(ROOT, 'scripts', 'brigade-config')

const tmp = (tag) => fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), `${tag}-`)))

// A clean environment: a throwaway home, no station pick from the caller, and git that reads
// no global or system config, so a person's signing or identity settings never leak in.
function cleanEnv(repo, extra = {}) {
  const home = tmp('home')
  const gitGlobal = path.join(home, 'gitconfig')
  fs.writeFileSync(gitGlobal, '')
  const env = { ...process.env, CLAUDE_PROJECT_DIR: repo, HOME: home, BRIGADE_HOME: path.join(home, '.brigade'), GIT_CONFIG_GLOBAL: gitGlobal, GIT_CONFIG_NOSYSTEM: '1' }
  for (const k of ['BRIGADE_STATION', 'BRIGADE_PLUGIN_ROOT', 'GIT_AUTHOR_NAME', 'GIT_AUTHOR_EMAIL', 'GIT_COMMITTER_NAME', 'GIT_COMMITTER_EMAIL', 'GIT_DIR', 'GIT_WORK_TREE', 'EMAIL']) delete env[k]
  return { ...env, ...extra }
}

const IDENTITY = { GIT_AUTHOR_NAME: 'alex', GIT_AUTHOR_EMAIL: 'alex@acme.test', GIT_COMMITTER_NAME: 'alex', GIT_COMMITTER_EMAIL: 'alex@acme.test' }

function run(script, args, env, cwd) {
  return spawnSync(process.execPath, [script, ...args], { encoding: 'utf8', env, cwd: cwd || env.CLAUDE_PROJECT_DIR })
}
const git = (cwd, args, env) => spawnSync('git', args, { cwd, encoding: 'utf8', env })

const detect = (repo, env) => {
  const r = run(ONBOARD, ['detect', '--json'], env || cleanEnv(repo))
  assert.equal(r.status, 0, r.stderr)
  return JSON.parse(r.stdout)
}
const stepState = (repo, id, env) => {
  const r = run(ONBOARD, ['status', '--json'], env || cleanEnv(repo))
  assert.equal(r.status, 0, r.stderr)
  return JSON.parse(r.stdout).steps.find((s) => s.id === id)?.state
}

function gitRepo() {
  const repo = tmp('onboard-git')
  const env = cleanEnv(repo, IDENTITY)
  assert.equal(git(repo, ['init', '-q', '-b', 'main'], env).status, 0)
  assert.equal(git(repo, ['commit', '-q', '--allow-empty', '-m', 'first'], env).status, 0)
  return repo
}

test('detect: a git repo and a subfolder of one are inside git, a plain folder is not', () => {
  const repo = gitRepo()
  const sub = path.join(repo, 'deep', 'er')
  fs.mkdirSync(sub, { recursive: true })
  assert.equal(detect(repo).is_git_repo, true)
  assert.equal(detect(sub).is_git_repo, true)
  assert.equal(stepState(sub, 'git-init'), 'ok')
  const plain = tmp('onboard-plain')
  assert.equal(detect(plain).is_git_repo, false)
  assert.equal(stepState(plain, 'git-init'), 'pending')
})

test('detect: stations come from brigade-config and always include the picked one', () => {
  const repo = tmp('onboard-stations')
  fs.mkdirSync(path.join(repo, '.brigade'))
  fs.writeFileSync(path.join(repo, '.brigade', 'config.md'), '# cfg\n\n## Repo\n\n- station: code\n')
  const env = cleanEnv(repo)
  const stations = detect(repo, env).stations
  assert.ok(Array.isArray(stations))
  assert.ok(stations.some((s) => s.id === 'code'), JSON.stringify(stations))
  // With brigade-config's own listing available, detect passes it through unchanged.
  const listed = run(CONFIG, ['stations', '--json'], env)
  if (listed.status === 0) {
    const doc = JSON.parse(listed.stdout)
    assert.deepEqual(stations, Array.isArray(doc) ? doc : doc.stations)
  }
})

test('git-init: makes one empty commit on the main branch, and worktrees then work', () => {
  const repo = tmp('onboard-init')
  fs.mkdirSync(path.join(repo, '.brigade'))
  fs.writeFileSync(path.join(repo, '.brigade', 'config.md'), '## Repo\n\n- main_branch: trunk\n')
  const env = cleanEnv(repo, IDENTITY)
  assert.equal(stepState(repo, 'git-exclude', env), 'na')
  const r = run(ONBOARD, ['git-init', '--json'], env)
  assert.equal(r.status, 0, r.stdout + r.stderr)
  assert.deepEqual(JSON.parse(r.stdout), { ok: true, initialized: true, committed: true, branch: 'trunk' })
  assert.equal(git(repo, ['rev-parse', '--abbrev-ref', 'HEAD'], env).stdout.trim(), 'trunk')
  assert.equal(git(repo, ['rev-list', '--count', 'HEAD'], env).stdout.trim(), '1')
  assert.equal(git(repo, ['worktree', 'add', '-q', '-b', 'probe', '../probe-' + path.basename(repo)], env).status, 0)
  // status must be re-read after it: the exclusion step now has a .git to write to.
  assert.equal(stepState(repo, 'git-exclude', env), 'pending')
  assert.equal(stepState(repo, 'git-init', env), 'ok')
  // A second run inside the new repo does nothing.
  const again = run(ONBOARD, ['git-init', '--json'], env)
  assert.equal(again.status, 0)
  assert.equal(JSON.parse(again.stdout).initialized, false)
})

test('git-init: a failed commit is reported, the repo stays, and git config is untouched', () => {
  const repo = tmp('onboard-noid')
  const env = cleanEnv(repo)
  // Make git refuse to guess an identity, the way a fresh machine with no name set behaves.
  fs.writeFileSync(env.GIT_CONFIG_GLOBAL, '[user]\n\tuseConfigOnly = true\n')
  const globalBefore = fs.readFileSync(env.GIT_CONFIG_GLOBAL, 'utf8')
  const r = run(ONBOARD, ['git-init', '--json'], env)
  assert.equal(r.status, 1)
  const doc = JSON.parse(r.stdout)
  assert.equal(doc.initialized, true)
  assert.equal(doc.committed, false)
  assert.ok(doc.error)
  assert.ok(fs.existsSync(path.join(repo, '.git')))
  assert.equal(fs.readFileSync(env.GIT_CONFIG_GLOBAL, 'utf8'), globalBefore)
  assert.doesNotMatch(fs.readFileSync(path.join(repo, '.git', 'config'), 'utf8'), /\[user\]|name =|email =|gpgsign/)
})

test('git-init: refuses the home folder and a filesystem root', () => {
  const home = tmp('onboard-home')
  const env = { ...cleanEnv(home, IDENTITY), HOME: home }
  const r = run(ONBOARD, ['git-init', '--json'], env)
  assert.equal(r.status, 1)
  assert.match(JSON.parse(r.stdout).error, /home folder/)
  assert.ok(!fs.existsSync(path.join(home, '.git')))
  const root = run(ONBOARD, ['git-init', '--json'], { ...cleanEnv('/', IDENTITY), CLAUDE_PROJECT_DIR: '/' }, os.tmpdir())
  assert.equal(root.status, 1)
  assert.match(JSON.parse(root.stdout).error, /filesystem root/)
})

test('apply never runs git-init', () => {
  const repo = tmp('onboard-apply')
  fs.mkdirSync(path.join(repo, '.brigade'))
  const env = cleanEnv(repo, IDENTITY)
  const r = run(ONBOARD, ['apply'], env)
  assert.equal(r.status, 0, r.stderr)
  assert.doesNotMatch(r.stdout, /git-init/)
  assert.ok(!fs.existsSync(path.join(repo, '.git')))
  assert.equal(stepState(repo, 'git-init', env), 'pending')
})

test('station choice reads back through brigade-config, and store-block writes the patterns', () => {
  const repo = tmp('onboard-store')
  fs.mkdirSync(path.join(repo, '.brigade'))
  fs.writeFileSync(path.join(repo, '.brigade', 'config.md'), '# cfg\n\n## Repo\n\n- station: code\n')
  // Storage settings come from the resolved config, whichever layer supplies them.
  fs.writeFileSync(path.join(repo, 'brigade.config.json'), JSON.stringify({ storage: { patterns: ['renders/', '*.mov'] } }))
  fs.writeFileSync(path.join(repo, '.gitignore'), 'node_modules/\n')
  const env = cleanEnv(repo)
  const got = run(CONFIG, ['get', 'station'], env)
  assert.equal(got.status, 0, got.stderr)
  assert.match(got.stdout, /code/)
  const r = run(ONBOARD, ['store-block', '--json'], env)
  assert.equal(r.status, 0, r.stdout + r.stderr)
  assert.deepEqual(JSON.parse(r.stdout).patterns, ['renders/', '*.mov'])
  const want = 'node_modules/\n\n# brigade store\nrenders/\n*.mov\n# brigade store end\n'
  assert.equal(fs.readFileSync(path.join(repo, '.gitignore'), 'utf8'), want)
  const again = run(ONBOARD, ['store-block', '--json'], env)
  assert.equal(JSON.parse(again.stdout).changed, false)
  assert.equal(fs.readFileSync(path.join(repo, '.gitignore'), 'utf8'), want)
  // A changed pattern list replaces the block in place.
  fs.writeFileSync(path.join(repo, 'brigade.config.json'), JSON.stringify({ storage: { patterns: ['out/'] } }))
  run(ONBOARD, ['store-block'], env)
  assert.equal(fs.readFileSync(path.join(repo, '.gitignore'), 'utf8'), 'node_modules/\n\n# brigade store\nout/\n# brigade store end\n')
})

test('the onboarding skill keeps its git rule, with the two consented exceptions', () => {
  const skill = fs.readFileSync(path.join(ROOT, 'skills', 'onboard', 'SKILL.md'), 'utf8')
  assert.match(skill, /this skill creates no git state except the consented git init and its empty commit, and edits a tracked `\.gitignore` only for the consented store block/)
  assert.ok(skill.split('\n').length < 500)
  const interview = skill.slice(skill.indexOf('## Interview'), skill.indexOf('## Execute'))
  assert.ok(interview.indexOf('Station round first') < interview.indexOf('1. Source type'))
})

test('the upgrade ledger accepts the stations touches word', () => {
  const regression = fs.readFileSync(path.join(ROOT, 'test', 'regression.sh'), 'utf8')
  assert.match(regression, /set\(parts\) <= \{"tickets", "dishes", "roadmaps", "stations"\}/)
  for (const f of ['commands/upgrade.md', 'skills/onboard/UPGRADES.md', 'docs/installation.md']) {
    assert.match(fs.readFileSync(path.join(ROOT, f), 'utf8'), /stations/, f)
  }
})

test('a repo station file counts as work to upgrade, a personal one alone does not', () => {
  const plug = tmp('onboard-plug')
  fs.mkdirSync(path.join(plug, '.claude-plugin'))
  fs.mkdirSync(path.join(plug, 'skills', 'onboard'), { recursive: true })
  fs.writeFileSync(path.join(plug, '.claude-plugin', 'plugin.json'), '{ "version": "2.0.0" }\n')
  fs.writeFileSync(path.join(plug, 'skills', 'onboard', 'UPGRADES.md'), '## Ledger\n\n### 2.0.0\n\n- touches: stations\n')
  const pending = (repo, env) => {
    const r = run(ONBOARD, ['status', '--json'], { ...env, BRIGADE_PLUGIN_ROOT: plug })
    assert.equal(r.status, 0, r.stderr)
    return JSON.parse(r.stdout).work_upgrades_pending
  }
  // Only a personal station file: nothing in the repo to upgrade.
  const personal = tmp('onboard-personal')
  const env = cleanEnv(personal)
  fs.mkdirSync(env.BRIGADE_HOME, { recursive: true })
  fs.writeFileSync(path.join(env.BRIGADE_HOME, 'config-lights.json'), '{}\n')
  assert.deepEqual(pending(personal, env), [])
  // A team station file at the repo root.
  const team = tmp('onboard-team')
  fs.writeFileSync(path.join(team, 'brigade.config-lights.json'), '{}\n')
  assert.deepEqual(pending(team, cleanEnv(team)), ['2.0.0'])
  // A local station file under .brigade/.
  const local = tmp('onboard-local')
  fs.mkdirSync(path.join(local, '.brigade'))
  fs.writeFileSync(path.join(local, '.brigade', 'config.local-lights.json'), '{}\n')
  assert.deepEqual(pending(local, cleanEnv(local)), ['2.0.0'])
  // A file that only looks close is not a station file.
  const near = tmp('onboard-near')
  fs.writeFileSync(path.join(near, 'brigade.config.json'), '{}\n')
  fs.writeFileSync(path.join(near, 'brigade.config-.json'), '{}\n')
  assert.deepEqual(pending(near, cleanEnv(near)), [])
})

test('a ledger entry that touches stations is pending for a repo with work', () => {
  const plug = tmp('onboard-plug')
  fs.mkdirSync(path.join(plug, '.claude-plugin'))
  fs.mkdirSync(path.join(plug, 'skills', 'onboard'), { recursive: true })
  fs.writeFileSync(path.join(plug, '.claude-plugin', 'plugin.json'), '{ "version": "2.0.0" }\n')
  fs.writeFileSync(path.join(plug, 'skills', 'onboard', 'UPGRADES.md'), '## Ledger\n\n### 2.0.0\n\n- touches: stations\n')
  const repo = tmp('onboard-work')
  fs.mkdirSync(path.join(repo, '.brigade'))
  fs.writeFileSync(path.join(repo, '.brigade', 'config.md'), '## Repo\n')
  const r = run(ONBOARD, ['status', '--json'], { ...cleanEnv(repo), BRIGADE_PLUGIN_ROOT: plug })
  assert.equal(r.status, 0, r.stderr)
  assert.deepEqual(JSON.parse(r.stdout).work_upgrades_pending, ['2.0.0'])
})
