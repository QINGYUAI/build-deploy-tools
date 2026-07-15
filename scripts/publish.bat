@echo off
REM =============================================================================
REM 作者: qingyuai
REM 说明: Windows 下从仓库根目录发布 npm 包
REM =============================================================================

setlocal
cd /d "%~dp0.."

for /f "tokens=2 delims=:," %%v in ('findstr /r "\"version\"" package.json') do (
  set "PKG_VERSION=%%~v"
  goto :version_done
)
:version_done
set PKG_VERSION=%PKG_VERSION: =%
set PKG_VERSION=%PKG_VERSION:"=%

echo 开始发布 build-deploy-tools@%PKG_VERSION% 到 npm...

npm whoami >nul 2>&1
if errorlevel 1 (
    echo 未登录 npm，请先运行: npm login
    echo 若遇 2FA/Token 问题，参阅 docs\publish\2fa-and-token.md
    pause
    exit /b 1
)

echo npm 登录状态正常
echo 打包测试...
call npm pack --dry-run
if errorlevel 1 (
    echo 打包检查失败
    pause
    exit /b 1
)

set /p confirm="是否确认发布到 npm? (y/n): "
if /i not "%confirm%"=="y" (
    echo 已取消发布
    pause
    exit /b 1
)

echo 正在发布...
call npm publish

if errorlevel 1 (
    echo 发布失败，请检查错误信息
    echo 排查文档: docs\publish\2fa-and-token.md
    pause
    exit /b 1
) else (
    echo 发布成功！
    echo 包地址: https://www.npmjs.com/package/build-deploy-tools
    echo 版本: %PKG_VERSION%
)

pause
endlocal
