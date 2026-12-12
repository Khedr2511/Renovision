#!/bin/bash
# Start the Renovision AI service on http://localhost:8000
# First run: creates a Python virtual environment and installs the packages.
set -e
cd "$(dirname "$0")"

if [ ! -d .venv ]; then
  python3 -m venv .venv
  .venv/bin/pip install --upgrade pip
fi

# Installs on the first run; afterwards only fixes versions that changed.
.venv/bin/pip install --quiet -r requirements.txt

# Let PyTorch run operators the Apple GPU (MPS) lacks on the CPU instead.
export PYTORCH_ENABLE_MPS_FALLBACK=1

.venv/bin/uvicorn app:app --host 127.0.0.1 --port 8000
