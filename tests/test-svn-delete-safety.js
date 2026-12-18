#!/usr/bin/env node

/**
 * 验证 SVN 删除失败时的安全策略
 * 运行: node tests/test-svn-delete-safety.js
 */

const fs = require('fs')
const os = require('os')
const path = require('path')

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

// 在加载 svn-operations 前替换 execFileSync，模拟 SVN 命令结果
const childProcess = require('child_process')
const realExecFileSync = childProcess.execFileSync
let versioned = false

childProcess.execFileSync = (file, args = [], options = {}) => {
  if (file === 'svn' && args[0] === 'delete') {
    throw new Error('simulated delete failure')
  }
  if (file === 'svn' && args[0] === 'info') {
    if (versioned) {
      return Buffer.from('Path: target\n')
    }
    throw new Error('simulated unversioned path')
  }
  return realExecFileSync(file, args, options)
}

const { RETRY_CONFIG } = require('../lib/utils')
RETRY_CONFIG.maxRetries = 0
RETRY_CONFIG.retryDelay = 0

const { executeSvnDelete } = require('../lib/svn-operations')

function createTarget () {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'bdt-delete-'))
  const target = path.join(root, 'userVam3')
  fs.mkdirSync(target, { recursive: true })
  fs.writeFileSync(path.join(target, 'stale-build.js'), 'old build')
  return target
}

function cleanup (target) {
  fs.rmSync(path.dirname(target), { recursive: true, force: true })
}

async function main () {
  // 1. 未纳入版本控制的残留目录：应物理删除并继续部署
  versioned = false
  const unversionedTarget = createTarget()
  const result = await executeSvnDelete(unversionedTarget)
  assert(result === true, '未版本化残留目录应返回成功')
  assert(!fs.existsSync(unversionedTarget), '未版本化残留目录应被物理删除')
  cleanup(unversionedTarget)

  // 2. 仍受版本控制且删除失败：应抛错中止，而不是继续复制
  versioned = true
  const versionedTarget = createTarget()
  let error = null
  try {
    await executeSvnDelete(versionedTarget)
  } catch (deleteError) {
    error = deleteError
  }
  assert(error !== null, '版本控制目录删除失败应抛错')
  assert(
    error !== null && error.message.includes('已中止部署'),
    '错误信息应说明已中止部署'
  )
  assert(fs.existsSync(versionedTarget), '版本控制目录应保持原样，等待人工处理')
  cleanup(versionedTarget)

  console.log(`\n结果: ${passed} 通过, ${failed} 失败`)
  process.exit(failed > 0 ? 1 : 0)
}

main().catch(error => {
  console.error('❌ 测试执行失败:', error)
  process.exit(1)
})
