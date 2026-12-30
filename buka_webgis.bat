@echo off
cd /d "%~dp0"
echo Menjalankan WebGIS Polygon Studio di http://127.0.0.1:4173/ ...
start "" http://127.0.0.1:4173/
node server.mjs
pause
