import type { Register } from 'claude-code'

import { agentRowBody } from './board/lib/agent-row.mjs'
import { register as board } from './board/register'
import { register as stations, startStations } from './stations/register'

// The plugin's one hooks module. It loads the board and the station features, hands the person's
// station choice from /config to the scripts, and draws the agent-panel rows for Brigade's own
// subagents. Rows for anyone else's agents pass through untouched.
export const register: Register = (on, options) => {
  // Each part registers on its own, so a build that lacks an event one part uses loses that part
  // and keeps the rest, the agent rows included.
  try {
    board(on, options)
  } catch {
    // No board on this build.
  }
  try {
    stations(on, options)
  } catch {
    // No station features on this build; every dish still runs through the scripts.
  }

  // The station picked in /config (the manifest's userConfig.station) reaches every shell and
  // script through BRIGADE_USER_STATION, which brigade-config reads as the lowest personal
  // layer. Until the manifest declares the option it is never set, so nothing changes. A new
  // option is one more line here, with its variable name spelled out, because the engine only
  // lets a module set the names its source spells.
  // The board already has the module's plain session.start hook, so this one carries a matcher
  // that takes every session.
  try {
    on('session.start', { cwd: /^/ }, async ($, e, next) => {
      const station = (options as Record<string, unknown> | undefined)?.station
      if (typeof station === 'string' && station !== '') {
        try {
          await $.env.set('BRIGADE_USER_STATION', station)
        } catch {
          // A refused variable leaves the scripts on their own layers; the session goes on.
        }
      }
      // The artifact store's folder and disk budget from /config, read as store.root and
      // store.budgetGb. Each is set only when the manifest declares it and the person filled it in.
      const storeRoot = (options as Record<string, unknown> | undefined)?.storeRoot
      if (typeof storeRoot === 'string' && storeRoot !== '') {
        try {
          await $.env.set('BRIGADE_USER_STORE_ROOT', storeRoot)
        } catch {
          // Same as above: the scripts keep their file layers.
        }
      }
      const diskBudgetGb = (options as Record<string, unknown> | undefined)?.diskBudgetGb
      if (typeof diskBudgetGb === 'number' && diskBudgetGb > 0) {
        try {
          await $.env.set('BRIGADE_USER_DISK_BUDGET_GB', String(diskBudgetGb))
        } catch {
          // Same as above.
        }
      }
      // The station features start after the menu's variables are set, so the scripts they run see them.
      try {
        await startStations($)
      } catch {
        // The session goes on without them; every dish still runs through the scripts.
      }
      return next(e)
    })
  } catch {
    // No session start on this build: the menu settings and station features stay off.
  }

  try {
    on('ui.render', { component: 'AgentRow' }, ($, e, next) => {
      try {
        const body = agentRowBody(e.props)
        if (body === null) return next(e)
        return next({ ...e, props: { ...e.props, body } })
      } catch {
        // Something odd in the row: the engine draws it as it would anyway.
        return next(e)
      }
    })
  } catch {
    // No agent rows on this build; the engine draws its own.
  }
}
