#!/bin/bash
# =============================================================================
# 作者: qingyuai
# 说明: Linux/macOS 下从仓库根目录发布 npm 包
# =============================================================================

set -e
cd "$(dirname "$0")/.."

PKG_VERSION=$(node -p "require('./package.json').version")

echo "开始发布 build-deploy-tools@${PKG_VERSION} 到 npm..."

if ! npm whoami &> /dev/null; then
  echo "未登录 npm，请先运行: npm login"
  echo "若遇 2FA/Token 问题，参阅 docs/publish/2fa-and-token.md"
  exit 1
fi

echo "npm 登录状态正常"
echo "打包测试..."
npm pack --dry-run

read -p "是否确认发布到 npm? (y/n) " -n 1 -r
echo
if [[ ! $REPLY =~ ^[Yy]$ ]]; then
  echo "已取消发布"
  exit 1
fi

echo "正在发布..."
npm publish

echo "发布成功！"
echo "包地址: https://www.npmjs.com/package/build-deploy-tools"
echo "版本: ${PKG_VERSION}"
