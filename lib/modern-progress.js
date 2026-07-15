/**
 * 现代化进度条模块 - MultiBar 双轨进度效果
 * 总进度 + 当前阶段两条轨原地刷新，避免叠行残留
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
  success: '🎉',
  error: '💥',
  warning: '⚠️',
  info: 'ℹ️'
}

const SPIN_FRAMES = ['⠋', '⠙', '⠹', '⠸', '⠼', '⠴', '⠦', '⠧', '⠇', '⠏']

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
 * @param {boolean} showETA
 * @returns {string}
 */
function buildBarFormat (showETA = true) {
  const parts = [
    chalk.cyan('{spin}'),
    '{bar}',
    chalk.dim('│'),
    chalk.yellowBright('{percentage}%'),
    chalk.dim('│'),
    chalk.cyan('{value}/{total}')
  ]
  if (showETA) {
    parts.push(chalk.dim('│'), chalk.magenta('ETA {eta}s'))
  }
  parts.push(chalk.dim('│'), chalk.white('{title}'))
  return parts.join(' ')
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
  let spinIndex = 0
  let pulseTimer = null

  const bar = new cliProgress.SingleBar(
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

  let isStarted = false
  let currentValue = 0
  let lastPayload = { title, spin: SPIN_FRAMES[0] }

  function startPulse () {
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
      console.log(gradient_func(`\n  ▶ ${title}`))
      currentValue = startValue
      lastPayload = { title, spin: SPIN_FRAMES[0], ...payload }
      bar.start(totalValue, startValue, lastPayload)
      isStarted = true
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
      bar.update(currentValue, lastPayload)
    },

    increment: (increment = 1, payload = {}) => {
      if (!isStarted) return
      currentValue += increment
      lastPayload = {
        ...lastPayload,
        ...payload,
        spin: SPIN_FRAMES[spinIndex]
      }
      bar.increment(increment, lastPayload)
    },

    stop: (message = '完成') => {
      if (!isStarted) return
      stopPulse()
      bar.stop()
      isStarted = false
      console.log(gradient_func(`  ✓ ${message}\n`))
    },

    getProgress: () => bar.getProgress()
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

  let currentStageIndex = 0
  let currentStageProgress = 0
  let isCompleted = false
  let spinIndex = 0
  let pulseTimer = null

  const gradient_func = TECH_GRADIENTS[theme] || TECH_GRADIENTS.cyber
  const totalStages = Math.max(stages.length, 1)
  const chars = getBarChars(theme)

  const multibar = new cliProgress.MultiBar(
    {
      format: buildBarFormat(true),
      barCompleteChar: chars.complete,
      barIncompleteChar: chars.incomplete,
      hideCursor: true,
      clearOnComplete: false,
      stopOnComplete: false,
      noTTYOutput: true,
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
  function createTrack (total, payload) {
    const bar = multibar.create(total, 0, payload)
    if (bar.total !== total) {
      bar.start(total, 0, payload)
    }
    return bar
  }

  // 双轨均使用 0-100，总进度按阶段加权换算
  const overallBar = createTrack(100, {
    title: `${operation} · 总进度`,
    spin: SPIN_FRAMES[0]
  })

  let stageBar = null
  if (showStageDetails) {
    stageBar = createTrack(100, {
      title: '等待开始',
      spin: SPIN_FRAMES[0]
    })
  }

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

  /**
   * 刷新双轨显示
   */
  function render (message = null) {
    if (isCompleted) return
    const spin = SPIN_FRAMES[spinIndex]
    const stageNo = Math.min(currentStageIndex + 1, totalStages)
    overallBar.update(overallPercent(), {
      title: `${operation} (${stageNo}/${totalStages})`,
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
    if (stageBar) {
      stageBar.update(0, {
        title: stageTitle(message),
        spin: SPIN_FRAMES[spinIndex]
      })
    }
    render(message)
  }

  console.log(gradient_func(`\n  ▶ ${operation}`))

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

      currentStageProgress = 100
      render(completionMessage || '完成')

      currentStageIndex++
      currentStageProgress = 0

      if (currentStageIndex < totalStages) {
        bindStage()
      } else {
        progressController.complete(
          completionMessage || `${operation}全部完成`
        )
      }
    },

    complete: (message = null) => {
      if (isCompleted) return
      isCompleted = true
      stopPulse()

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
      console.log(
        gradient_func(`\n  ✓ ${message || `${operation} 完成`}\n`)
      )
    },

    error: error => {
      isCompleted = true
      stopPulse()
      multibar.stop()
      console.log(chalk.red(`\n  ✗ ${operation} 失败: ${error}\n`))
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
  console.log(gradient_func(`\n  ✓ ${message}\n`))
}

/**
 * 显示科技感错误消息
 * @param {string} message
 */
function showTechError (message) {
  console.log(chalk.red(`\n  ✗ ${message}\n`))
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
