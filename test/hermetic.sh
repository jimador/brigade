# Clears the settings a Claude Code session with the plugin loaded hands to every shell it starts.
# The hooks module exports the plugin's user settings as BRIGADE_USER_* (the station menu, the store
# root, the disk budget) and a session may also set BRIGADE_STATION. Left in place they add a
# userConfig layer or pick a station inside tests that expect neither, so the gate fails only when
# run from a session. Source this first in anything that runs the gate or the regression suite.
unset BRIGADE_STATION
for brigade_hermetic_var in $(env | sed -n 's/^\(BRIGADE_USER_[A-Za-z0-9_]*\)=.*/\1/p'); do
  unset "$brigade_hermetic_var"
done
unset brigade_hermetic_var

# Fixture repos must never depend on the user's signing setup. A global commit.gpgsign=true makes
# every fixture commit wait on a signing agent, which hangs the gate. Settings passed through
# GIT_CONFIG_COUNT outrank every config file, and these are added after any the caller passes.
brigade_hermetic_n="${GIT_CONFIG_COUNT:-0}"
export "GIT_CONFIG_KEY_$brigade_hermetic_n=commit.gpgsign" "GIT_CONFIG_VALUE_$brigade_hermetic_n=false"
brigade_hermetic_n=$((brigade_hermetic_n + 1))
export "GIT_CONFIG_KEY_$brigade_hermetic_n=tag.gpgsign" "GIT_CONFIG_VALUE_$brigade_hermetic_n=false"
export GIT_CONFIG_COUNT=$((brigade_hermetic_n + 1))
unset brigade_hermetic_n
