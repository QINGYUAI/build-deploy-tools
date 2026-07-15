# =============================================================================
# 作者: qingyuai
# 说明: 检查 npm 发布环境（registry、登录、本地/远端版本、打包）
# 用法: 在仓库根目录执行 .\scripts\fix-publish.ps1
# =============================================================================

$ErrorActionPreference = 'Continue'
Set-Location (Join-Path $PSScriptRoot '..')

Write-Host "检查 npm 发布环境..." -ForegroundColor Cyan

Write-Host "`n[1/4] 检查 registry..." -ForegroundColor Yellow
$registry = npm config get registry
Write-Host "当前 registry: $registry" -ForegroundColor Gray
if ($registry -notmatch 'registry\.npmjs\.org') {
  Write-Host "检测到非官方 registry，切换到官方源..." -ForegroundColor Yellow
  npm config set registry https://registry.npmjs.org/
  Write-Host "已切换到 https://registry.npmjs.org/" -ForegroundColor Green
}

Write-Host "`n[2/4] 检查登录状态..." -ForegroundColor Yellow
$whoami = npm whoami 2>&1
if ($LASTEXITCODE -eq 0) {
  Write-Host "已登录: $whoami" -ForegroundColor Green
} else {
  Write-Host "未登录。请运行: npm login" -ForegroundColor Yellow
  Write-Host "2FA/Token 说明: docs/publish/2fa-and-token.md" -ForegroundColor Gray
}

Write-Host "`n[3/4] 对比版本..." -ForegroundColor Yellow
$localVersion = (Get-Content package.json -Raw | ConvertFrom-Json).version
Write-Host "本地版本: $localVersion" -ForegroundColor Green
$remoteVersion = npm view build-deploy-tools version 2>&1
if ($LASTEXITCODE -eq 0) {
  Write-Host "npm 版本: $remoteVersion" -ForegroundColor Green
} else {
  Write-Host "无法获取 npm 版本（可能未发布或无网络）" -ForegroundColor Yellow
}

Write-Host "`n[4/4] 验证打包..." -ForegroundColor Yellow
$packOutput = npm pack --dry-run 2>&1 | Out-String
if ($packOutput -match 'total files:') {
  Write-Host "打包验证通过" -ForegroundColor Green
} else {
  Write-Host "打包验证未通过，请检查输出" -ForegroundColor Yellow
  Write-Host $packOutput
}

Write-Host "`n完成。发布步骤见: docs/publish/README.md" -ForegroundColor Cyan
Write-Host "下一步: npm login 后执行 npm publish 或 .\scripts\publish.bat" -ForegroundColor White
