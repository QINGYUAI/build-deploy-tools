# npm 发布指南

> 维护者文档：如何将 `build-deploy-tools` 发布到 npm。

## 发布前检查

1. 确认 `package.json` 版本号符合[语义化版本](https://semver.org/lang/zh-CN/)
2. 更新 `CHANGELOG.md`
3. 本地验证打包内容：

```powershell
npm pack --dry-run
```

1. 确认 registry 为官方源：

```powershell
npm config set registry https://registry.npmjs.org/
npm whoami
```

## 发布步骤

```powershell
# 1. 登录（启用 2FA 后需输入 OTP）
npm login

# 2. 确认身份与远端版本
npm whoami
npm view build-deploy-tools version

# 3. 发布
npm publish

# 或使用仓库脚本（在仓库根目录执行）
.\scripts\publish.bat          # Windows
# bash scripts/publish.sh      # Linux / macOS
```

## 版本号更新

```powershell
npm version patch   # 1.6.5 -> 1.6.6
npm version minor   # 1.6.5 -> 1.7.0
npm version major   # 1.6.5 -> 2.0.0
npm publish
```

## 发布后

1. 提交版本变更与 CHANGELOG
2. 打 Tag 并推送：

```powershell
git tag v1.6.5
git push origin v1.6.5
```

1. 在 [npm 包页面](https://www.npmjs.com/package/build-deploy-tools) 确认版本

## 故障排除

遇到 403 / 2FA / Token 问题，请参阅：[2FA 与 Token 排查](./2fa-and-token.md)

也可先运行环境检查脚本：

```powershell
.\scripts\fix-publish.ps1
```

## 相关链接

- [npm 登录](https://www.npmjs.com/login)
- [包页面](https://www.npmjs.com/package/build-deploy-tools)
- [安全设置（2FA）](https://www.npmjs.com/settings/~/)
- [Token 管理](https://www.npmjs.com/settings/~/tokens)
