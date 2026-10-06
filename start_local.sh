#!/usr/bin/env bash
set -e
cd "$(dirname "$0")"
python3 -c 'import sys; assert sys.version_info >= (3, 12), "Python 3.12 이상이 필요합니다"'
[ -x .venv/bin/python ] || python3 -m venv .venv
.venv/bin/python -m pip install -r requirements.txt
OPEN_BROWSER=1 .venv/bin/python app.py
