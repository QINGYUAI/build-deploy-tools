/**
 * 验证 SVN 提交信息编码写入逻辑
 * 作者: qingyuai
 *
 * 运行: node tests/test-svn-commit-encoding.js
 */

const fs = require('fs')
const {
  sanitizeCommitMessage,
  writeCommitMessageFile,
  cleanupCommitMessageFile
} = require('../lib/svn-operations')

let passed = 0
let failed = 0

function assert (condition, name) {
  if (condition) {
    console.log(`✅ ${name}`)
    passed++
  } else {
    console.error(`❌ ${name}`)
    failed++
  }
}

// 1. 保留 Conventional Commit 前缀
const conventional = sanitizeCommitMessage(
  'fix: 补全 Authorization 请求头透传并修复达梦单位列表重复别名'
)
assert(
  conventional.startsWith('fix: '),
  'sanitize 应保留 fix: 前缀'
)
assert(
  conventional.includes('补全 Authorization'),
  'sanitize 应保留中文内容'
)

// 2. 仅改写版本号冒号格式
const versionStyle = sanitizeCommitMessage('v1.4.0: 发布说明')
assert(
  versionStyle.startsWith('v1.4.0 - '),
  'sanitize 应将版本号冒号改为 " - "'
)

// 3. UTF-8 无 BOM 写入
const sample = 'feat: 添加用户登录功能'
const tmp = writeCommitMessageFile(sample)
try {
  const buf = fs.readFileSync(tmp)
  const hasBom = buf.length >= 3 && buf[0] === 0xef && buf[1] === 0xbb && buf[2] === 0xbf
  assert(!hasBom, '临时文件应为 UTF-8 无 BOM')
  assert(buf.toString('utf8') === sample, '临时文件内容应为原始 Unicode 字符串')
} finally {
  cleanupCommitMessageFile(tmp)
}

console.log(`\n结果: ${passed} 通过, ${failed} 失败`)
process.exit(failed > 0 ? 1 : 0)
