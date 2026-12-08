#!/usr/bin/env bash
# Starts a temporary PostgreSQL (as test/db.sh does) and runs the browser test.
cd "$(dirname "$0")/../.." && E2E=1 bash test/db.sh
