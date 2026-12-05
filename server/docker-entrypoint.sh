#!/bin/sh
set -eu

if [ "$(id -u)" -ne 0 ]; then
    exec "$@"
fi

data_dir=/app/data
owner=$(stat -c '%u:%g' "$data_dir")

# Docker can create an empty bind mount owned by root.
case "$owner" in
    0:*)
        chown node:node "$data_dir"
        for name in budget.db budget.db-wal budget.db-shm budget.db-journal; do
            file="$data_dir/$name"
            if [ -f "$file" ] && [ ! -L "$file" ]; then
                chown node:node "$file"
            fi
        done
        owner=node:node
        ;;
esac

exec gosu "$owner" "$@"
