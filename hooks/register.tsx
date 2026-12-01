import type { Register } from 'claude-code'

import { agentRowBody } from './board/lib/agent-row.mjs'
import { register as board } from './board/register'

// The plugin's one hooks module. It loads the board, then draws the agent-panel rows for
// Brigade's own subagents. Rows for anyone else's agents pass through untouched.
export const register: Register = (on, options) => {
  board(on, options)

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
}
