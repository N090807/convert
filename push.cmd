@echo off
cd /d "%~dp0"
git add -A
git diff --cached --quiet || git commit -m "Code update"
git push origin main
