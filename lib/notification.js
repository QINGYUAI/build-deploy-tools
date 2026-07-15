/**
 * 系统通知模块
 * 提供系统通知和交互式确认功能
 *
 * @author qingyuai
 * @note 使用 toasted-notifier + 场景化本地图标，优化 Toast 样式与图片显示
 */

const path = require('path')
const fs = require('fs')
const notifier = require('toasted-notifier')
const readline = require('readline')
const { getAutoConfig } = require('./utils')

const APP_NAME = 'Build Deploy Tools'
const ICONS_DIR = path.join(__dirname, '..', 'assets', 'icons')

/**
 * 解析场景图标绝对路径（文件不存在时返回 undefined）
 * @author qingyuai
 * @param {'success'|'error'|'confirm'|'info'} kind
 * @returns {string|undefined}
 */
function resolveIconPath (kind) {
  const file = path.join(ICONS_DIR, `${kind}.png`)
  return fs.existsSync(file) ? file : undefined
}

/**
 * 根据标题/正文推断通知场景
 * @author qingyuai
 * @param {string} title
 * @param {string} message
 * @returns {'success'|'error'|'confirm'|'info'}
 */
function detectNotifyKind (title = '', message = '') {
  const text = `${title} ${message}`

  if (
    /错误|失败|异常|error|fail|exception/i.test(text) ||
    /❌|💥/.test(text)
  ) {
    return 'error'
  }

  if (
    /成功|完成|已复制|已提交|success|done|complete/i.test(text) ||
    /✅|🎉/.test(text)
  ) {
    return 'success'
  }

  if (/确认|是否|confirm|continue/i.test(text) || /❓|❔/.test(text)) {
    return 'confirm'
  }

  return 'info'
}

/**
 * 组装统一的 Toast 选项（应用名 + 场景图标）
 * @author qingyuai
 * @param {Object} options
 * @returns {Object}
 */
function buildNotifyOptions (options = {}) {
  const kind = options.kind || detectNotifyKind(options.title, options.message)
  const icon = options.icon || resolveIconPath(kind)

  return {
    appName: options.appName || APP_NAME,
    sound: options.sound || false,
    wait: options.wait || false,
    ...options,
    // icon 放后面，确保场景图标优先生效
    ...(icon ? { icon } : {})
  }
}

/**
 * 使用系统通知进行确认对话框（支持自动模式）
 * @param {string} message - 提示消息
 * @param {boolean} defaultValue - 自动模式下的默认值
 * @returns {Promise<boolean>} 用户确认结果
 */
async function confirmAction (message, defaultValue = false) {
  const AUTO_CONFIG = getAutoConfig()

  if (AUTO_CONFIG.isAutoMode) {
    console.log(`🤖 自动模式: ${defaultValue ? '✅ 确认' : '❌ 取消'}`)
    return defaultValue
  }

  if (!AUTO_CONFIG.useNotification) {
    console.log(`💬 命令行模式: ${message}`)
    return await fallbackConfirmAction(message)
  }

  return new Promise(resolve => {
    let settled = false
    const finish = value => {
      if (settled) return
      settled = true
      resolve(value)
    }

    console.log(`📢 ${message}`)

    const onClick = () => {
      console.log('✅ 用户点击确认')
      finish(true)
    }

    notifier.once('click', onClick)

    const notifyOptions = buildNotifyOptions({
      title: '确认操作',
      message,
      kind: 'confirm',
      sound: true,
      wait: true,
      actions: ['确认', '取消'],
      closeLabel: '取消',
      reply: false
    })

    notifier.notify(notifyOptions, (err, response) => {
      if (err) {
        console.error('通知错误:', err.message)
        notifier.removeListener('click', onClick)
        return fallbackConfirmAction(message).then(finish)
      }

      console.log(`用户响应: ${response}`)

      if (response === 'activate' || response === 'clicked') {
        finish(true)
      } else if (response === 'dismissed') {
        console.log('❌ 用户取消操作')
        finish(false)
      } else {
        finish(false)
      }
    })
  })
}

/**
 * 回退的命令行确认函数
 * @param {string} message - 提示消息
 * @returns {Promise<boolean>} 用户确认结果
 */
async function fallbackConfirmAction (message) {
  const rl = readline.createInterface({
    input: process.stdin,
    output: process.stdout
  })

  return new Promise(resolve => {
    rl.question(`${message} (y/N): `, answer => {
      rl.close()
      resolve(answer.toLowerCase() === 'y' || answer.toLowerCase() === 'yes')
    })
  })
}

/**
 * 显示系统通知（增强版）
 * @param {string} title - 通知标题
 * @param {string} message - 通知内容
 * @param {Object} options - 额外选项（可传 kind / icon / silent）
 * @returns {Promise} 通知发送结果
 */
function notify (title, message, options = {}) {
  const { timeout, silent, ...restOptions } = options
  if (!silent) {
    console.log(`${title}: ${message}`)
  }

  const notifyOptions = buildNotifyOptions({
    title,
    message,
    ...restOptions
  })

  return new Promise((resolve, reject) => {
    notifier.notify(notifyOptions, (err, response, metadata) => {
      if (err) {
        console.error('通知发送失败:', err.message)
        reject(err)
      } else {
        if (response && !silent) {
          console.log(`通知响应: ${response}`)
        }
        resolve({ response, metadata, kind: detectNotifyKind(title, message) })
      }
    })
  })
}

module.exports = {
  confirmAction,
  fallbackConfirmAction,
  notify,
  detectNotifyKind,
  resolveIconPath,
  APP_NAME
}
