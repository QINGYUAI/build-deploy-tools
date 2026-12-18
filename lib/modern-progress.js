/**
 * 现代化进度条模块 - MultiBar 双轨进度效果
 * 总进度 + 当前阶段两条轨原地刷新，避免叠行残留
 * 非交互终端（CI / 管道）自动降级为逐行输出，不产生光标控制码与刷屏
 *
 * @author qingyuai
 * @description 方案 B：cli-progress MultiBar + 脉冲动效
 */

const cliProgress = require('cli-progress')
const ora = require('ora')
const chalk = require('chalk')
const gradient = require('gradient-string')

//#region 主题与图标

/**
 * 科技感渐变色配置
 */
const TECH_GRADIENTS = {
  cyber: gradient(['#00f5ff', '#00a8ff', '#0066cc']),
  matrix: gradient(['#00ff88', '#00cc55', '#009933']),
  neon: gradient(['#ff1493', '#ff69b4', '#ff85c1']),
  plasma: gradient(['#9d4edd', '#5a189a', '#3c096c']),
  fire: gradient(['#ff6b35', '#f7931e', '#ffc857']),
  ice: gradient(['#48cae4', '#90e0ef', '#caf0f8'])
}

/**
 * 科技感图标配置
 */
const TECH_ICONS = {
  scanning: '🔍',
  processing: '⚡',
  uploading: '📤',
  downloading: '📥',
  syncing: '🔄',
  building: '🔧',
  deploying: '🚀',
  checking: '✨',
  success: '✓',
  error: '✗',
  warning: '⚠',
  info: 'ℹ'
}

const SPIN_FRAMES = ['⠋', '⠙', '⠹', '⠸', '⠼', '⠴', '⠦', '⠧', '⠇', '⠏']

/**
 * 是否为可交互终端（支持原地刷新的进度条）
 * @returns {boolean}
 */
function isInteractive () {
  return Boolean(process.stdout.isTTY && process.stderr.isTTY)
}

/**
 * 按主题取进度条填充色
 * @param {string} theme
 * @returns {{ complete: string, incomplete: string }}
 */
function getBarChars (theme) {
  const map = {
    cyber: { complete: chalk.cyan('█'), incomplete: chalk.gray('░') },
    matrix: { complete: chalk.green('█'), incomplete: chalk.gray('░') },
    neon: { complete: chalk.magenta('█'), incomplete: chalk.gray('░') },
    plasma: { complete: chalk.magentaBright('█'), incomplete: chalk.gray('░') },
    fire: { complete: chalk.yellow('█'), incomplete: chalk.gray('░') },
    ice: { complete: chalk.blueBright('█'), incomplete: chalk.gray('░') }
  }
  return map[theme] || map.cyber
}

/**
 * 构建 MultiBar / SingleBar 共用 format
 * 布局：动画 + 进度条 + 百分比 + 标题 [+ ETA]，去掉冗余的 value/total
 * @param {boolean} showETA
 * @returns {string}
 */
function buildBarFormat (showETA = true) {
  const parts = [
    chalk.cyan('{spin}'),
    '{bar}',
    chalk.yellowBright('{percentage}%'),
    chalk.dim('│'),
    chalk.white('{title}')
  ]
  if (showETA) {
    parts.push(chalk.dim('│'), chalk.magenta('ETA {eta}s'))
  }
  return parts.join(' ')
}

/**
 * 输出完成行
 * @param {string} message
 */
function printDone (message) {
  console.log(chalk.green(`  ✓ ${message}`))
}

//#endregion

//#region 单条进度条

/**
 * 创建现代化单一进度条（单轨）
 * @param {Object} options - 配置选项
 * @returns {Object} 进度条控制对象
 */
function createModernProgressBar (options = {}) {
  const {
    title = '处理中',
    total = 100,
    theme = 'cyber',
    showETA = true,
    width = 36
  } = options

  const gradient_func = TECH_GRADIENTS[theme] || TECH_GRADIENTS.cyber
  const chars = getBarChars(theme)
  const interactive = isInteractive()
  let spinIndex = 0
  let pulseTimer = null
  let isStarted = false
  let startedTotal = total
  let currentValue = 0
  let lastPayload = { title, spin: SPIN_FRAMES[0] }

  const bar = interactive
    ? new cliProgress.SingleBar(
      {
        format: buildBarFormat(showETA),
        barCompleteChar: chars.complete,
        barIncompleteChar: chars.incomplete,
        hideCursor: true,
        barsize: width,
        stopOnComplete: false,
        clearOnComplete: true,
        etaBuffer: 8,
        fps: 12
      },
      cliProgress.Presets.shades_classic
    )
    : null

  function startPulse () {
    if (!interactive) return
    stopPulse()
    pulseTimer = setInterval(() => {
      if (!isStarted) return
      spinIndex = (spinIndex + 1) % SPIN_FRAMES.length
      bar.update(currentValue, {
        ...lastPayload,
        spin: SPIN_FRAMES[spinIndex]
      })
    }, 80)
  }

  function stopPulse () {
    if (pulseTimer) {
      clearInterval(pulseTimer)
      pulseTimer = null
    }
  }

  return {
    start: (totalValue = total, startValue = 0, payload = {}) => {
      if (isStarted) return
      console.log(gradient_func(`  ▶ ${title}`))
      startedTotal = totalValue
      currentValue = startValue
      lastPayload = { title, spin: SPIN_FRAMES[0], ...payload }
      isStarted = true
      if (!interactive) return
      bar.start(totalValue, startValue, lastPayload)
      startPulse()
    },

    update: (value, payload = {}) => {
      if (!isStarted) return
      lastPayload = {
        ...lastPayload,
        ...payload,
        spin: SPIN_FRAMES[spinIndex]
      }
      if (typeof value === 'number') {
        currentValue = value
      }
      if (interactive) bar.update(currentValue, lastPayload)
    },

    increment: (increment = 1, payload = {}) => {
      if (!isStarted) return
      currentValue += increment
      lastPayload = {
        ...lastPayload,
        ...payload,
        spin: SPIN_FRAMES[spinIndex]
      }
      if (interactive) bar.increment(increment, lastPayload)
    },

    stop: (message = '完成') => {
      if (!isStarted) return
      stopPulse()
      if (interactive) bar.stop()
      isStarted = false
      printDone(message)
      console.log()
    },

    getProgress: () => {
      if (interactive) return bar.getProgress()
      return startedTotal > 0 ? currentValue / startedTotal : 0
    }
  }
}

//#endregion

//#region MultiBar 双轨多阶段

/**
 * 创建多阶段科技感进度条（总进度 + 当前阶段，原地刷新）
 * @param {Array} stages - 阶段配置数组
 * @param {Object} options - 配置选项
 * @returns {Object} 多阶段进度条控制对象
 */
function createTechMultiStageProgress (stages, options = {}) {
  const {
    operation = '操作',
    theme = 'cyber',
    showStageDetails = true,
    animationSpeed = 80
  } = options

  const interactive = isInteractive()
  const gradient_func = TECH_GRADIENTS[theme] || TECH_GRADIENTS.cyber
  const totalStages = Math.max(stages.length, 1)
  const chars = getBarChars(theme)

  let currentStageIndex = 0
  let currentStageProgress = 0
  let isCompleted = false
  let spinIndex = 0
  let pulseTimer = null
  let multibar = null
  let overallBar = null
  let stageBar = null

  /**
   * 当前阶段展示标题
   * @returns {string}
   */
  function stageTitle (message = null) {
    if (currentStageIndex >= totalStages) return operation
    const stage = stages[currentStageIndex]
    const icon = TECH_ICONS[stage.type] || TECH_ICONS.processing
    const base = `${icon} ${stage.name}`
    return message ? `${base} · ${message}` : base
  }

  /**
   * 总进度百分比（按阶段加权）
   * @returns {number}
   */
  function overallPercent () {
    const idx = Math.min(currentStageIndex, totalStages)
    const stagePart = idx >= totalStages ? 0 : currentStageProgress / 100
    return Math.min(
      100,
      Math.round(((idx + stagePart) / totalStages) * 100)
    )
  }

  // 仅交互终端创建 MultiBar，非交互终端走逐行日志降级
  if (interactive) {
    multibar = new cliProgress.MultiBar(
      {
        format: buildBarFormat(false),
        barCompleteChar: chars.complete,
        barIncompleteChar: chars.incomplete,
        hideCursor: true,
        clearOnComplete: false,
        stopOnComplete: false,
        barsize: 28,
        etaBuffer: 8,
        fps: 16
      },
      cliProgress.Presets.shades_classic
    )

    /**
     * 创建进度轨；兼容非 TTY 下 create 未 start 导致 total 仍为 100 的问题
     * @author qingyuai
     */
    const createTrack = (total, payload) => {
      const bar = multibar.create(total, 0, payload)
      if (bar.total !== total) {
        bar.start(total, 0, payload)
      }
      return bar
    }

    // 双轨均使用 0-100，总进度按阶段加权换算
    overallBar = createTrack(100, {
      title: `${operation} · 1/${totalStages}`,
      spin: SPIN_FRAMES[0]
    })

    if (showStageDetails) {
      stageBar = createTrack(100, {
        title: stageTitle(),
        spin: SPIN_FRAMES[0]
      })
    }
  }

  /**
   * 刷新双轨显示（仅交互终端）
   */
  function render (message = null) {
    if (isCompleted || !interactive) return
    const spin = SPIN_FRAMES[spinIndex]
    const stageNo = Math.min(currentStageIndex + 1, totalStages)
    overallBar.update(overallPercent(), {
      title: `${operation} · ${stageNo}/${totalStages}`,
      spin
    })
    if (stageBar) {
      stageBar.update(currentStageProgress, {
        title: stageTitle(message),
        spin
      })
    }
  }

  function startPulse () {
    if (!interactive) return
    stopPulse()
    pulseTimer = setInterval(() => {
      if (isCompleted) return
      spinIndex = (spinIndex + 1) % SPIN_FRAMES.length
      render()
    }, animationSpeed)
  }

  function stopPulse () {
    if (pulseTimer) {
      clearInterval(pulseTimer)
      pulseTimer = null
    }
  }

  /**
   * 切换到指定阶段（重置阶段轨，不新建行）
   */
  function bindStage (message = null) {
    currentStageProgress = 0
    if (!interactive) return
    if (stageBar) {
      stageBar.update(0, {
        title: stageTitle(message),
        spin: SPIN_FRAMES[spinIndex]
      })
    }
    render(message)
  }

  console.log(gradient_func(`  ▶ ${operation}`))

  const progressController = {
    start: () => {
      if (stages.length > 0) {
        bindStage()
        startPulse()
      }
    },

    /**
     * @param {number} progress - 0-100
     * @param {string|null} message
     */
    updateStage: (progress, message = null) => {
      if (isCompleted) return
      currentStageProgress = Math.min(100, Math.max(0, progress))
      render(message)
    },

    /**
     * @param {string|null} completionMessage
     */
    nextStage: (completionMessage = null) => {
      if (isCompleted) return

      if (interactive) {
        currentStageProgress = 100
        render(completionMessage || '完成')
      } else {
        const finishedStage = stages[currentStageIndex]
        if (finishedStage) {
          console.log(chalk.gray(`  ✓ ${finishedStage.name}`))
        }
      }

      currentStageIndex++
      currentStageProgress = 0

      if (currentStageIndex < totalStages) {
        if (interactive) bindStage()
      } else {
        progressController.complete(
          completionMessage || `${operation}完成`
        )
      }
    },

    complete: (message = null) => {
      if (isCompleted) return
      isCompleted = true
      stopPulse()

      if (interactive) {
        currentStageIndex = totalStages
        currentStageProgress = 100
        overallBar.update(100, {
          title: `${operation} · 完成`,
          spin: '✓'
        })
        if (stageBar) {
          stageBar.update(100, {
            title: message || '全部完成',
            spin: '✓'
          })
        }
        multibar.stop()
      }

      printDone(message || `${operation} 完成`)
      console.log()
    },

    error: error => {
      if (isCompleted) return
      isCompleted = true
      stopPulse()
      if (multibar) multibar.stop()
      console.log(chalk.red(`  ✗ ${operation} 失败: ${error}`))
      console.log()
    },

    getStatus: () => ({
      currentStage: Math.min(currentStageIndex, totalStages - 1),
      totalStages,
      stageProgress: currentStageProgress,
      overallProgress: isCompleted ? 100 : overallPercent(),
      isCompleted
    })
  }

  return progressController
}

//#endregion

//#region Spinner / 消息

/**
 * 创建简单的科技感 spinner
 * @param {string} text
 * @param {string} theme
 * @returns {Object}
 */
function createTechSpinner (text = '处理中...', theme = 'cyber') {
  const gradient_func = TECH_GRADIENTS[theme] || TECH_GRADIENTS.cyber

  return ora({
    text: gradient_func(text),
    spinner: {
      interval: 80,
      frames: SPIN_FRAMES
    }
  })
}

/**
 * 显示科技感成功消息
 * @param {string} message
 * @param {string} theme
 */
function showTechSuccess (message, theme = 'cyber') {
  const gradient_func = TECH_GRADIENTS[theme] || TECH_GRADIENTS.cyber
  console.log(gradient_func(`  ✓ ${message}`))
}

/**
 * 显示科技感错误消息
 * @param {string} message
 */
function showTechError (message) {
  console.log(chalk.red(`  ✗ ${message}`))
}

//#endregion

module.exports = {
  createModernProgressBar,
  createTechMultiStageProgress,
  createTechSpinner,
  showTechSuccess,
  showTechError,
  TECH_GRADIENTS,
  TECH_ICONS
}
