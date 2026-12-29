@echo off
chcp 65001 >nul
cd /d "%~dp0"
for %%P in ("python" "py -3" "python3") do (
  %%~P -B -c "import sys; sys.exit(sys.version_info < (3,9))" >nul 2>&1
  if not errorlevel 1 (
    %%~P -B -X utf8 scripts\launch.py %*
    if errorlevel 1 goto failed
    exit /b 0
  )
)
echo 请先安装 Python 3.9 或更新版本并加入 PATH
:failed
pause
exit /b 1
