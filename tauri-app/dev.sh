#!/usr/bin/env bash
# Compatibility entry point. New commands live in the repository root.
exec python3 "$(dirname "$0")/../run.py" dev
