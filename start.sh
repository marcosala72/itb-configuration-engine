#!/usr/bin/env bash
set -eu

export PORT="${PORT:-8000}"
export ITB_CPQ_ORIGIN="http://127.0.0.1:${PORT}"
export ITB_GUIDED_ORIGIN="http://127.0.0.1:8000"
export ITB_ASSISTANT_PORT=8001

python -m uvicorn app.main:app --host 0.0.0.0 --port "$PORT" &
CPQ_PID=$!

AI_PID=""

cleanup() {
    kill "$CPQ_PID" 2>/dev/null || true
    if [ -n "$AI_PID" ]; then
        kill "$AI_PID" 2>/dev/null || true
    fi
    wait || true
}

trap cleanup EXIT
trap 'exit 143' TERM
trap 'exit 130' INT

if [ "${ITB_ASSISTANT_ENABLED:-false}" = "true" ]; then
    node /app/ai/products/cpq-assistant-v1/server.ts &
    AI_PID=$!
fi

wait "$CPQ_PID"
