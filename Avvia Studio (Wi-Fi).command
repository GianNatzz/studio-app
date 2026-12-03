#!/bin/bash
# Doppio clic: come "Avvia Studio", ma raggiungibile anche dal telefono sulla stessa Wi-Fi (serve il codice).
cd "$(dirname "$0")"
(sleep 1; open "http://localhost:8000") &
python3 ponte.py --wifi
