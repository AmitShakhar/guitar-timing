@echo off
rem Serves the timing trainer on http://localhost:8765 and opens it in your browser.
cd /d "%~dp0"
start "" http://localhost:8765
python serve.py
