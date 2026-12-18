#!/usr/bin/env node

/**
 * 验证提交成功后的修订号取自 svn commit 输出，而不是 svn log -r HEAD
 * 避免并发提交时把他人修订号误报为本次部署结果
 * 运行: node tests/test-svn-commit-revision.js
 */

const fs = require('fs')
const os = require('os')
const path = require('path')
const { EventEmitter } = require('events')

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

const childProcess = require('child_process')
const realExecFileSync = childProcess.execFileSync
const realSpawn = childProcess.spawn

let commitOutput = ''
const execCalls = []
const spawnCalls = []

childProcess.execFileSync = (file, args = [], options = {}) => {
  execCalls.push([file, args])
  if (file === 'svn' && args[0] === 'status') {
    return 'M       userVam4/index.html\n'
  }
  if (file === 'svn' && args[0] === 'add') {
    return ''
  }
  if (file === 'svn' && args[0] === 'log') {
    // 模拟并发场景：HEAD 已指向其他开发者的提交
    return 'r999 | other | 2026-12-18 | 其他人的提交\n'
  }
  return realExecFileSync(file, args, options)
}

childProcess.spawn = (command, args = [], options = {}) => {
  spawnCalls.push({ command, args, options })
  const proc = new EventEmitter()
  proc.stdout = new EventEmitter()
  proc.stderr = new EventEmitter()
  proc.stdin = new EventEmitter()
  process.nextTick(() => {
    proc.stdout.emit('data', Buffer.from(commitOutput))
    proc.emit('close', 0)
  })
  return proc
}

const { RETRY_CONFIG } = require('../lib/utils')
RETRY_CONFIG.maxRetries = 0
RETRY_CONFIG.retryDelay = 0

const { commitToSvnWithRetry } = require('../lib/svn-operations')

async function runCommit (output) {
  commitOutput = output
  execCalls.length = 0
  spawnCalls.length = 0
  const logs = []
  const originalLog = console.log
  console.log = (...args) => logs.push(args.join(' '))
  try {
    const result = await commitToSvnWithRetry(
      path.join(os.tmpdir(), 'bdt-revision', 'userVam4'),
      path.join(os.tmpdir(), 'bdt-revision'),
      'fix: revision test',
      false
    )
    return { result, logs }
  } finally {
    console.log = originalLog
  }
}

async function main () {
  try {
    // 1. commit 输出包含真实修订号时，应直接使用该修订号
    const first = await runCommit(
      'Sending        userVam4/index.html\r\n' +
      'Transmitting file data .done\r\n' +
      'Committing transaction...\r\n' +
      'Committed revision 777.\r\n'
    )
    assert(first.result === true, '提交应成功返回')
    assert(
      first.logs.some(line => line.includes('提交成功 r777')),
      '应输出 svn commit 返回的真实修订号 r777'
    )
    assert(
      !first.logs.some(line => line.includes('r999')),
      '不应把 svn log HEAD 上他人的 r999 当成本次提交修订号'
    )
    assert(
      !execCalls.some(([file, args]) => file === 'svn' && args[0] === 'log'),
      '提交后不应再执行 svn log -r HEAD'
    )
    assert(
      spawnCalls.length === 1 && spawnCalls[0].args[0] === 'commit',
      '应实际执行 svn commit'
    )

    // 2. commit 输出无法解析修订号时，不应回退读取 HEAD 误报他人修订号
    const second = await runCommit('提交完成，但没有标准修订号输出\r\n')
    assert(second.result === true, '输出无修订号时提交仍应成功')
    assert(
      second.logs.some(line => line.includes('提交成功')) &&
        !second.logs.some(line => line.includes('r999')),
      '无法解析修订号时不应误报 HEAD 上他人的修订号'
    )
    assert(
      !execCalls.some(([file, args]) => file === 'svn' && args[0] === 'log'),
      '无法解析修订号时也不应回退执行 svn log HEAD'
    )
  } finally {
    childProcess.execFileSync = realExecFileSync
    childProcess.spawn = realSpawn
  }

  console.log(`\n结果: ${passed} 通过, ${failed} 失败`)
  process.exit(failed > 0 ? 1 : 0)
}

main().catch(error => {
  console.error('❌ 测试执行失败:', error)
  childProcess.execFileSync = realExecFileSync
  childProcess.spawn = realSpawn
  process.exit(1)
})
