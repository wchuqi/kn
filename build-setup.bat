@echo off
chcp 65001 >nul
setlocal
cd /d "%~dp0"
title KN - 生成安装包

rem 双击运行时，PATH 里不一定有 cargo（rustup 默认装在用户目录下）。
set "PATH=%USERPROFILE%\.cargo\bin;%PATH%"

set "OUT=src-tauri\target\release\bundle\nsis"

rem 参数：
rem   （不带）  打包，成功后直接关窗
rem   hold      跑完停在窗口里，方便看输出
rem 也可以用环境变量覆盖：
rem   KN_PAUSE    1=结束时停留  0=不停留（优先于参数）
rem   KN_NO_OPEN  1=不在资源管理器里选中 setup.exe
rem
rem 默认不停留：双击运行时窗口开久了没人管就自己关掉。
rem 想停下来看输出：build-setup.bat hold，或先 set KN_PAUSE=1。
set "HOLD="
if /i "%~1"=="hold" set "HOLD=1"

if "%KN_PAUSE%"=="1" set "HOLD=1"
if "%KN_PAUSE%"=="0" set "HOLD="

echo.
echo   KN - 生成 setup.exe
echo   ----------------------------------------------------
echo.

where node >nul 2>nul
if errorlevel 1 goto :no_node
where pnpm >nul 2>nul
if errorlevel 1 goto :no_pnpm
where cargo >nul 2>nul
if errorlevel 1 goto :no_cargo

rem MSVC 链接器是 Rust 的 msvc 工具链必需的。生成工具装了但没勾 C++ 工作负载时，
rem cargo 会报一大段 link 错误，这里提前拦住，直接说清楚缺什么。
set "VSW="
if not exist "%ProgramFiles(x86)%\Microsoft Visual Studio\Installer\vswhere.exe" goto :no_msvc
for /f "usebackq delims=" %%i in (`"%ProgramFiles(x86)%\Microsoft Visual Studio\Installer\vswhere.exe" -latest -products * -requires Microsoft.VisualStudio.Component.VC.Tools.x86.x64 -property installationPath`) do set "VSW=%%i"
if not defined VSW goto :no_msvc

tasklist /fi "imagename eq kn.exe" /nh 2>nul | findstr /i "kn.exe" >nul
if errorlevel 1 goto :not_running
echo   检测到 KN 正在运行，自动关闭后继续打包（不再询问）...
taskkill /f /im kn.exe >nul 2>nul
set "KILL_WAIT=0"
:wait_kill
tasklist /fi "imagename eq kn.exe" /nh 2>nul | findstr /i "kn.exe" >nul
if errorlevel 1 goto :not_running
set /a KILL_WAIT+=1
if %KILL_WAIT% GEQ 10 goto :kill_failed
ping -n 2 127.0.0.1 >nul
goto :wait_kill
:kill_failed
echo   [错误] 无法关闭正在运行的 kn.exe，请手动结束后再试。
goto :abort
:not_running

if not exist "node_modules\@tauri-apps\cli" (
  echo   [1/2] 安装依赖 ...
  call pnpm install
  if errorlevel 1 goto :fail
) else (
  echo   [1/2] 依赖已就绪
)

echo   [2/2] 开始时间 %TIME:~0,8%，打包中（首次约 2-3 分钟，之后十几秒）...
echo.
call pnpm package
if errorlevel 1 goto :fail

set "SETUP="
for /f "delims=" %%f in ('dir /b /o-d "%OUT%\*setup.exe" 2^>nul') do call :pick_setup "%%f"
if not defined SETUP goto :fail

echo.
echo   ----------------------------------------------------
echo   完成时间 %TIME:~0,8%
echo   安装包：%CD%\%OUT%\%SETUP%
for %%f in ("%OUT%\%SETUP%") do echo   大小：%%~zf 字节
echo   完整性：已通过 NSIS CRC 校验
echo.
echo   双击这个文件即可安装。安装包未签名，SmartScreen 提示时点
echo   「更多信息 - 仍要运行」。
echo.
goto :done

:done
echo   ----------------------------------------------------
call :check_agents
if not defined KN_NO_OPEN start "" explorer /select,"%CD%\%OUT%\%SETUP%"
if defined HOLD goto :hold_done
echo   完成，窗口自动关闭（想停下来看输出：build-setup.bat hold）。
ping -n 3 127.0.0.1 >nul
exit /b 0

:hold_done
echo   按住窗口：看完按任意键关闭。
pause
exit /b 0

:pick_setup
if not defined SETUP set "SETUP=%~1"
exit /b 0

:no_node
echo   [错误] 没找到 node。先安装 Node.js 22 或更新版本，再运行本脚本。
goto :hold

:no_pnpm
echo   [错误] 没找到 pnpm。执行 npm i -g pnpm 装好之后再运行本脚本。
goto :hold

:no_cargo
echo   [错误] 没找到 cargo。先安装 Rust（https://rustup.rs），再运行本脚本。
goto :hold

:no_msvc
echo   [错误] 没找到 MSVC 链接器（link.exe）。
echo.
echo   这是 Rust 的 msvc 工具链必需的，和网络、代理都没关系。
echo   Visual Studio 生成工具装了、但没勾「使用 C++ 的桌面开发」时就是这个样子。
echo.
echo   修法（任选一种）：
echo     1. 打开「Visual Studio Installer」- 修改「生成工具」- 勾上
echo        「使用 C++ 的桌面开发」- 安装（约 2-3 GB）。
echo     2. 或者用管理员命令行执行这一条：
echo        "%%ProgramFiles(x86)%%\Microsoft Visual Studio\Installer\vs_installer.exe" modify --installPath "%%ProgramFiles(x86)%%\Microsoft Visual Studio\2022\BuildTools" --add Microsoft.VisualStudio.Workload.VCTools --includeRecommended
echo.
echo   装完再双击本脚本即可。
goto :hold

:abort
echo.
echo   打包已中止。处理上面的问题后再双击本脚本即可。
goto :hold

:fail
echo.
echo   [失败] 打包没有成功，上面的输出里有原因。常见原因：
echo     - "timeout: global"：首次打包要去 GitHub 下 NSIS 工具链，被网络卡住了；
echo       挂上代理重跑一次，成功之后就缓存在 %LOCALAPPDATA%\tauri，不再下载。
echo     - 杀毒软件拦住了 nsis_tauri_utils：把 %LOCALAPPDATA%\tauri 加进排除项再试。
echo     - "NSIS CRC 不匹配"：安装包在生成后被改动或复制不完整。关掉其它正在
echo       打包的窗口、确认杀毒软件没有拦截，然后重新运行本脚本。
goto :hold

:hold
call :check_agents
if defined HOLD goto :pause_fail
rem 默认不停留：留几秒让人看清最后几行，然后自己关掉。
echo   （窗口 20 秒后自动关闭；想停住看输出请用 build-setup.bat hold 重跑）
ping -n 21 127.0.0.1 >nul
exit /b 1

:pause_fail
echo.
pause
exit /b 1

rem ── 规矩检查：AGENTS.md 是给 AI 代理的作业须知，规矩写进文档也要有检查 ──
:check_agents
echo.
echo   [规矩] 核对 AGENTS.md 里的作业须知 ...
node "%~dp0tools\agents-check.mjs"
if errorlevel 1 echo   [警告] AGENTS.md 少了上面的条目：规矩是给下一个人的，补上再打包。
exit /b 0
