#!/usr/bin/env node

/**
 * 验证增量同步不会 replace 目录节点，且能清理旧构建产物
 * 依赖 svn / svnadmin；不可用时自动跳过
 * 运行: node tests/test-svn-incremental-sync.js
 */

const fs = require('fs')
const os = require('os')
const path = require('path')
const { execSync } = require('child_process')
const fse = require('fs-extra')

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

function hasCommand (command) {
  try {
    execSync(`${command} --version`, { stdio: 'pipe' })
    return true
  } catch (error) {
    return false
  }
}

if (!hasCommand('svn') || !hasCommand('svnadmin')) {
  console.log('⚠️ 未检测到 svn/svnadmin，跳过集成测试')
  process.exit(0)
}

const { removeStaleSvnEntries } = require('../lib/svn-operations')

function run (command, cwd) {
  return execSync(command, {
    cwd,
    encoding: 'utf8',
    stdio: 'pipe'
  })
}

function writeBuild (root, generation, options = {}) {
  const jsDir = path.join(root, 'assets', 'js')
  fs.mkdirSync(jsDir, { recursive: true })
  fs.writeFileSync(path.join(jsDir, `app-${generation}.js`), `// ${generation}`)
  // 含空格与 & 的文件名，验证 svn 命令以参数数组执行时不依赖 shell 转义
  fs.writeFileSync(
    path.join(jsDir, `chunk & vendor-${generation}.js`),
    `// ${generation}`
  )
  fs.writeFileSync(
    path.join(root, 'index.html'),
    `<script src="./assets/js/app-${generation}.js"></script>`
  )
  if (options.legacy) {
    const legacyDir = path.join(root, 'assets', 'legacy')
    fs.mkdirSync(legacyDir, { recursive: true })
    fs.writeFileSync(path.join(legacyDir, 'old.js'), 'legacy')
  }
}

async function main () {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'bdt-sync-'))
  const repoDir = path.join(tmpRoot, 'repo')
  const wcDir = path.join(tmpRoot, 'wc')
  const sourceDir = path.join(tmpRoot, 'dist')
  const repoUrl = process.platform === 'win32'
    ? `file:///${repoDir.replace(/\\/g, '/')}`
    : `file://${repoDir}`

  try {
    execSync(`svnadmin create "${repoDir}"`, { stdio: 'pipe' })
    run(`svn checkout "${repoUrl}" "${wcDir}"`, tmpRoot)

    const targetDir = path.join(wcDir, 'userVam3')

    // 第一次发布：v1（含后续构建不再生成的 legacy 目录）
    writeBuild(targetDir, '111', { legacy: true })
    run('svn add userVam3', wcDir)
    run('svn commit userVam3 -m "deploy v1"', wcDir)

    // 第二次构建：文件名完全不同
    writeBuild(sourceDir, '222')

    // 模拟部署：先覆盖复制，再增量清理
    fse.copySync(sourceDir, targetDir, { overwrite: true })
    const result = await removeStaleSvnEntries(targetDir, sourceDir)
    run('svn add --force userVam3', wcDir)
    run('svn commit userVam3 -m "deploy v2"', wcDir)

    assert(result.removedFiles === 2, '应删除 2 个旧文件')
    assert(result.removedDirs === 1, '应删除 1 个旧目录')
    assert(
      !fs.existsSync(path.join(targetDir, 'assets', 'js', 'app-111.js')),
      '旧代 JS 已删除'
    )
    assert(
      !fs.existsSync(
        path.join(targetDir, 'assets', 'js', 'chunk & vendor-111.js')
      ),
      '含空格与 & 的旧文件已删除'
    )
    assert(
      fs.existsSync(path.join(targetDir, 'assets', 'js', 'app-222.js')),
      '新代 JS 已存在'
    )
    assert(
      fs.existsSync(
        path.join(targetDir, 'assets', 'js', 'chunk & vendor-222.js')
      ),
      '含空格与 & 的新文件已存在'
    )
    assert(
      !fs.existsSync(path.join(targetDir, 'assets', 'legacy')),
      '新构建中不存在的目录已删除'
    )

    // 直接查询仓库 URL，避免工作副本混合版本影响 log 结果
    const targetUrl = `${repoUrl}/userVam3`

    // 目录节点历史应连续保留
    const log = run(`svn log --quiet "${targetUrl}"`, wcDir)
    const revisions = log.split(/\r?\n/).filter(line => /^r\d+/.test(line))
    assert(revisions.length >= 2, 'userVam3 的历史应保留两次提交')

    // 最新提交应为 D + A，而不是整目录 R
    const lastLog = run(`svn log -v -l 1 "${targetUrl}"`, wcDir)
    assert(
      lastLog.includes('D /userVam3/assets/js/app-111.js'),
      '最新提交应包含旧文件删除'
    )
    assert(
      lastLog.includes('D /userVam3/assets/js/chunk & vendor-111.js'),
      '最新提交应包含含空格与 & 的旧文件删除'
    )
    assert(
      lastLog.includes('D /userVam3/assets/legacy'),
      '最新提交应包含旧目录删除'
    )
    assert(
      lastLog.includes('A /userVam3/assets/js/app-222.js'),
      '最新提交应包含新文件添加'
    )
    assert(
      lastLog.includes('A /userVam3/assets/js/chunk & vendor-222.js'),
      '最新提交应包含含空格与 & 的新文件添加'
    )
    assert(!/^\s+R \/userVam3\s*$/m.test(lastLog), '不应出现整目录 replace')

    // 未纳入版本控制的目标目录：旧文件也应被物理清理
    const unversionedTarget = path.join(wcDir, 'userVam4')
    writeBuild(unversionedTarget, '000')
    const sourceDir2 = path.join(tmpRoot, 'dist2')
    writeBuild(sourceDir2, '333')
    fse.copySync(sourceDir2, unversionedTarget, { overwrite: true })
    const unversionedResult = await removeStaleSvnEntries(
      unversionedTarget,
      sourceDir2
    )
    assert(
      unversionedResult.removedFiles === 2,
      '未版本化目标的旧文件应被物理删除'
    )
    assert(
      !fs.existsSync(path.join(unversionedTarget, 'assets', 'js', 'app-000.js')),
      '未版本化旧文件已删除'
    )
    assert(
      !fs.existsSync(
        path.join(unversionedTarget, 'assets', 'js', 'chunk & vendor-000.js')
      ),
      '未版本化含空格与 & 的旧文件已删除'
    )

    console.log(`\n结果: ${passed} 通过, ${failed} 失败`)
  } finally {
    fse.removeSync(tmpRoot)
  }

  process.exit(failed > 0 ? 1 : 0)
}

main().catch(error => {
  console.error('❌ 测试执行失败:', error)
  process.exit(1)
})
