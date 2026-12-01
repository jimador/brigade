# Regression pin files

`test/regression.sh` sources every `*.sh` file in this folder, in sorted order, after its own
tests and before the final summary. Nothing else here is sourced, so this README is safe.

Each file defines its own test functions and calls them through `run_test`, which counts them
for the summary line:

```bash
test_widget_keeps_its_name() {
  out="$("$ROOT/scripts/brigade-config" get name)"
  [ "$out" = widget ] || fail "expected widget, got $out"
}

run_test test_widget_keeps_its_name
```

What a pin file can use:

- `$ROOT` is the repo root and `$TMP_ROOT` is a scratch folder removed when the run ends.
- `fail <message>` stops the run with `FAIL: <message>`.
- `assert_no_real_data <dir>` fails when the folder holds a home path, an email address or a
  phone camera file name, plus any extended regex listed one per line in the file named by
  `BRIGADE_FORBIDDEN_TOKENS_FILE`. Keep that file outside the repo.
- Every other function `test/regression.sh` defines, such as `check_board_libraries`.

Name a file after the change it pins, prefix your function names so two files never define the
same one, and keep fixtures under `$TMP_ROOT`. The run uses `set -euo pipefail`, so an
unguarded failing command ends it.
