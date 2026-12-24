#!/usr/bin/env bash
# Run every backend test file with a throwaway data directory, so tests never
# touch backend/data. Usage, from backend/: ./run_tests.sh   (uses .venv/bin/python)
set -u
cd "$(dirname "$0")"
PY="${PYTHON:-.venv/bin/python}"
export DEV_MODE=true
export VOXMIDI_DATA_DIR="$(mktemp -d)"
trap 'rm -rf "$VOXMIDI_DATA_DIR"' EXIT
fail=0
for f in test_*.py; do
  if "$PY" "$f" > "$VOXMIDI_DATA_DIR/$f.log" 2>&1; then
    echo "PASS $f"
  else
    echo "FAIL $f"; tail -30 "$VOXMIDI_DATA_DIR/$f.log"; fail=1
  fi
done
exit $fail
