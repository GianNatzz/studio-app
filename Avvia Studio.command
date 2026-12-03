#!/bin/bash
# Doppio clic: apre lo Studio sul Mac con il ponte verso Claude (il tuo piano).
cd "$(dirname "$0")"
(sleep 1; open "http://localhost:8000") &
python3 ponte.py
