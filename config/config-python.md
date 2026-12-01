# Python station

Guidance for the Planner, read with `brigade-config station guidance python`. Quote the parts
an item needs into its packet; cooks see only the packet.

This station only adds to code. Every code rule, tier row and handoff step still applies.

## Verify

- The gate is `uv run ruff check .`, `uv run ruff format --check .` and `uv run pytest`, in
  that order. Paste the same commands into each packet's Verify step.
- `uv run pytest path/to/test_x.py` or `-k <name>` proves one file or test, not the suite.
  Record it as targeted and still run the full gate before handoff.
- Evidence is the pytest summary line (`N passed`, with any failures, errors and skips) and
  ruff's own output, pasted from the real run.

## Packets

- Paste the real signatures a change must fit: function and class definitions with their type
  hints, and the module path.
- A change to `pyproject.toml` dependencies or `uv.lock` is its own item, flagged heavy, and
  its Verify starts with `uv sync`.
- Tests go where the repo keeps them (`tests/` or beside the module), named `test_*.py`.
  Never mark a failing test skip or xfail to get a green run.
- Keep ruff clean for the touched files; never add a `noqa` to pass it.

## Cooks

- Run every tool through `uv run`, so the locked environment is the one tested.
- Never install packages with pip; a missing package is a dependency item, reported BLOCKED.
