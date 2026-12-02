// Time budgets for the tests that check how fast something runs.
//
// A budget is set for a quiet machine. When the machine is busy (several worktrees running their
// gates, evals, a build) every run gets slower for reasons that have nothing to do with the code,
// so a budget is stretched by how overloaded the machine is right now: the one-minute load
// average divided by the number of cores, never below 1. On a quiet machine the factor is 1 and
// the budget is exactly what the test says, so real slowness still fails there.
//
// BRIGADE_TEST_TIME_SCALE sets the factor by hand (1 or more) and wins over the load reading, for
// example BRIGADE_TEST_TIME_SCALE=1 to hold a loaded machine to the quiet budgets.
import os from 'node:os'

export function timeScale(env = process.env, load = os.loadavg()[0], cores = coreCount()) {
  const forced = Number(env.BRIGADE_TEST_TIME_SCALE)
  if (env.BRIGADE_TEST_TIME_SCALE !== undefined && env.BRIGADE_TEST_TIME_SCALE !== '' && Number.isFinite(forced) && forced >= 1) return forced
  if (!(cores > 0) || !Number.isFinite(load)) return 1
  return Math.max(1, load / cores)
}

// The budget in milliseconds for work that takes `ms` on a quiet machine.
export function budget(ms, scale = timeScale()) {
  return Math.round(ms * scale)
}

// A short note for a failure message, so a stretched budget is never a silent one.
export function budgetNote(scale = timeScale()) {
  return scale === 1 ? 'quiet-machine budget' : `budget stretched ${scale.toFixed(1)}x for machine load`
}

function coreCount() {
  return typeof os.availableParallelism === 'function' ? os.availableParallelism() : os.cpus().length
}
