#!/bin/sh
set -e
echo 'progress 0 2 Installing restic, which backs up your sessions'
"$(dirname "$0")/restic.sh" "${XDG_DATA_HOME:-$HOME/.local/share}/anyhost"
echo 'progress 1 2 Starting Claude Code in the Herdr app through cmod'
anyhost herdr install
echo 'progress 2 2 Claude Code in the Herdr app starts through cmod'
