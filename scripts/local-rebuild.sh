#!/bin/bash
set -e

if [ ! -f ".env.mock" ]; then
  echo "Error: .env.mock not found in current directory. Please run this script from the thweb project directory." >&2
  exit 1
fi

docker compose --env-file .env.mock up -d --build --no-deps backend sync frontend
