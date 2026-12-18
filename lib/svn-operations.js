/**
 * SVN操作模块
 * 提供SVN更新、提交、删除等功能
 *
 * @author qingyuai
 */

const fs = require('fs')
const os = require('os')
const path = require('path')
const { execSync, execFileSync } = require('child_process')
const {
  retryOperation,
  RETRY_CONFIG,
  createProgressBar,
  createMultiStageProgressBar,
  delay
} = require('./utils')
const {
  createTechMultiStageProgress,
  createTechSpinner,
  showTechError
} = require('./modern-progress')

/**
 * 统一的消息格式化函数
 * @param {string} type - 消息类型: 'info', 'success', 'warning', 'error', 'system'
 * @param {string} message - 消息内容
 * @returns {string} 格式化后的消息
 */
function formatSystemMessage (type, message) {
  const icons = {
    info: '📊',
    success: '✅',
    warning: '⚠️',
    error: '❌',
    system: '🔧',
    process: '🔄',
    engine: '🚀'
  }

  const icon = icons[type] || '📊'
  return `${icon} ${message}`
}

/**
 * 清理提交信息，移除可能导致SVN错误的特殊字符
 * 保留 Conventional Commit 前缀（如 feat: / fix:），避免破坏中文提交规范
 *
 * @author qingyuai
 * @param {string} message - 原始提交信息
 * @returns {string} 清理后的提交信息
 */
function sanitizeCommitMessage (message) {
  if (!message || typeof message !== 'string') {
    return '更新构建文件'
  }

  let result = message
    .trim()
    // 移除可能导致SVN解析错误的字符
    .replace(/["'`]/g, '') // 移除引号
    .replace(/[\r\n\t]/g, ' ') // 替换换行符和制表符为空格
    .replace(/\s+/g, ' ') // 合并多个空格
    .replace(/[<>|&]/g, '') // 移除可能的XML/命令行特殊字符
    // 仅处理「版本号:」格式，保留 feat:/fix: 等规范前缀
    .replace(/^([vV]?\d+\.\d+\.\d+):\s*/, '$1 - ')
    .substring(0, 200)
    .trim()

  return result || '更新构建文件'
}

/**
 * 将提交信息写入 UTF-8（无 BOM）临时文件，供 svn -F 使用
 * Windows 下禁止对 -m 直接传中文，否则会按系统 ACP 误解析导致入库乱码
 *
 * @author qingyuai
 * @param {string} message - 提交信息
 * @returns {string} 临时文件绝对路径
 */
function writeCommitMessageFile (message) {
  const tmpPath = path.join(
    os.tmpdir(),
    `svn-msg-${Date.now()}-${Math.random().toString(16).slice(2)}.txt`
  )
  // UTF-8 无 BOM，配合 svn --encoding utf-8
  fs.writeFileSync(tmpPath, message, { encoding: 'utf8' })
  return tmpPath
}

/**
 * 安全删除提交信息临时文件
 *
 * @author qingyuai
 * @param {string|null} tmpPath - 临时文件路径
 */
function cleanupCommitMessageFile (tmpPath) {
  if (!tmpPath) return
  try {
    if (fs.existsSync(tmpPath)) {
      fs.unlinkSync(tmpPath)
    }
  } catch (cleanupError) {
    if (process.env.DEBUG === 'true') {
      console.warn('⚠️  清理 SVN 提交信息临时文件失败:', cleanupError.message)
    }
  }
}

/**
 * 执行SVN命令（无超时限制，等待命令自然完成）
 * @param {string} command - SVN命令
 * @param {string} cwd - 执行目录
 * @param {string} errorMessage - 错误提示信息
 * @param {boolean} showProgress - 是否显示进度条
 * @returns {Promise<boolean>} 执行结果
 */
async function executeSvn (command, cwd, errorMessage, showProgress = false) {
  let progressBar = null

  try {
    if (process.env.DEBUG === 'true') {
      console.log(`  $ ${command}`)
    }

    if (showProgress) {
      progressBar = createProgressBar(2000, `⏳ ${command}`)
    }

    execSync(command, {
      cwd,
      stdio: 'pipe'
      // 已取消 timeout，等待命令自然完成
    })

    if (progressBar) {
      progressBar.stop()
    }

    return true
  } catch (error) {
    if (progressBar) {
      progressBar.stop()
    }

    console.error(`❌ ${errorMessage}: ${error.message}`)
    throw error
  }
}

/**
 * 以参数数组方式执行 svn 子命令（不经过 shell，避免命令注入与引号转义问题）
 * @param {string[]} args - svn 参数列表
 * @param {string} cwd - 执行目录
 * @param {Object} options - execFileSync 选项
 * @returns {string|Buffer} 命令输出
 */
function runSvn (args, cwd, options = {}) {
  if (process.env.DEBUG === 'true') {
    console.log(`  $ svn ${args.join(' ')}`)
  }
  return execFileSync('svn', args, { cwd, stdio: 'pipe', ...options })
}

/**
 * 执行 svn 子命令并统一错误提示
 * @param {string[]} args - svn 参数列表
 * @param {string} cwd - 执行目录
 * @param {string} errorMessage - 错误提示信息
 * @returns {Promise<string|Buffer>}
 */
async function executeSvnArgs (args, cwd, errorMessage) {
  try {
    return runSvn(args, cwd)
  } catch (error) {
    console.error(`❌ ${errorMessage}: ${error.message}`)
    throw error
  }
}

/**
 * 高级SVN工作目录清理（增强版）
 * 处理工作队列中断和文件占用问题
 * @param {string} cwd - 执行目录
 * @returns {Promise<boolean>} 清理结果
 */
async function forceCleanupSvn (cwd) {
  console.log('🧹 SVN 清理中...')
  
  try {
    await executeSvnArgs(['cleanup'], cwd, 'SVN核心清理失败')
    console.log('✅ 清理完成')
    return true
  } catch (error) {
    console.log(`⚠️ 清理失败: ${error.message}`)
  }

  // 阶段2: 尝试带参数的清理
  const advancedCleanupArgs = [
    ['cleanup', '--remove-unversioned'],
    ['cleanup', '--remove-ignored'],
    ['cleanup', '--include-externals']
  ]

  for (const args of advancedCleanupArgs) {
    try {
      await executeSvnArgs(args, cwd, 'SVN 清理失败')
      console.log('✅ 清理完成')
      return true
    } catch (error) {
      console.log(`⚠️ svn ${args.join(' ')} 失败`)
    }
  }

  // 阶段3: 尝试手动解决工作队列问题
    try {
      await handleSvnWorkQueue(cwd)
      await executeSvnArgs(['cleanup'], cwd, 'SVN 清理失败')
      console.log('✅ 清理完成')
    return true
  } catch (error) {
    console.log(`⚠️ 修复失败: ${error.message}`)
  }

  console.log('❌ 清理失败，请手动处理')
  return false
}

/**
 * 处理SVN工作队列问题
 * @param {string} cwd - 执行目录
 * @returns {Promise<void>}
 */
async function handleSvnWorkQueue (cwd) {
  const path = require('path')
  const fs = require('fs').promises

  try {
    // 尝试查找并处理.svn/wc.db文件
    const svnDir = path.join(cwd, '.svn')
    const wcDbPath = path.join(svnDir, 'wc.db')

    // 检查 SVN 工作数据库

    try {
      const stats = await fs.stat(wcDbPath)
      // 找到 SVN 数据库

      // 尝试使用sqlite3命令修复数据库（如果可用）
      try {
        // 尝试修复数据库
        execFileSync('sqlite3', [wcDbPath, 'PRAGMA integrity_check;'], {
          cwd: cwd,
          stdio: 'pipe'
        })

        // 数据库检查通过
      } catch (sqliteError) {
        // SQLite 不可用，跳过
      }
    } catch (statError) {
      // 未找到数据库
    }

    // 尝试关闭可能占用文件的进程
    await attemptFileUnlock(cwd)

  } catch (error) {
    console.log(`⚠️ 工作队列处理失败: ${error.message}`)
    throw error
  }
}

/**
 * 尝试解锁被占用的文件
 * @param {string} cwd - 执行目录
 * @returns {Promise<void>}
 */
async function attemptFileUnlock (cwd) {
  try {
    // 尝试解锁文件

    // 在Windows上尝试使用handle.exe或lsof查找占用文件的进程
    const os = require('os')

    if (os.platform() === 'win32') {
      try {
        // 尝试使用Windows的tasklist命令
        // 等待文件释放

        // 等待一段时间，让可能的文件操作完成
        await delay(2000)

        // 尝试强制垃圾回收
        if (global.gc) {
          global.gc()
          // 内存清理
        }

        // 解锁完成
      } catch (winError) {
        // 继续执行
      }
    }

  } catch (error) {
        // 解锁失败
  }
}

/**
 * 执行SVN更新，支持自动重试和cleanup（优化版）
 * @param {string} cwd - 执行目录
 * @returns {Promise<boolean>} 更新结果
 */
async function executeSvnUpdate (cwd) {
  const spinner = createTechSpinner('SVN 更新中...', 'ice')
  spinner.start()

  return await retryOperation(
    async () => {
      try {
        spinner.text = '正在更新...'

        await executeSvnArgs(['update'], cwd, '版本同步引擎失败')

        spinner.succeed('SVN 更新完成')
        return true
      } catch (error) {
        // 检查是否需要cleanup
        const needsCleanup = error.message && (
          error.message.includes('cleanup') ||
          error.message.includes('locked') ||
          error.message.includes('Previous operation has not finished') ||
          error.message.includes('E155037')
        )

        if (needsCleanup) {
          spinner.text = '清理中...'
          await forceCleanupSvn(cwd)

          spinner.text = '重试更新...'
          await executeSvnArgs(['update'], cwd, '版本同步引擎失败')

          spinner.succeed('SVN 更新完成')
          return true
        }

        spinner.fail(`❌ SVN 更新失败: ${error.message}`)
        throw error
      }
    },
    RETRY_CONFIG.maxRetries,
    RETRY_CONFIG.retryDelay,
    'SVN 更新'
  )
}

/**
 * 处理 SVN 删除失败
 * 只有确认目标目录已不存在、或未纳入版本控制时，才允许继续部署；
 * 仍受版本控制（冲突、锁定、权限等）时直接抛错，避免在旧产物上继续复制。
 *
 * @param {string} targetDir - 目标目录的完整路径
 * @param {Error} deleteError - 最后一次删除失败的错误
 * @returns {boolean} 是否已安全清理
 */
function handleDeleteFailure (targetDir, deleteError) {
  if (!fs.existsSync(targetDir)) {
    return true
  }

  const parentDir = path.dirname(targetDir)
  const folderName = path.basename(targetDir)
  let isVersioned = true

  try {
    runSvn(['info', folderName], parentDir)
  } catch (infoError) {
    isVersioned = false
  }

  if (isVersioned) {
    throw new Error(
      `SVN 删除失败，目标目录仍受版本控制，已中止部署以避免旧产物叠加: ${deleteError.message}`
    )
  }

  // 未纳入版本控制的残留目录可以安全地物理删除
  removePathSync(targetDir)
  console.log(formatSystemMessage('warning', `目标目录未纳入版本控制，已物理删除: ${folderName}`))
  return true
}

/**
 * SVN删除文件或目录（无进程占用版）
 * 在父目录执行删除命令，避免进程占用问题
 * @param {string} targetDir - 目标目录的完整路径
 * @returns {Promise<boolean>} 删除结果
 */
async function executeSvnDelete (targetDir) {
  const path = require('path')
  const parentDir = path.dirname(targetDir)
  const folderName = path.basename(targetDir)

  return await retryOperation(
    async () => {
      console.log(`🗑️ SVN 删除: ${folderName}`)

      try {
        // 第一次尝试：在父目录执行删除，不使用--force
        await executeSvnArgs(['delete', folderName], parentDir, '文件清除协议失败')
        console.log('✅ 删除完成')
        return true
      } catch (error) {
        // 检查是否是工作队列问题
        if (error.message && (
          error.message.includes('work queue') ||
          error.message.includes('E155009') ||
          error.message.includes('Previous operation has not finished') ||
          error.message.includes('E155037')
        )) {
          console.log('🧹 检测到锁定，正在清理...')
          await forceCleanupSvn(parentDir)

          // 清理后再次尝试删除
          try {
            await executeSvnArgs(['delete', folderName], parentDir, '修复后清除协议失败')
            console.log('✅ 删除完成')
            return true
          } catch (cleanupError) {
            console.log('🔄 修复后仍失败，启动强制清除模式...')
          }
        }

        try {
          // 如果失败，尝试使用--force参数
          await executeSvnArgs(['delete', '--force', folderName], parentDir, '强制删除失败')
          console.log('✅ 删除完成')
          return true
        } catch (forceError) {
          // 强制删除也失败时，检查是否是工作队列问题
          if (forceError.message && (
            forceError.message.includes('Previous operation has not finished') ||
            forceError.message.includes('E155037')
          )) {
            console.log('🧹 强制删除也遇到工作队列问题，再次清理...')
            await forceCleanupSvn(parentDir)

            try {
              await executeSvnArgs(['delete', '--force', folderName], parentDir, 'SVN最终删除失败')
              console.log('✅ SVN最终删除成功')
              return true
            } catch (finalError) {
              return handleDeleteFailure(targetDir, finalError)
            }
          } else {
            // 其他错误：仅在确认目录已不存在或未纳入版本控制时才继续
            return handleDeleteFailure(targetDir, forceError)
          }
        }
      }
    },
    RETRY_CONFIG.maxRetries,
    RETRY_CONFIG.retryDelay,
    'SVN删除'
  )
}

/**
 * 递归遍历目录，返回相对路径集合（统一使用 / 分隔）
 * @param {string} rootDir - 根目录
 * @returns {{ files: Set<string>, dirs: Set<string> }}
 */
function walkDirectoryEntries (rootDir) {
  const files = new Set()
  const dirs = new Set()

  function walk (currentDir, relativeDir) {
    const entries = fs.readdirSync(currentDir, { withFileTypes: true })
    for (const entry of entries) {
      if (entry.name === '.svn') continue
      const relativePath = relativeDir ? `${relativeDir}/${entry.name}` : entry.name
      const absolutePath = path.join(currentDir, entry.name)
      if (entry.isDirectory()) {
        dirs.add(relativePath)
        walk(absolutePath, relativePath)
      } else if (entry.isFile()) {
        files.add(relativePath)
      }
    }
  }

  walk(rootDir, '')
  return { files, dirs }
}

/**
 * 列出目标目录中受版本控制的所有路径（文件与目录）
 * 目标目录尚未纳入版本控制时返回空集合
 * @param {string} targetDir - 目标目录
 * @returns {Set<string>} 相对路径集合
 */
function listVersionedEntries (targetDir) {
  const versioned = new Set()

  try {
    runSvn(['info', '.'], targetDir)
  } catch (infoError) {
    // 目标目录未纳入版本控制：所有内容按未版本化处理
    return versioned
  }

  const output = runSvn(['list', '-R', '.'], targetDir, {
    encoding: 'utf8'
  })

  for (const line of output.split(/\r?\n/)) {
    let entry = line.trim()
    if (!entry) continue
    if (entry.startsWith('./')) {
      entry = entry.slice(2)
    }
    if (entry.endsWith('/')) {
      entry = entry.slice(0, -1)
    }
    if (entry) {
      versioned.add(entry)
    }
  }

  return versioned
}

/**
 * 物理删除文件或目录（兼容不支持 fs.rmSync 的 Node 版本）
 * @param {string} targetPath - 路径
 */
function removePathSync (targetPath) {
  if (typeof fs.rmSync === 'function') {
    fs.rmSync(targetPath, { recursive: true, force: true })
    return
  }
  try {
    fs.unlinkSync(targetPath)
  } catch (error) {
    fs.rmdirSync(targetPath, { recursive: true })
  }
}

/**
 * 分批执行 svn rm，避免 Windows 命令行长度限制
 * @param {string} targetDir - 执行目录
 * @param {string[]} paths - 相对路径列表
 */
function removeVersionedPaths (targetDir, paths) {
  const batchSize = 50
  for (let index = 0; index < paths.length; index += batchSize) {
    const batch = paths.slice(index, index + batchSize)
    try {
      runSvn(['rm', '--force', ...batch], targetDir)
    } catch (error) {
      throw new Error(`SVN 删除旧产物失败: ${error.message}`)
    }
  }
}

/**
 * 增量同步：删除目标目录中不存在于源目录的文件与目录
 * 保留目标目录节点本身，避免整目录 replace 导致 SVN 历史被重置
 * @param {string} targetDir - 目标目录（已复制新构建内容）
 * @param {string} sourceDir - 源目录（本次构建产物）
 * @returns {Promise<{removedFiles: number, removedDirs: number}>}
 */
async function removeStaleSvnEntries (targetDir, sourceDir) {
  const source = walkDirectoryEntries(sourceDir)
  const target = walkDirectoryEntries(targetDir)
  const versioned = listVersionedEntries(targetDir)

  // Windows / macOS 文件系统不区分大小写，比较时统一小写，避免误删刚复制的新文件
  const caseInsensitive = process.platform === 'win32' || process.platform === 'darwin'
  const normalize = entry => (caseInsensitive ? entry.toLowerCase() : entry)
  const sourceDirs = new Set([...source.dirs].map(normalize))
  const sourceFiles = new Set([...source.files].map(normalize))
  const versionedSet = new Set([...versioned].map(normalize))

  const staleDirs = new Set(
    [...target.dirs].filter(dir => !sourceDirs.has(normalize(dir)))
  )
  const topLevelStaleDirs = [...staleDirs].filter(dir => {
    const separatorIndex = dir.lastIndexOf('/')
    const parent = separatorIndex === -1 ? '' : dir.slice(0, separatorIndex)
    return !parent || !staleDirs.has(parent)
  }).sort((a, b) => a.localeCompare(b))

  let removedDirs = 0
  const removedPrefixes = []

  for (const dir of topLevelStaleDirs) {
    const absolutePath = path.join(targetDir, dir)
    if (versionedSet.has(normalize(dir))) {
      try {
        runSvn(['rm', '--force', dir], targetDir)
      } catch (error) {
        throw new Error(`SVN 删除旧目录失败 (${dir}): ${error.message}`)
      }
    } else {
      removePathSync(absolutePath)
    }
    removedDirs++
    removedPrefixes.push(`${normalize(dir)}/`)
  }

  const staleFiles = [...target.files].filter(
    file => !sourceFiles.has(normalize(file))
  )
  const versionedStaleFiles = []
  let removedFiles = 0

  for (const file of staleFiles) {
    const normalizedFile = normalize(file)
    if (removedPrefixes.some(prefix => normalizedFile.startsWith(prefix))) {
      continue
    }
    if (versionedSet.has(normalizedFile)) {
      versionedStaleFiles.push(file)
    } else {
      removePathSync(path.join(targetDir, file))
      removedFiles++
    }
  }

  removeVersionedPaths(targetDir, versionedStaleFiles)
  removedFiles += versionedStaleFiles.length

  console.log(`  ✓ 清理旧产物: ${removedFiles} 文件 / ${removedDirs} 目录`)
  return { removedFiles, removedDirs }
}

const SVN_LOCK_ERROR_PATTERNS = [
  'Previous operation has not finished',
  'E155037',
  'locked',
  'work queue',
  'E155009'
]

/**
 * 判断错误是否属于工作队列锁定类错误（可通过 cleanup 恢复）
 * @param {Error} error
 * @returns {boolean}
 */
function isWorkQueueLockError (error) {
  const message = (error && error.message) || ''
  return SVN_LOCK_ERROR_PATTERNS.some(pattern => message.includes(pattern))
}

/**
 * SVN添加文件（无进程占用版）
 * 在父目录执行添加命令，避免进程占用问题
 * @param {string} targetDir - 目标目录的完整路径
 * @param {Object} options - 可选配置，silent=true 时不显示独立 spinner
 * @returns {Promise<boolean>} 添加结果
 */
async function executeSvnAdd (targetDir, options = {}) {
  const { silent = false } = options
  const parentDir = path.dirname(targetDir)
  const folderName = path.basename(targetDir)

  const spinner = silent
    ? null
    : createTechSpinner(`添加: ${folderName}`, 'matrix')
  if (spinner) spinner.start()

  const addArgs = ['add', '--force', folderName]
  const succeed = message => {
    if (spinner) spinner.succeed(message)
  }

  try {
    await executeSvnArgs(addArgs, parentDir, 'SVN 添加失败')
    succeed('添加完成')
    return true
  } catch (error) {
    if (!isWorkQueueLockError(error)) {
      if (spinner) spinner.fail(`添加失败: ${error.message}`)
      throw error
    }

    // 遇到锁定问题，先清理再重试
    if (spinner) spinner.text = '清理中...'
    await forceCleanupSvn(parentDir)

    try {
      await executeSvnArgs(addArgs, parentDir, 'SVN 添加失败')
      succeed('添加完成')
      return true
    } catch (retryError) {
      if (spinner) spinner.fail(`添加失败: ${retryError.message}`)
      throw retryError
    }
  }
}

/**
 * 检测 svn status 输出中是否包含冲突（文本 / 属性 / 树冲突）
 * 只检查状态列（前 7 列），避免未版本化文件名中的 "C " 造成误报
 * @param {string} statusOutput - svn status 输出
 * @returns {boolean}
 */
function hasSvnConflict (statusOutput) {
  if (!statusOutput) return false
  return statusOutput.split(/\r?\n/).some(line => {
    if (!line || line.startsWith('?')) return false
    return line.slice(0, 7).includes('C')
  })
}

/**
 * SVN提交，支持自动重试和科技感进度显示
 * @param {string} targetDir - 目标目录
 * @param {string} parentDir - 父目录（用于提交）
 * @param {string} commitMessage - 提交信息
 * @param {boolean} showDetailedProgress - 是否显示详细进度条
 * @returns {Promise<boolean>} 提交结果
 */
async function commitToSvnWithRetry (
  targetDir,
  parentDir,
  commitMessage = '更新构建文件',
  showDetailedProgress = true
) {
  const folderName = path.basename(targetDir)

  return await retryOperation(
    async () => {
      let techProgress = null

      try {
        if (showDetailedProgress) {
          const stages = [
            { name: '状态检查', type: 'scanning', showProgress: true },
            { name: '添加文件', type: 'building', showProgress: true },
            { name: '提交传输', type: 'uploading', showProgress: true },
            { name: '校验结果', type: 'checking', showProgress: true }
          ]

          techProgress = createTechMultiStageProgress(stages, {
            operation: 'SVN 提交',
            theme: 'cyber'
          })

          techProgress.start()
          techProgress.updateStage(30, '检查工作副本')
        } else {
          console.log('📤 提交到 SVN...')
        }

        // 阶段1: 状态检查（始终执行，避免提交冲突）
        let statusOutput = ''
        try {
          statusOutput = runSvn(['status', folderName], parentDir, {
            encoding: 'utf8'
          })
        } catch (error) {
          throw new Error(`SVN 状态检查失败: ${error.message}`)
        }
        if (hasSvnConflict(statusOutput)) {
          throw new Error('检测到冲突，需人工处理')
        }
        if (techProgress) techProgress.nextStage()

        // 阶段2: 添加新增/未版本化文件（静默，避免与进度条抢占输出）
        if (techProgress) techProgress.updateStage(40, '登记新增文件')
        await executeSvnAdd(targetDir, { silent: Boolean(techProgress) })
        if (techProgress) techProgress.nextStage()

        // 阶段3: 提交传输
        const sanitizedMessage = sanitizeCommitMessage(commitMessage)
        if (sanitizedMessage !== commitMessage && process.env.DEBUG === 'true') {
          console.log('📝 提交信息已清理')
        }
        if (techProgress) techProgress.updateStage(15, '连接服务器')
        const commitOutput = await executeTechSvnCommit(
          sanitizedMessage,
          parentDir,
          folderName,
          techProgress
        )
        if (techProgress) techProgress.nextStage()

        // 阶段4: 校验结果（使用提交命令返回的修订号，避免读取 HEAD 时受并发提交影响）
        if (techProgress) techProgress.updateStage(40, '读取修订号')
        const revision = parseCommittedRevision(commitOutput)
        const doneMessage = revision ? `提交成功 r${revision}` : '提交成功'
        if (techProgress) {
          techProgress.updateStage(100, revision ? `r${revision}` : '完成')
          techProgress.nextStage(doneMessage)
        } else {
          console.log(`✓ ${doneMessage}`)
        }

        return true
      } catch (error) {
        if (techProgress) {
          techProgress.error(error.message)
        } else {
          showTechError(`SVN 提交失败: ${error.message}`)
        }
        throw error
      }
    },
    RETRY_CONFIG.maxRetries,
    RETRY_CONFIG.retryDelay,
    'SVN 提交'
  )
}

/**
 * 解析 svn commit 输出中的提交修订号
 * 支持英文与常见中文输出的 "Committed revision N" / "修订版 N"
 * @param {string} output - svn commit 的标准输出/错误输出
 * @returns {string|null} 修订号字符串，无法解析时返回 null
 */
function parseCommittedRevision (output) {
  if (!output) return null
  const text = String(output)
  const patterns = [
    /Committed revision\s+(\d+)/i,
    /提交(?:了)?修订版\s*(\d+)/,
    /修订版\s*(\d+)/
  ]
  for (const pattern of patterns) {
    const match = text.match(pattern)
    if (match) return match[1]
  }
  return null
}

/**
 * 科技感 SVN提交执行引擎
 * Windows 使用 -F + --encoding utf-8 传递中文，避免 -m 命令行编码乱码
 *
 * @author qingyuai
 * @param {string} commitMessage - 清理后的提交信息
 * @param {string} cwd - 执行目录
 * @param {string} targetPath - 仅提交的目标路径（相对 cwd），为空时提交整个工作副本
 * @param {Object} techProgress - 科技感进度条对象
 * @returns {Promise<string>} svn commit 输出（用于解析提交修订号）
 */
async function executeTechSvnCommit (commitMessage, cwd, targetPath = null, techProgress = null) {
  return new Promise((resolve, reject) => {
    const { spawn } = require('child_process')
    let msgFile = null

    if (techProgress) {
      techProgress.updateStage(15, '提交中...')
    }

    try {
      // 作者: qingyuai — 中文必须走文件 + --encoding，禁止 -m
      msgFile = writeCommitMessageFile(commitMessage)
    } catch (writeError) {
      reject(new Error(`写入 SVN 提交信息文件失败: ${writeError.message}`))
      return
    }

    const args = ['commit', '-F', msgFile, '--encoding', 'utf-8']
    if (targetPath) {
      args.push(targetPath)
    }

    if (process.env.DEBUG === 'true') {
      console.log(`📝 执行命令: svn commit${targetPath ? ` ${targetPath}` : ''} -F <tmp> --encoding utf-8`)
    }

    const svnProcess = spawn('svn', args, {
      cwd: cwd,
      stdio: ['pipe', 'pipe', 'pipe']
    })

    let output = ''
    let errorOutput = ''
    let progressStep = 15
    let dataTransferred = 0

    // 平滑进度效果：小步推进 + 文案轮播（避免跳变叠行）
    const progressMessages = ['连接服务器...', '传输数据...', '上传变更...', '等待确认...']
    let messageIndex = 0
    const progressInterval = setInterval(() => {
      if (progressStep < 88) {
        progressStep = Math.min(88, progressStep + 2)
        if (progressStep % 16 === 0 && messageIndex < progressMessages.length - 1) {
          messageIndex++
        }
        if (techProgress) {
          techProgress.updateStage(progressStep, progressMessages[messageIndex])
        }
      }
    }, 280)

    svnProcess.stdout.on('data', data => {
      output += data.toString()
      dataTransferred += data.length

      if (techProgress && progressStep < 90 && dataTransferred > 0) {
        progressStep = Math.min(90, progressStep + 1)
        techProgress.updateStage(progressStep, '传输中...')
      }
    })

    svnProcess.stderr.on('data', data => {
      errorOutput += data.toString()
      if (process.env.DEBUG === 'true') {
        const line = data.toString().trim()
        if (line.length > 0) {
          console.log(`  ${line}`)
        }
      }
    })

    svnProcess.on('close', code => {
      clearInterval(progressInterval)
      cleanupCommitMessageFile(msgFile)

      if (code === 0) {
        if (techProgress) {
          techProgress.updateStage(100, '传输完成')
        }
        resolve(errorOutput ? `${output}\n${errorOutput}` : output)
      } else {
        reject(new Error(errorOutput || 'SVN 提交失败'))
      }
    })

    svnProcess.on('error', error => {
      clearInterval(progressInterval)
      cleanupCommitMessageFile(msgFile)
      reject(new Error(`SVN 启动失败: ${error.message}`))
    })
  })
}

/**
 * 检查SVN状态
 * @param {string} cwd - 执行目录
 * @returns {Promise<string>} SVN状态信息
 */
async function getSvnStatus (cwd) {
  try {
    const result = runSvn(['status'], cwd, { encoding: 'utf8' })
    return result.toString()
  } catch (error) {
    console.error(`❌ 获取SVN状态失败: ${error.message}`)
    throw error
  }
}

/**
 * 检查是否为SVN工作目录
 * @param {string} cwd - 执行目录
 * @returns {Promise<boolean>} 是否为SVN目录
 */
async function isSvnWorkingDirectory (cwd) {
  try {
    runSvn(['info'], cwd)
    return true
  } catch (error) {
    return false
  }
}

/**
 * 检查目录中是否存在 .svn 元数据（不依赖 svn 命令）
 * 用于在 svn 命令不可用时识别工作副本，避免误当作普通目录整目录删除
 * @param {string} dir - 目录
 * @returns {boolean}
 */
function hasSvnMetadata (dir) {
  try {
    return fs.existsSync(path.join(dir, '.svn'))
  } catch (error) {
    return false
  }
}

module.exports = {
  executeSvn,
  executeSvnUpdate,
  executeSvnDelete,
  executeSvnAdd,
  removeStaleSvnEntries,
  commitToSvnWithRetry,
  getSvnStatus,
  isSvnWorkingDirectory,
  hasSvnMetadata,
  hasSvnConflict,
  sanitizeCommitMessage,
  writeCommitMessageFile,
  cleanupCommitMessageFile,
  forceCleanupSvn,
  handleSvnWorkQueue,
  attemptFileUnlock
}
