#!/usr/bin/env node

/**
 * 验证同步文件数量日志只统计源目录文件，不包含目标目录中的旧产物
 * 运行: node tests/test-sync-count.js
 */

const fs = require('fs')
const os = require('os')
const path = require('path')

const { RETRY_CONFIG } = require('../lib/utils')
RETRY_CONFIG.maxRetries = 0
RETRY_CONFIG.retryDelay = 0

const { copyDirectoryWithRetry } = require('../lib/file-operations')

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

async function main () {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'bdt-sync-count-'))
  const sourceDir = path.join(tmpRoot, 'build')
  const targetDir = path.join(tmpRoot, 'target')

  try {
    // 源目录：3 个文件（另有 .svn 元数据不应计入）
    fs.mkdirSync(path.join(sourceDir, 'assets', 'js'), { recursive: true })
    fs.mkdirSync(path.join(sourceDir, '.svn'), { recursive: true })
    fs.writeFileSync(path.join(sourceDir, 'index.html'), '<html></html>')
    fs.writeFileSync(path.join(sourceDir, 'favicon.png'), 'png')
    fs.writeFileSync(path.join(sourceDir, 'assets', 'js', 'app.js'), '// app')
    fs.writeFileSync(path.join(sourceDir, '.svn', 'entries'), 'svn')

    // 目标目录：先放 2 个旧产物，模拟清理前仍存在的历史文件
    fs.mkdirSync(targetDir, { recursive: true })
    fs.writeFileSync(path.join(targetDir, 'stale-1.js'), 'old')
    fs.writeFileSync(path.join(targetDir, 'stale-2.js'), 'old')

    const logs = []
    const originalLog = console.log
    console.log = (...args) => logs.push(args.join(' '))
    try {
      await copyDirectoryWithRetry(sourceDir, targetDir)
    } finally {
      console.log = originalLog
    }

    assert(
      logs.some(line => line.includes('已同步 3 个文件')),
      '同步日志应只统计源目录的 3 个文件'
    )
    assert(
      !logs.some(line => line.includes('已同步 5 个文件')),
      '同步日志不应包含目标目录的 2 个旧产物'
    )
    assert(
      fs.existsSync(path.join(targetDir, 'assets', 'js', 'app.js')),
      '源目录文件应已复制到目标目录'
    )
    assert(
      !fs.existsSync(path.join(targetDir, '.svn')),
      '源目录 .svn 不应被复制到目标目录'
    )
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true })
  }

  console.log(`\n结果: ${passed} 通过, ${failed} 失败`)
  process.exit(failed > 0 ? 1 : 0)
}

main().catch(error => {
  console.error('❌ 测试执行失败:', error)
  process.exit(1)
})
