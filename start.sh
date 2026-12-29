#!/bin/sh
# Start Stockfished. The first run downloads the engines and model it needs.
cd "$(dirname "$0")" || exit 1

for PY in python3 python; do
  if command -v "$PY" >/dev/null 2>&1 && "$PY" -c 'import sys; sys.exit(0 if sys.version_info >= (3, 8) else 1)' >/dev/null 2>&1; then
    exec "$PY" launch.py "$@"
  fi
done

echo "Stockfished needs Python 3.8 or newer: https://www.python.org/downloads/" >&2
exit 1
