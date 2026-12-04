/**
 * SVN操作模块
 * 提供SVN更新、提交、删除等功能
 *
 * @author qingyuai
 */

const fs = require('fs')
const os = require('os')
const path = require('path')
const { execSync } = require('child_process')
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
  showTechSuccess,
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
    console.log(`  $ ${command}`)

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
 * 高级SVN工作目录清理（增强版）
 * 处理工作队列中断和文件占用问题
 * @param {string} cwd - 执行目录
 * @returns {Promise<boolean>} 清理结果
 */
async function forceCleanupSvn (cwd) {
  console.log('🧹 SVN 清理中...')
  
  try {
    await executeSvn('svn cleanup', cwd, 'SVN核心清理失败', false)
    console.log('✅ 清理完成')
    return true
  } catch (error) {
    console.log(`⚠️ 清理失败: ${error.message}`)
  }

  // 阶段2: 尝试带参数的清理
  const advancedCleanupCommands = [
    'svn cleanup --remove-unversioned',
    'svn cleanup --remove-ignored',
    'svn cleanup --include-externals'
  ]

  for (const command of advancedCleanupCommands) {
    try {
      await executeSvn(command, cwd, 'SVN 清理失败', false)
      console.log('✅ 清理完成')
      return true
    } catch (error) {
      console.log(`⚠️ ${command} 失败`)
    }
  }

  // 阶段3: 尝试手动解决工作队列问题
    try {
      await handleSvnWorkQueue(cwd)
      await executeSvn('svn cleanup', cwd, 'SVN 清理失败', false)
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
        const { execSync } = require('child_process')
        // 尝试修复数据库

        // 尝试使用SQLite命令修复
        execSync(`sqlite3 "${wcDbPath}" "PRAGMA integrity_check;"`, {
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
    const { execSync } = require('child_process')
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

        await executeSvn('svn update', cwd, '版本同步引擎失败', false)

        spinner.succeed('✅ SVN 更新完成')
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
          await executeSvn('svn update', cwd, '版本同步引擎失败', false)

          spinner.succeed('✅ SVN 更新完成')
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
    execSync(`svn info "${folderName}"`, {
      cwd: parentDir,
      stdio: 'pipe'
    })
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
        await executeSvn(`svn delete "${folderName}"`, parentDir, '文件清除协议失败')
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
            await executeSvn(`svn delete "${folderName}"`, parentDir, '修复后清除协议失败')
            console.log('✅ 删除完成')
            return true
          } catch (cleanupError) {
            console.log('🔄 修复后仍失败，启动强制清除模式...')
          }
        }

        try {
          // 如果失败，尝试使用--force参数
          await executeSvn(`svn delete --force "${folderName}"`, parentDir, '强制删除失败')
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
              await executeSvn(`svn delete --force "${folderName}"`, parentDir, 'SVN最终删除失败')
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
    execSync('svn info .', {
      cwd: targetDir,
      stdio: 'pipe'
    })
  } catch (infoError) {
    // 目标目录未纳入版本控制：所有内容按未版本化处理
    return versioned
  }

  const output = execSync('svn list -R .', {
    cwd: targetDir,
    encoding: 'utf8',
    stdio: 'pipe'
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
    const args = batch.map(item => `"${item}"`).join(' ')
    try {
      execSync(`svn rm --force ${args}`, {
        cwd: targetDir,
        stdio: 'pipe'
      })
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

  const staleDirs = new Set(
    [...target.dirs].filter(dir => !source.dirs.has(dir))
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
    if (versioned.has(dir)) {
      try {
        execSync(`svn rm --force "${dir}"`, {
          cwd: targetDir,
          stdio: 'pipe'
        })
      } catch (error) {
        throw new Error(`SVN 删除旧目录失败 (${dir}): ${error.message}`)
      }
    } else {
      removePathSync(absolutePath)
    }
    removedDirs++
    removedPrefixes.push(`${dir}/`)
  }

  const staleFiles = [...target.files].filter(file => !source.files.has(file))
  const versionedStaleFiles = []
  let removedFiles = 0

  for (const file of staleFiles) {
    if (removedPrefixes.some(prefix => file.startsWith(prefix))) {
      continue
    }
    if (versioned.has(file)) {
      versionedStaleFiles.push(file)
    } else {
      removePathSync(path.join(targetDir, file))
      removedFiles++
    }
  }

  removeVersionedPaths(targetDir, versionedStaleFiles)
  removedFiles += versionedStaleFiles.length

  console.log(`🧹 增量同步完成: 删除 ${removedFiles} 个旧文件、${removedDirs} 个旧目录`)
  return { removedFiles, removedDirs }
}

/**
 * SVN添加文件（无进程占用版）
 * 在父目录执行添加命令，避免进程占用问题
 * @param {string} targetDir - 目标目录的完整路径
 * @returns {Promise<boolean>} 添加结果
 */
async function executeSvnAdd (targetDir) {
  const path = require('path')
  const parentDir = path.dirname(targetDir)
  const folderName = path.basename(targetDir)

  const spinner = createTechSpinner(`添加: ${folderName}`, 'matrix')
  spinner.start()

  try {
    await executeSvn(`svn add --force "${folderName}"`, parentDir, 'SVN 添加失败')
    spinner.succeed('✅ 添加完成')
    return true
  } catch (error) {
    // 如果遇到锁定问题，先清理再重试
    if (error.message && (
      error.message.includes('Previous operation has not finished') ||
      error.message.includes('E155037') ||
      error.message.includes('locked') ||
      error.message.includes('work queue') ||
      error.message.includes('E155009')
    )) {
      spinner.text = '清理中...'
      await forceCleanupSvn(parentDir)

      try {
        await executeSvn(`svn add "${folderName}"`, parentDir, 'SVN 添加失败')
        spinner.succeed('✅ 添加完成')
        return true
      } catch (secondError) {
        // 如果还是失败，使用--force参数
        spinner.text = '强制添加...'
        await executeSvn(`svn add "${folderName}" --force`, parentDir, 'SVN 添加失败')
        spinner.succeed('✅ 添加完成')
        return true
      }
    } else {
      // 其他错误，尝试使用--force参数
      try {
        spinner.text = '强制添加...'
        await executeSvn(`svn add "${folderName}" --force`, parentDir, 'SVN 添加失败')
        spinner.succeed('✅ 添加完成')
        return true
      } catch (forceError) {
        spinner.fail(`❌ 添加失败: ${forceError.message}`)
        throw forceError
      }
    }
  }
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
            { name: '状态扫描', type: 'scanning', showProgress: true },
            { name: '文件索引', type: 'building', showProgress: true },
            { name: '数据准备', type: 'processing', showProgress: true },
            { name: '提交传输', type: 'uploading', showProgress: true },
            { name: '验证完成', type: 'checking', showProgress: true }
          ]

          techProgress = createTechMultiStageProgress(stages, {
            operation: 'SVN 提交',
            theme: 'cyber',
            showStageDetails: true,
            animationSpeed: 120
          })

          techProgress.start()
        } else {
          console.log('📤 提交到SVN...')
        }

        // 阶段1: 状态扫描
        if (techProgress) {
          techProgress.updateStage(50, '扫描工作区...')
          try {
            const statusOutput = execSync(`svn status "${folderName}"`, {
              cwd: parentDir,
              encoding: 'utf8',
              stdio: 'pipe'
            })
            if (statusOutput.includes('C ')) {
              throw new Error('检测到冲突，需人工处理')
            }
            techProgress.updateStage(100, '扫描完成')
          } catch (error) {
            if (techProgress) techProgress.error(error.message)
            throw error
          }
          techProgress.nextStage('✅ 状态扫描完成')
        }

        // 阶段2: 文件索引
        if (techProgress) techProgress.updateStage(40, '添加文件...')
        await executeSvnAdd(targetDir)
        if (techProgress) {
          techProgress.updateStage(100, '索引完成')
          techProgress.nextStage('✅ 文件索引完成')
        }

        // 阶段3: 数据准备
        if (techProgress) {
          techProgress.updateStage(70, `准备提交: ${commitMessage.substring(0, 30)}...`)
          techProgress.updateStage(100, '准备完成')
          techProgress.nextStage('✅ 数据准备完成')
        }

        // 阶段4: 提交传输
        if (techProgress) techProgress.updateStage(5, '连接服务器...')

        try {
          // 清理提交信息，防止SVN解析错误
          const sanitizedMessage = sanitizeCommitMessage(commitMessage)
          if (sanitizedMessage !== commitMessage && process.env.DEBUG === 'true') {
            console.log(`📝 提交信息已清理`)
          }

          // 使用增强的提交执行函数，直接传递清理后的信息
          await executeTechSvnCommit(
            sanitizedMessage,
            parentDir,
            folderName,
            techProgress
          )
        } catch (error) {
          if (techProgress) techProgress.error(error.message)
          throw error
        }

        if (techProgress) techProgress.nextStage('✅ 提交完成')

        // 阶段5: 验证
        if (techProgress) {
          techProgress.updateStage(60, '验证提交...')
          try {
            const logOutput = execSync('svn log -l 1', {
              cwd: parentDir,
              encoding: 'utf8',
              stdio: 'pipe'
            })
            techProgress.updateStage(100, '验证完成')
            const revisionMatch = logOutput.match(/r(\d+)/)
            if (revisionMatch) {
              techProgress.nextStage(`✅ 提交成功 r${revisionMatch[1]}`)
              showTechSuccess(`SVN 提交成功 r${revisionMatch[1]}`, 'cyber')
            } else {
              techProgress.nextStage('✅ 验证完成')
            }
          } catch (verifyError) {
            if (techProgress) techProgress.nextStage('✅ 提交完成')
          }
        }

        if (!showDetailedProgress) {
          console.log(formatSystemMessage('success', 'SVN 提交成功'))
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
 * 科技感 SVN提交执行引擎
 * Windows 使用 -F + --encoding utf-8 传递中文，避免 -m 命令行编码乱码
 *
 * @author qingyuai
 * @param {string} commitMessage - 清理后的提交信息
 * @param {string} cwd - 执行目录
 * @param {string} targetPath - 仅提交的目标路径（相对 cwd），为空时提交整个工作副本
 * @param {Object} techProgress - 科技感进度条对象
 * @returns {Promise<void>}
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
      const line = data.toString().trim()
      if (
        !line.includes('Transmitting file data') &&
        !line.includes('Committed revision') &&
        line.length > 0
      ) {
        if (line.includes('revision') || line.includes('Committed')) {
          console.log(`  ${line}`)
        }
      }
    })

    svnProcess.on('close', code => {
      clearInterval(progressInterval)
      cleanupCommitMessageFile(msgFile)

      if (code === 0) {
        if (techProgress) {
          techProgress.updateStage(100, '提交成功')
        }
        resolve()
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
    const result = execSync('svn status', {
      cwd,
      encoding: 'utf8'
    })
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
    execSync('svn info', {
      cwd,
      stdio: 'pipe'
    })
    return true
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
  sanitizeCommitMessage,
  writeCommitMessageFile,
  cleanupCommitMessageFile,
  forceCleanupSvn,
  handleSvnWorkQueue,
  attemptFileUnlock
}
