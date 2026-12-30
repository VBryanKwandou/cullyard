@echo off
setlocal enabledelayedexpansion
title Cullyard
color 0F
mode con: cols=78 lines=30 >nul 2>&1

rem ---------------------------------------------------------------------------
rem  Cullyard 0.3.3 -- double-click / CMD installer for Windows.
rem  Zero admin rights required. Installs strictly under %USERPROFILE%\Cullyard.
rem  Flags:
rem    --no-launch            Download, install, and wire MCP without launching
rem    --workspace "<path>"   Default workspace folder (default %USERPROFILE%\Cullyard\workspace)
rem    --port <number>        Local desk port (default 4870)
rem    --base-url <url>       Override download host (default https://cullyard.vercel.app)
rem ---------------------------------------------------------------------------

set "BASE=https://cullyard.vercel.app"
set "TARGET=%USERPROFILE%\Cullyard"
set "APPDIR=%TARGET%\app"
set "WORKSPACE=%TARGET%\workspace"
set "ZIPPATH=%TARGET%\cullyard-app.zip"
set "TMPUNPACK=%TARGET%\unpack_tmp"
set "SHIMDIR=%LOCALAPPDATA%\cullyard"
set "PORT=4870"
set "NO_LAUNCH=0"

:parse_args
if "%~1"=="" goto :args_done
if /i "%~1"=="--no-launch" (
    set "NO_LAUNCH=1"
    shift
    goto :parse_args
)
if /i "%~1"=="--workspace" (
    set "WORKSPACE=%~2"
    shift
    shift
    goto :parse_args
)
if /i "%~1"=="--port" (
    set "PORT=%~2"
    shift
    shift
    goto :parse_args
)
if /i "%~1"=="--base-url" (
    set "BASE=%~2"
    shift
    shift
    goto :parse_args
)
shift
goto :parse_args

:args_done
if "%NO_LAUNCH%"=="0" cls
echo.
echo   ==========================================================
echo      Cullyard 0.3.3
echo      Local MCP File Sorting and Editing Desk for Windows
echo   ==========================================================
echo.
echo   Folder instalasi / Install directory:
echo     %TARGET%
echo   Workspace:
echo     %WORKSPACE%
echo.

rem --- 1. Check Node.js >= 20 ------------------------------------------------
echo   [1/4]  Memeriksa Node.js / Checking for Node.js
where node >nul 2>&1
if errorlevel 1 (
    echo         Belum ada. Memasang lewat winget... / Installing via winget...
    where winget >nul 2>&1
    if errorlevel 1 goto :no_winget
    winget install --id OpenJS.NodeJS.LTS --silent --accept-source-agreements --accept-package-agreements
    set "PATH=%PATH%;%ProgramFiles%\nodejs;%LOCALAPPDATA%\Programs\nodejs"
    where node >nul 2>&1
    if errorlevel 1 goto :node_needs_restart
)
for /f "tokens=*" %%v in ('node --version 2^>nul') do set "NODEVER=%%v"
for /f "tokens=*" %%p in ('where node 2^>nul') do if not defined NODEEXE set "NODEEXE=%%p"
echo         OK  Node.js !NODEVER!
for /f "tokens=1 delims=." %%m in ("!NODEVER:v=!") do set "NODEMAJOR=%%m"
if !NODEMAJOR! LSS 20 goto :node_old
echo.

rem --- 2. Download, unpack and install runtime deps --------------------------
echo   [2/4]  Mengunduh paket aplikasi / Downloading bundle
if not exist "%TARGET%" mkdir "%TARGET%" 2>nul
if exist "%ZIPPATH%" del /q "%ZIPPATH%" 2>nul
if exist "%TMPUNPACK%" rmdir /s /q "%TMPUNPACK%" 2>nul

curl -fsSL "%BASE%/cullyard-app.zip" -o "%ZIPPATH%"
if errorlevel 1 goto :download_failed
if not exist "%ZIPPATH%" goto :download_failed

mkdir "%TMPUNPACK%" 2>nul
powershell -NoProfile -ExecutionPolicy Bypass -Command "Expand-Archive -LiteralPath $env:ZIPPATH -DestinationPath $env:TMPUNPACK -Force"
if errorlevel 1 goto :extract_failed
del /q "%ZIPPATH%" 2>nul

if not exist "%APPDIR%" mkdir "%APPDIR%" 2>nul
xcopy /E /I /Y /Q "%TMPUNPACK%\*" "%APPDIR%\" >nul
if errorlevel 1 goto :extract_failed
rmdir /s /q "%TMPUNPACK%" 2>nul

if not exist "%APPDIR%\bin\cullyard.js" goto :extract_failed
echo         OK  %APPDIR%

echo         Memasang dependensi / Installing dependencies (npm install --omit=dev)
pushd "%APPDIR%"
call npm install --omit=dev --no-audit --no-fund
if errorlevel 1 (
    popd
    goto :npm_failed
)
popd
if not exist "%APPDIR%\node_modules\sharp" goto :npm_failed
echo         OK  Dependencies ready
echo.

rem --- 3. Workspace, CLI shims, PATH and Antigravity MCP ---------------------
echo   [3/4]  Menyiapkan workspace, CLI shims, dan MCP
if not exist "%WORKSPACE%" mkdir "%WORKSPACE%" 2>nul
if not exist "%SHIMDIR%" mkdir "%SHIMDIR%" 2>nul

>"%SHIMDIR%\cullyard.cmd" echo @echo off
>>"%SHIMDIR%\cullyard.cmd" echo "!NODEEXE!" "%APPDIR%\bin\cullyard.js" %%*

>"%SHIMDIR%\cullyard-desk.cmd" echo @echo off
>>"%SHIMDIR%\cullyard-desk.cmd" echo "!NODEEXE!" "%APPDIR%\bin\cullyard.js" "%WORKSPACE%" --desk-only --open --port %PORT% %%*

powershell -NoProfile -ExecutionPolicy Bypass -Command "$d = $env:SHIMDIR.TrimEnd([char]92); $u = [Environment]::GetEnvironmentVariable('Path', 'User'); $p = @(); if ($u) { $p = $u.Split(';') | Where-Object { -not [string]::IsNullOrWhiteSpace($_) } }; if (-not ($p | Where-Object { $_.TrimEnd([char]92) -ieq $d })) { [Environment]::SetEnvironmentVariable('Path', (($p + $d) -join ';'), 'User') }"
echo         OK  CLI launchers updated in %SHIMDIR%

where agy >nul 2>&1
if not errorlevel 1 (
    call agy mcp add cullyard "!NODEEXE!" "%APPDIR%\bin\cullyard.js" "%WORKSPACE%" >nul 2>&1
    if not errorlevel 1 (
        echo         OK  Antigravity MCP wired as "cullyard"
    ) else (
        echo         WARN Could not auto-register MCP in Antigravity
    )
) else (
    echo         INFO agy CLI not found; add cullyard in mcp_config.json manually
)
echo.

if "%NO_LAUNCH%"=="1" (
    echo   [4/4]  Mode --no-launch aktif. Instalasi selesai.
    echo          Desk URL:  http://127.0.0.1:%PORT%
    echo          MCP cmd:   "!NODEEXE!" "%APPDIR%\bin\cullyard.js" "%WORKSPACE%"
    exit /b 0
)

rem --- 4. Launch localhost desk ----------------------------------------------
echo   [4/4]  Membuka desk lokal / Launching local desk
echo.
set "DESK_VER="
for /f "tokens=*" %%v in ('powershell -NoProfile -ExecutionPolicy Bypass -Command "try { (Invoke-RestMethod -Uri 'http://127.0.0.1:%PORT%/api/health' -TimeoutSec 2).version } catch { '' }" 2^>nul') do set "DESK_VER=%%v"
if "!DESK_VER!"=="0.3.3" (
    echo   Desk 0.3.3 sudah berjalan di http://127.0.0.1:%PORT%
    start "" "http://127.0.0.1:%PORT%"
    exit /b 0
)
if defined DESK_VER (
    echo   Memperbarui desk lokal dari !DESK_VER! ke 0.3.3...
    powershell -NoProfile -ExecutionPolicy Bypass -Command "Get-NetTCPConnection -LocalPort %PORT% -State Listen -ErrorAction SilentlyContinue | ForEach-Object { $p = Get-CimInstance Win32_Process -Filter ('ProcessId=' + $_.OwningProcess); if ($p.CommandLine -match 'cullyard') { Stop-Process -Id $p.ProcessId -Force -ErrorAction SilentlyContinue } }; for ($i=0; $i -lt 10; $i++) { if (-not (Get-NetTCPConnection -LocalPort %PORT% -State Listen -ErrorAction SilentlyContinue)) { break }; Start-Sleep -Milliseconds 200 }"
)

echo   ==========================================================
echo      Cullyard siap / Cullyard is ready
echo   ==========================================================
echo.
echo   Desk URL:    http://127.0.0.1:%PORT%
echo   Workspace:   %WORKSPACE%
echo   MCP server:  cullyard (30 tools)
echo.
echo   BIARKAN JENDELA INI TERBUKA selama memakai desk lokal.
echo   KEEP THIS WINDOW OPEN while using the local desk.
echo.

cd /d "%APPDIR%"
"!NODEEXE!" bin\cullyard.js "%WORKSPACE%" --desk-only --open --port %PORT%

echo.
echo   Cullyard desk berhenti. / Cullyard desk has stopped.
echo.
pause
exit /b 0

:no_winget
echo.
echo   Node.js belum terpasang dan winget tidak tersedia.
echo   Pasang Node.js 20+ dari https://nodejs.org lalu jalankan berkas ini lagi.
echo.
if "%NO_LAUNCH%"=="0" pause
exit /b 1

:node_needs_restart
echo.
echo   Node.js sudah terpasang, tetapi PATH jendela ini belum diperbarui.
echo   Tutup jendela ini, lalu jalankan Cullyard.cmd sekali lagi.
echo.
if "%NO_LAUNCH%"=="0" pause
exit /b 1

:node_old
echo.
echo   Node.js !NODEVER! is too old. Version 20 or newer is required.
echo   Node.js !NODEVER! terlalu lama. Dibutuhkan versi 20 atau lebih baru.
echo   Run: winget upgrade OpenJS.NodeJS.LTS  then start this file again.
echo.
if "%NO_LAUNCH%"=="0" pause
exit /b 1

:download_failed
echo.
echo   Gagal mengunduh dari %BASE%/cullyard-app.zip
echo   Periksa koneksi internet Anda lalu coba lagi.
echo.
if "%NO_LAUNCH%"=="0" pause
exit /b 1

:extract_failed
echo.
echo   Gagal mengekstrak paket ke %APPDIR%
echo   Coba unduh ulang dari %BASE%/cullyard-app.zip
echo.
if "%NO_LAUNCH%"=="0" pause
exit /b 1

:npm_failed
echo.
echo   npm install gagal di %APPDIR%
echo   Periksa koneksi internet atau jalankan ulang Cullyard.cmd.
echo.
if "%NO_LAUNCH%"=="0" pause
exit /b 1
