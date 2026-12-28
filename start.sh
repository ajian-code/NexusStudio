#!/bin/sh
set -eu
cd -P "$(dirname "$0")"
exec uv run --locked main.py
