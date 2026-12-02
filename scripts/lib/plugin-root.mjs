// Station commands are written with ${CLAUDE_PLUGIN_ROOT} so they can find the plugin's own
// scripts, for example "${CLAUDE_PLUGIN_ROOT}/scripts/brigade-media-check" judge. Claude Code
// sets that variable for hooks, but a script started from a subagent's Bash often runs without
// it, and then the command points at /scripts/... and fails. So before a script runs a station
// command it swaps the variable for the real plugin folder, which is two levels up from here.
import path from 'node:path'
import { fileURLToPath } from 'node:url'

export const PLUGIN_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')

// Characters that would mean something to the shell once the folder is pasted into a command.
// A folder holding any of them is left to the shell to expand, which is safe for any value.
const SHELL_SPECIAL = /["'`$\\*?[\]!#&;|<>(){}\n\r\t]/

// The command with every ${CLAUDE_PLUGIN_ROOT} and $CLAUDE_PLUGIN_ROOT replaced by the plugin
// folder. A command that never names the variable comes back exactly as it was, and so does
// every command when the folder is not an absolute path the shell would read as plain text.
// An escaped \$CLAUDE_PLUGIN_ROOT is left alone, since the shell would not expand it either.
export function expandPluginRoot(command, root = PLUGIN_ROOT) {
  if (typeof command !== 'string' || !command.includes('CLAUDE_PLUGIN_ROOT')) return command
  if (typeof root !== 'string' || !root.startsWith('/') || SHELL_SPECIAL.test(root)) return command
  const folder = root.length > 1 ? root.replace(/\/+$/, '') : root
  return command.replace(/\$\{CLAUDE_PLUGIN_ROOT\}|\$CLAUDE_PLUGIN_ROOT(?![A-Za-z0-9_])/g, (match, offset) =>
    (offset > 0 && command[offset - 1] === '\\' ? match : folder))
}
