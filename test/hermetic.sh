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
