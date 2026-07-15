# npm 2FA 与 Token 排查

npm 要求启用双因素认证（2FA），或使用带 Bypass 2FA 权限的 Granular Access Token，才能发布包。

## 常见错误

| 错误 | 含义 |
|------|------|
| `403 Forbidden - Two-factor authentication...` | 未启用 2FA，或 Token 未开 Bypass 2FA |
| `403 You may not perform that action with these credentials` | Token 权限不足或类型错误 |
| `401 Unauthorized` | 未登录或认证已失效 |

## 方案一：启用 2FA（推荐）

1. 打开 npm 账户 → **Security**，启用 Two-factor authentication  
   - 推荐使用 Authenticator App（Google / Microsoft / Authy）
   - **务必保存恢复码**
2. 重新登录并发布：

```powershell
npm logout
npm config set registry https://registry.npmjs.org/
npm login
# 按提示输入 Username / Password / Email / OTP
npm whoami
npm publish
```

命令行也可尝试：

```powershell
npm profile enable-2fa auth-and-writes
```

## 方案二：Granular Access Token

1. 打开 [Token 管理](https://www.npmjs.com/settings/~/tokens)
2. 创建 **Granular Access Token**（不要用已废弃的 Classic Token）
3. 权限配置：
   - Package：`build-deploy-tools`
   - Permission：**Read and Publish**
   - 勾选 **Bypass 2FA**
4. 立即复制 Token（只显示一次），然后：

```powershell
npm logout
npm config set //registry.npmjs.org/:_authToken YOUR_TOKEN_HERE
npm whoami
npm publish
```

## 验证清单

- [ ] Registry 为 `https://registry.npmjs.org/`
- [ ] `npm whoami` 显示正确用户名
- [ ] `npm owner ls build-deploy-tools` 包含你的账号
- [ ] 本地版本大于 npm 上已发布版本
- [ ] Token（如使用）类型为 Granular，且含 Publish + Bypass 2FA

## 验证码无效时

- 检查手机时间是否准确
- 使用最新 30 秒内的 OTP
- 丢失设备时使用恢复码；无恢复码需联系 npm 支持
