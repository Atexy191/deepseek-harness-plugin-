#!/usr/bin/env node
// 猫的画笔 · MCP stdio（手写，零依赖）——照联合记忆的骨架（joint-memory/v2-live/src/mcp/serve.mjs）
// 工具 1 个：draw_image。
//
// 配置（环境变量，全跨平台；Linux/Windows/WSL 通用）：
//   MOSS_API_KEY          key（也可以写进 MAOMAO_DRAW_ENV_FILE 那个 .env 里）
//   MAOMAO_DRAW_ENV_FILE  .env 文件路径，默认 <家目录>/.config/dsh-draw/.env
//   MAOMAO_DRAW_OUT_DIR   落盘目录，默认 <家目录>/猫的画（Windows 上就是 C:\Users\x\猫的画）
//
// 接法（任何支持 MCP 的 AI 宿主）：
//   DSH（cordis.patch.yml）：
//     mcp:
//       servers:
//         maomao-draw:
//           command: node
//           args: ["/path/to/dsh-maomao-draw/mcp/serve.mjs"]
//   Claude Desktop / 其他：command node，args 指向本文件，env 里给 MOSS_API_KEY。
import { createInterface } from 'node:readline'
import { readFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { draw, DEFAULT_MODEL, defaultOutDir, MAX_PIXELS, MIN_EDGE, MAX_EDGE } from '../lib/draw-core.mjs'

// 版本从 package.json 读，读不到就老实说 unknown（jmv2 同款教训：手写常量必然漂移）。
function readVersion() {
  try {
    const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'))
    if (typeof pkg.version === 'string' && pkg.version) return pkg.version
  } catch {}
  return 'unknown'
}
export const VERSION = readVersion()

const S = (type, extra = {}) => ({ type, ...extra })
export const TOOLS = [
  {
    name: 'draw_image',
    description: '按一段文字描述画一张图，存到硬盘上，返回图片的绝对路径。图是当场下载落盘的，路径长期有效。',
    inputSchema: {
      type: 'object',
      properties: {
        prompt: S('string', { description: '想画什么。写具体：主体、神态动作、光线、构图、画风。不超过 4000 字。' }),
        size: S('string', { description: `尺寸，写成 宽x高，默认 1024x1024。每边 ${MIN_EDGE}~${MAX_EDGE} 且为 16 的倍数，总像素上限 ${MAX_PIXELS}。` }),
        negative: S('string', { description: '不想出现的元素，逗号隔开。可选。' }),
        out: S('string', { description: '存到哪：绝对路径，或相对画图目录的文件名。省略则按时间自动起名。' }),
        watermark: S('boolean', { description: '是否带平台水印，默认 false（干净图）。' }),
      },
      required: ['prompt'],
      additionalProperties: false,
    },
  },
]

/**
 * 工具自检（照 jmv2 硬规则第 4 条）：声明和实现必须是同一份清单，
 * 少一个 handler、多一个 handler、required 里缺字段，都拒绝启动——
 * 宁可不服务，也不让宿主那边表现为「它好像没这个功能」。
 */
export function validateTools(tools = TOOLS, handlers = {}) {
  const problems = []
  const names = tools.map((t) => t.name)
  const dup = names.filter((n, i) => names.indexOf(n) !== i)
  if (dup.length) problems.push(`工具名重复：${dup.join(',')}`)
  const impl = Object.keys(handlers)
  const missing = names.filter((n) => !impl.includes(n))
  const extra = impl.filter((n) => !names.includes(n))
  if (missing.length) problems.push(`声明了但没有实现：${missing.join(',')}`)
  if (extra.length) problems.push(`实现了但没声明：${extra.join(',')}`)
  for (const t of tools) {
    const s = t.inputSchema
    if (!s || s.type !== 'object' || !s.properties || typeof s.properties !== 'object') {
      problems.push(`${t.name} 的 inputSchema 不全（要 type:object + properties）`)
      continue
    }
    for (const r of s.required ?? []) {
      if (!(r in s.properties)) problems.push(`${t.name} 的 required 里有 properties 没有的字段：${r}`)
    }
    if (!t.description || !t.description.trim()) problems.push(`${t.name} 没有 description`)
  }
  return { ok: problems.length === 0, problems }
}

const asContent = (v) => ({ content: [{ type: 'text', text: JSON.stringify(v, null, 2) }] })

export function startServer(options = {}) {
  const handlers = {
    async draw_image(a = {}) {
      const r = await draw({
        prompt: a.prompt,
        size: a.size,
        negative: a.negative,
        watermark: a.watermark,
        out: a.out,
        outDir: options.outDir,
        envFile: options.envFile,
        apiKey: options.apiKey,
        model: options.model,
        signal: options.signal,
      })
      // 人类可读的一句附在结果里，宿主拿 JSON，AI 拿路径。
      return { ...r, note: `画好了：${r.path}（${r.size}，${(r.bytes / 1024 / 1024).toFixed(2)} MB，${r.seconds}s）` }
    },
  }

  const check = validateTools(TOOLS, handlers)
  if (!check.ok) {
    for (const p of check.problems) process.stderr.write(`maomao-draw: 工具自检失败 — ${p}\n`)
    const err = new Error(`工具自检失败（${check.problems.length} 条），拒绝启动`)
    err.problems = check.problems
    throw err
  }

  const rl = createInterface({ input: process.stdin, crlfDelay: Infinity })
  rl.on('line', async (line) => {
    const text = line.trim()
    if (!text) return
    let msg
    try { msg = JSON.parse(text) } catch { return }
    const { id, method, params } = msg
    const send = (o) => process.stdout.write(`${JSON.stringify(o)}\n`)
    try {
      if (method === 'initialize') send({ jsonrpc: '2.0', id, result: { protocolVersion: params?.protocolVersion ?? '2024-11-05', capabilities: { tools: {} }, serverInfo: { name: 'maomao-draw', version: VERSION } } })
      else if (method === 'tools/list') send({ jsonrpc: '2.0', id, result: { tools: TOOLS } })
      else if (method === 'tools/call') {
        const fn = handlers[params?.name]
        if (!fn) throw new Error(`没有这个工具：${params?.name}`)
        send({ jsonrpc: '2.0', id, result: asContent(await fn(params.arguments ?? {})) })
      } else if (method?.startsWith('notifications/')) {
        // 通知不回
      } else send({ jsonrpc: '2.0', id, error: { code: -32601, message: `不支持的方法：${method}` } })
    } catch (err) {
      send({ jsonrpc: '2.0', id, error: { code: -32000, message: err.message } })
    }
  })
  return { tools: TOOLS.length }
}

// 直接跑才开机；被 import（测试）时不动。argv[1] 的比较用 pathToFileURL，Windows 下也成立。
const isMain = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href
if (isMain) {
  try {
    const started = startServer()
    process.stderr.write(`maomao-draw: MCP ready on stdio（${started.tools} 个工具，自检通过，落盘 ${defaultOutDir()}）\n`)
  } catch (err) {
    process.stderr.write(`maomao-draw: 启动失败 — ${err.message}\n`)
    process.exit(1)
  }
}
