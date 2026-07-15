/**
 * 系统通知模块
 * 提供系统通知和交互式确认功能
 *
 * @author qingyuai
 * @note 使用 toasted-notifier 替代已弃维的 node-notifier，消除 uuid 安全告警
 */

const notifier = require('toasted-notifier')
const readline = require('readline')
const { getAutoConfig } = require('./utils')

/**
 * 使用系统通知进行确认对话框（支持自动模式）
 * @param {string} message - 提示消息
 * @param {boolean} defaultValue - 自动模式下的默认值
 * @returns {Promise<boolean>} 用户确认结果
 */
async function confirmAction (message, defaultValue = false) {
  const AUTO_CONFIG = getAutoConfig()

  // 自动模式下直接返回默认值
  if (AUTO_CONFIG.isAutoMode) {
    console.log(`🤖 自动模式: ${defaultValue ? '✅ 确认' : '❌ 取消'}`)
    return defaultValue
  }

  // 不使用通知时，直接使用命令行确认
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

    // 监听点击事件（一次性，避免泄漏）
    notifier.once('click', onClick)

    // 在支持的平台上使用交互式通知（无超时限制，等待用户操作）
    notifier.notify(
      {
        title: '确认操作',
        message: message,
        sound: true,
        wait: true,
        actions: ['确认', '取消'],
        closeLabel: '取消',
        reply: false
      },
      (err, response) => {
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
      }
    )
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
 * @param {Object} options - 额外选项
 * @returns {Promise} 通知发送结果
 */
function notify (title, message, options = {}) {
  const { timeout, silent, ...restOptions } = options
  // silent: true 时仅弹窗，不输出到控制台（用于成功提示）
  if (!silent) {
    console.log(`${title}: ${message}`)
  }
  const notifyOptions = {
    title,
    message,
    sound: options.sound || false,
    wait: options.wait || false,
    icon: options.icon,
    ...restOptions
  }

  return new Promise((resolve, reject) => {
    notifier.notify(notifyOptions, (err, response, metadata) => {
      if (err) {
        console.error('通知发送失败:', err.message)
        reject(err)
      } else {
        if (response && !silent) {
          console.log(`通知响应: ${response}`)
        }
        resolve({ response, metadata })
      }
    })
  })
}

module.exports = {
  confirmAction,
  fallbackConfirmAction,
  notify
}
