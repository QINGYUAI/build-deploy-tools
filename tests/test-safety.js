#!/usr/bin/env node

/**
 * 验证安全与健壮性修复：
 * - 源/目标路径包含校验
 * - 含 = 的参数值不被截断
 * - SVN 冲突识别只检查状态列
 * - 通知失败不抛错
 * 运行: node tests/test-safety.js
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

// 在加载模块前替换 toasted-notifier，模拟通知发送失败
const notifierPath = require.resolve('toasted-notifier')
require.cache[notifierPath] = {
  id: notifierPath,
  filename: notifierPath,
  loaded: true,
  exports: {
    notify: (options, callback) => callback(new Error('simulated notify failure')),
    once: () => {},
    removeListener: () => {}
  }
}

const { resolveTargetDir, notification, svnOperations, utils } = require('../index')
const { parseArguments } = require('../bin/build-copy')

async function main () {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'bdt-safety-'))

  // 1. resolveTargetDir 路径安全校验
  const source = path.join(tmpRoot, 'src', 'mobile')
  const targetParent = path.join(tmpRoot, 'target')
  assert(
    resolveTargetDir(source, targetParent) === path.join(targetParent, 'mobile'),
    '正常源/目标路径解析正确'
  )

  let thrown = null
  try {
    resolveTargetDir(path.join(targetParent, 'mobile'), targetParent)
  } catch (error) {
    thrown = error
  }
  assert(
    thrown !== null && thrown.message.includes('不能相同或互相包含'),
    '源目录与目标目录相同时应拒绝'
  )

  thrown = null
  try {
    resolveTargetDir(targetParent, path.join(targetParent, 'wc'))
  } catch (error) {
    thrown = error
  }
  assert(
    thrown !== null && thrown.message.includes('不能相同或互相包含'),
    '目标目录位于源目录内部时应拒绝'
  )

  thrown = null
  try {
    resolveTargetDir(path.join(targetParent, 'mobile', 'mobile'), targetParent)
  } catch (error) {
    thrown = error
  }
  assert(
    thrown !== null && thrown.message.includes('不能相同或互相包含'),
    '源目录位于目标目录内部时应拒绝'
  )

  // 2. 参数值包含 = 时不应被截断
  const originalArgv = process.argv.slice()
  process.argv = [
    'node',
    'test-safety.js',
    '--build=my=app',
    '--target=D:/a=b',
    '--source=./dist=1'
  ]
  assert(utils.getFileName() === 'my=app', '--build 值含 = 时完整保留')
  assert(utils.getTargetDir() === 'D:/a=b', '--target 值含 = 时完整保留')
  assert(utils.getSourceDir() === './dist=1', '--source 值含 = 时完整保留')

  process.argv = [
    'node',
    'test-safety.js',
    '--message=fix: a=b',
    '--target=C:/x=y',
    '--build=mobile',
    '--prefix=[p=q]',
    '--suffix=s'
  ]
  const parsed = parseArguments()
  assert(parsed.commitMessage === 'fix: a=b', '--message 值含 = 时完整保留')
  assert(parsed.targetParentDir === 'C:/x=y', 'parseArguments target 值含 = 时完整保留')
  assert(
    parsed.commitOptions.prefix === '[p=q]' &&
      parsed.commitOptions.suffix === 's',
    'prefix/suffix 值含 = 时完整保留'
  )
  process.argv = originalArgv

  // 3. SVN 冲突识别
  assert(
    svnOperations.hasSvnConflict('?       C report.txt\n') === false,
    '未版本化文件名包含 C 不应误报冲突'
  )
  assert(
    svnOperations.hasSvnConflict('C       src/app.js\n') === true,
    '文本冲突应被识别'
  )
  assert(
    svnOperations.hasSvnConflict('      C assets\n') === true,
    '树冲突应被识别'
  )
  assert(
    svnOperations.hasSvnConflict('M       src/app.js\n') === false,
    '普通修改不应误报冲突'
  )

  // 4. SVN 元数据识别（不依赖 svn 命令）
  const wcDir = path.join(tmpRoot, 'wc')
  fs.mkdirSync(path.join(wcDir, '.svn'), { recursive: true })
  assert(svnOperations.hasSvnMetadata(wcDir) === true, '含 .svn 的目录应识别为工作副本')
  assert(
    svnOperations.hasSvnMetadata(path.join(tmpRoot, 'plain')) === false,
    '普通目录不应识别为工作副本'
  )

  // 5. 通知失败不应抛出异常影响部署结果
  const notifyResult = await notification.notify('测试', '内容', { silent: true })
  assert(
    notifyResult &&
      notifyResult.success === false &&
      notifyResult.error === 'simulated notify failure',
    '通知失败应返回失败结果而不是抛错'
  )

  fs.rmSync(tmpRoot, { recursive: true, force: true })

  console.log(`\n结果: ${passed} 通过, ${failed} 失败`)
  process.exit(failed > 0 ? 1 : 0)
}

main().catch(error => {
  console.error('❌ 测试执行失败:', error)
  process.exit(1)
})
