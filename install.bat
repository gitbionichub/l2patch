@echo off
setlocal EnableExtensions
chcp 65001 >nul
title l2patch - установка
cd /d "%~dp0"

echo ============================================================
echo   l2patch - установка патча для L2Solo
echo ============================================================
echo.

rem --- 1. проверки окружения -------------------------------------------
> "%~dp0._wtest" echo x 2>nul
if not exist "%~dp0._wtest" goto readonly
del "%~dp0._wtest" >nul 2>&1
if not exist "l2patch.js" goto nol2patch
if not exist "mods" goto nol2patch
where node >nul 2>&1
if errorlevel 1 goto nonode
node -e "process.exit(process.versions.node.split('.')[0]>=16?0:1)" >nul 2>&1
if errorlevel 1 goto oldnode
for /f "delims=" %%V in ('node -v') do set "NODEVER=%%V"
echo [1/4] Node.js %NODEVER% - ok
echo.

rem --- 2. пути ----------------------------------------------------------
if not exist "config.json" goto firstrun
node -e "const fs=require('fs');var c={};try{c=require('./config.json')}catch(e){process.exit(1)}process.exit(c.serverPath&&fs.existsSync(c.serverPath)&&c.clientPath&&fs.existsSync(c.clientPath)?0:1)" >nul 2>&1
if errorlevel 1 goto staleconfig
echo [2/4] Настройки уже есть, шаг настройки пропущен.
echo       Папки меняются так: удалите config.json и запустите снова.
echo.
goto run

rem --- 3. первая настройка ----------------------------------------------
:firstrun
echo [2/4] Первый запуск. Нужны две папки, путь лучше без кириллицы.
echo.
:askserver
set "SRV="
set /p "SRV=  Папка сервера L2Solo, пример G:\Games\La2SoloServer: "
if not defined SRV goto askserver
set "SRV=%SRV:"=%"
if "%SRV:~-1%"=="\" set "SRV=%SRV:~0,-1%"
if not exist "%SRV%\config\default.ini" goto badserver
:askclient
set "CLI="
set /p "CLI=  Папка клиента, та что содержит system и systextures: "
if not defined CLI goto noclient
set "CLI=%CLI:"=%"
if "%CLI:~-1%"=="\" set "CLI=%CLI:~0,-1%"
if not exist "%CLI%\system" goto badclient
if not exist "%CLI%\systextures" goto badclient
echo.
echo "%SRV%" | findstr /i /c:"Program Files" >nul
if not errorlevel 1 echo   Внимание: путь в Program Files, может понадобиться запуск от администратора.
node l2patch.js init --server "%SRV%" --client "%CLI%"
if errorlevel 1 goto initfail
echo   Настройки сохранены в config.json
echo.

rem --- 4. применение -----------------------------------------------------
:run
echo [3/4] Проверка модулей...
node l2patch.js doctor
if errorlevel 1 goto doctorfail
echo.
echo [4/4] Применяю патч...
node l2patch.js apply
if errorlevel 1 goto applyfail
echo.
echo Состояние после установки:
node l2patch.js status
echo.
echo ============================================================
echo   Готово. Патч применён.
echo ============================================================
echo.
echo   Повторный запуск install.bat безопасен: уже применённое
echo   пропускается, изменённое перезаписывается свежим.
echo   После каждого обновления сервера запускайте install.bat снова.
echo.
goto done

rem --- 5. ветки ошибок ---------------------------------------------------
:badserver
echo.
echo   [!!] В папке "%SRV%" нет файла config\default.ini,
echo        значит это не папка сервера L2Solo.
echo.
goto askserver

:badclient
echo.
echo   [!!] В папке "%CLI%" нет system или systextures,
echo        значит это не папка клиента.
echo.
goto askclient

:staleconfig
echo   [!!] Папки из config.json не найдены, настройки устарели.
set "ASK="
set /p "ASK=  Удалить config.json и указать пути заново? y/n: "
if /i "%ASK%"=="y" goto resetsettings
echo.
echo   Настройки оставлены как есть. Запустите install.bat, когда папки
echo   сервера и клиента будут на месте, либо удалите config.json вручную.
echo.
goto hardfail

:resetsettings
del "config.json" >nul 2>&1
if exist "config.json" goto staleexit
echo   config.json удалён, настраиваю заново.
echo.
goto firstrun

:staleexit
echo.
echo   [!!] Не удалось удалить config.json, удалите его вручную.
echo.
goto hardfail

:initfail
echo.
echo   [!!] Не удалось сохранить настройки в config.json.
goto failtail

:doctorfail
echo.
echo   [!!] Проверка модулей не прошла, патч не применялся.
echo        Если в config.json нет пути к клиенту, удалите его.
goto failtail

:applyfail
echo.
echo   [!!] Патч применён не полностью.
echo.
node l2patch.js status
goto failtail

:failtail
set "LAST="
for /f "delims=" %%L in ('dir /b /o-d "logs\*.log" 2^>nul') do if not defined LAST set "LAST=%%L"
if defined LAST echo.
if defined LAST echo   Последние строки журнала "%LAST%":
if defined LAST echo   ------------------------------------------------------------
if defined LAST powershell -NoProfile -Command "Get-Content -LiteralPath 'logs/%LAST%' -Tail 20" 2>nul
if defined LAST echo   ------------------------------------------------------------
echo.
echo   Что делать:
echo     - прочитать сообщения выше;
echo     - снять патч полностью: node l2patch.js rollback --all
echo     - поставить заново: запустить install.bat ещё раз.
echo.
goto hardfail

:readonly
echo.
echo   [!!] Папка с патчем недоступна для записи.
echo        Скорее всего архив открыт внутри zip, а не распакован.
echo        Распакуйте его, например, в G:\Games\La2Solo\l2patch
echo        и запустите install.bat оттуда.
echo.
goto hardfail

:nol2patch
echo.
echo   [!!] Рядом с install.bat нет файлов патча.
echo        install.bat должен лежать в одной папке с l2patch.js и mods.
echo.
goto hardfail

:nonode
echo.
echo   [!!] Node.js не найден.
echo        l2patch - это скрипт на Node.js, без него он не запустится.
echo        1. Откройте https://nodejs.org
echo        2. Скачайте версию LTS и установите её, везде нажимая Далее.
echo        3. Закройте это окно и запустите install.bat снова.
echo.
goto hardfail

:oldnode
echo.
echo   [!!] Node.js слишком старый, нужен 16 или новее.
echo        Установите свежую версию LTS с https://nodejs.org
echo        и запустите install.bat снова.
echo.
goto hardfail

:noclient
echo.
echo   [!!] Без папки клиента l2patch работать не будет:
echo        модуль русского чата правит файлы клиента, и команды
echo        doctor, status, apply завершатся ошибкой
echo        no client path configured.
echo        Запустите install.bat снова и укажите папку клиента.
echo.
goto hardfail

:hardfail
echo Нажмите любую клавишу, чтобы закрыть окно.
pause >nul
exit /b 1

:done
echo Нажмите любую клавишу, чтобы закрыть окно.
pause >nul
exit /b 0