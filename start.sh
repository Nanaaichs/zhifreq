#!/bin/sh
set -eu
cd "$(dirname "$0")"
for py in python3 python; do
  if "$py" -B -c 'import sys; sys.exit(sys.version_info < (3,9))' 2>/dev/null; then
    exec "$py" -B -X utf8 scripts/launch.py "$@"
  fi
done
echo "Please install Python 3.9+ and venv." >&2
exit 1
