#!/usr/bin/env node

/**
 * 验证非交互终端下多阶段进度条降级为逐行输出
 * 运行: node tests/test-progress-nontty.js
 */

const {
  createTechMultiStageProgress,
  createModernProgressBar
} = require('../lib/modern-progress')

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
  const chunks = []
  const originalLog = console.log
  const originalWrite = process.stdout.write.bind(process.stdout)

  console.log = (...args) => {
    chunks.push(args.join(' '))
  }
  process.stdout.write = (chunk, ...rest) => {
    chunks.push(String(chunk))
    if (typeof rest[rest.length - 1] === 'function') {
      rest[rest.length - 1]()
    }
    return true
  }

  try {
    const progress = createTechMultiStageProgress(
      [
        { name: '状态检查', type: 'scanning' },
        { name: '提交传输', type: 'uploading' }
      ],
      { operation: 'SVN 提交' }
    )
    progress.start()
    progress.updateStage(50, '处理中')
    progress.nextStage()
    progress.updateStage(100)
    progress.nextStage('提交成功 r123')

    const single = createModernProgressBar({ title: '单轨测试', total: 10 })
    single.start()
    single.update(5)
    single.stop('单轨完成')

    assert(progress.getStatus().isCompleted === true, '多阶段流程应标记为完成')
    const output = chunks.join('\n')
    assert(
      !output.includes('\x1b[1A') && !output.includes('\x1b[K'),
      '非交互终端不应输出光标控制码'
    )
    assert(output.includes('✓ 状态检查'), '应逐行输出阶段完成状态')
    assert(output.includes('✓ 提交成功 r123'), '应输出最终提交结果')
    assert(output.includes('✓ 单轨完成'), '单轨进度条应输出完成结果')
    assert(!output.includes('░') && !output.includes('█'), '非交互终端不应绘制进度条')
  } finally {
    console.log = originalLog
    process.stdout.write = originalWrite
  }

  console.log(`\n结果: ${passed} 通过, ${failed} 失败`)
  process.exit(failed > 0 ? 1 : 0)
}

main().catch(error => {
  console.error('❌ 测试执行失败:', error)
  process.exit(1)
})
