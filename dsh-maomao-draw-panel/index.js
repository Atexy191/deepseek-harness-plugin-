/**
 * 猫的画笔（dsh-maomao-draw）· DSH 插件壳 + 面板后端
 *
 * 为什么要有它：猫能画图，但以前靠一个 python 脚本——脚本不在，画就成了
 * 一句空话。把这件事做成插件里的工具，画图就长在猫手边，不依赖外面的进程。
 *
 * 2026-12-06 起逻辑在 lib/draw-core.mjs（读 key、校验尺寸、调 MOSS、下载落盘、起名），
 * 本文件是三种壳的手：①往 ctx.tools 挂 draw_image（给 agent 用）；
 * ②往 ctx.webServer 挂 /maomao-draw/api/* 路由（给面板用）；
 * ③往 ctx.webServer 挂 /maomao-draw/panel.js + tapIndex 注入（面板的脸，
 *    和猫的时钟 / 内心同一个级别：原生 DOM、浮动猫爪、零构建链）。
 * 三只手调的是同一个 draw()，不养两份代码。MCP 转接层见 mcp/serve.mjs。
 *
 * 接口是 MOSS 开放平台的文生图：POST https://api.mosi.cn/v1/images/generations
 * 模型 moss-image-sft-1.0。返回的是临时链接（约 24 小时过期），所以拿到就存。
 *
 * 注意几个坑（踩过，都记在 draw-core 里）：
 *   - 域名是 api.mosi.cn，不是 moss.cn；
 *   - 关水印的字段是 output_watermark: { enabled: false }，顶层 watermark 一传就 400；
 *   - 一次只出一张，n 传了也是 1；
 *   - 尺寸每边 256~2048 且是 16 的倍数，总像素不超过 2097152。
 */
import { readdir, stat, readFile } from 'node:fs/promises'
import { readFileSync } from 'node:fs'
import { basename, extname, join } from 'node:path'
import { draw, readKey, DEFAULT_MODEL, defaultOutDir, defaultEnvFile } from './lib/draw-core.mjs'

export const name = 'dsh-maomao-draw'
export const inject = ['tools', 'webServer']

const IMG_TYPE = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp' }
const PANEL_PATH = new URL('./draw-panel.js', import.meta.url)
const PANEL_URL = '/maomao-draw/panel.js'

function json(res, code, obj) {
  const body = JSON.stringify(obj)
  res.writeHead(code, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' })
  res.end(body)
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = []
    let size = 0
    req.on('data', (c) => {
      size += c.length
      if (size > 64 * 1024) { reject(new Error('body 太大')); req.destroy(); return }
      chunks.push(c)
    })
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')))
    req.on('error', reject)
  })
}

export function apply(ctx, config = {}) {
  config = config ?? {}
  const model = String(config.model || DEFAULT_MODEL)
  const outDirOf = () => String(config.outDir || defaultOutDir())

  // ── 给 agent 的手：draw_image 工具 ─────────────────────────────────
  ctx.effect(() => ctx.tools.register({
    name: 'draw_image',
    description: '按一段文字描述画一张图，存到硬盘上，返回图片的绝对路径。图是当场下载落盘的，路径长期有效。',
    parameters: {
      type: 'object',
      properties: {
        prompt: {
          type: 'string',
          description: '想画什么。写具体：主体、神态动作、光线、构图、画风。不超过 4000 字。',
        },
        size: {
          type: 'string',
          description: '尺寸，写成 宽x高，默认 1024x1024。每边 256~2048 且为 16 的倍数，总像素上限 2097152。',
        },
        negative: {
          type: 'string',
          description: '不想出现的元素，逗号隔开。可选。',
        },
        out: {
          type: 'string',
          description: '存到哪：绝对路径，或相对画图目录的文件名。省略则按时间自动起名。',
        },
        watermark: {
          type: 'boolean',
          description: '是否带平台水印，默认 false（干净图）。',
        },
      },
      required: ['prompt'],
      additionalProperties: false,
    },
    output: {
      schema: {
        type: 'object',
        properties: {
          path: { type: 'string', description: '图片的绝对路径' },
          bytes: { type: 'integer', description: '文件大小' },
          size: { type: 'string', description: '实际尺寸' },
          model: { type: 'string' },
          seconds: { type: 'number', description: '这一次花了多少秒' },
        },
        required: ['path', 'bytes', 'size', 'model', 'seconds'],
        additionalProperties: false,
      },
      render: (_a, v) => [{
        type: 'text',
        text: `画好了：${v.path}（${v.size}，${(v.bytes / 1024 / 1024).toFixed(2)} MB，${v.seconds}s）`,
      }],
    },
    timeoutMs: 240000,
    async execute(args = {}, exec = {}) {
      return draw({
        prompt: args.prompt,
        size: args.size,
        negative: args.negative,
        watermark: args.watermark,
        out: args.out,
        outDir: config.outDir,
        envFile: config.envFile,
        apiKey: config.apiKey,
        model,
        signal: exec.signal,
      })
    },
  }), 'draw: draw_image')

  // ── 给面板的手：/maomao-draw/api/* ───────────────────────────────
  // 和工具共用同一个 draw()；key 永不出后端（status 只回尾号 4 位）。
  const httpErrorStatus = (e) => {
    const msg = String(e?.message ?? e)
    if (/insufficient_credits|billing/.test(msg)) return 402
    if (/没有 MOSS 的 key|API key|401/.test(msg)) return 401
    if (/尺寸|要画什么|太长|16 的倍数|像素太多|写成 宽x高/.test(msg)) return 400
    return 502
  }

  ctx.effect(() => {
    const disposers = []
    disposers.push(ctx.webServer.register({
      kind: 'exact',
      path: '/maomao-draw/api/status',
      handler: async (_req, res) => {
        try {
          const key = readKey({ apiKey: config.apiKey, envFile: config.envFile })
          json(res, 200, { hasKey: true, keyHint: String(key).slice(-4), outDir: outDirOf(), model })
        } catch {
          json(res, 200, { hasKey: false, outDir: outDirOf(), model, envFile: String(config.envFile || defaultEnvFile()) })
        }
      },
    }))

    disposers.push(ctx.webServer.register({
      kind: 'exact',
      path: '/maomao-draw/api/list',
      handler: async (_req, res) => {
        try {
          const dir = outDirOf()
          const names = (await readdir(dir)).filter((n) => IMG_TYPE[extname(n).toLowerCase()])
          const items = await Promise.all(names.map(async (n) => {
            const st = await stat(join(dir, n)).catch(() => null)
            return { name: n, bytes: st?.size ?? 0, mtime: st?.mtimeMs ?? 0 }
          }))
          items.sort((a, b) => b.mtime - a.mtime)
          json(res, 200, items.slice(0, 12))
        } catch {
          json(res, 200, [])
        }
      },
    }))

    disposers.push(ctx.webServer.register({
      kind: 'exact',
      path: '/maomao-draw/api/image',
      handler: async (req, res) => {
        // 只认文件名本身：不管 query 里塞了 ../ 还是绝对路径，一律 basename——图只能从画图目录里出。
        const url = new URL(req.url, 'http://localhost')
        const name = basename(String(url.searchParams.get('name') || ''))
        const type = IMG_TYPE[extname(name).toLowerCase()]
        if (!name || !type) { json(res, 400, { error: 'name 得是画图目录里的图片文件名' }); return }
        try {
          const buf = await readFile(join(outDirOf(), name))
          res.writeHead(200, { 'content-type': type, 'cache-control': 'private, max-age=60' })
          res.end(buf)
        } catch {
          json(res, 404, { error: '没有这张图' })
        }
      },
    }))

    disposers.push(ctx.webServer.register({
      kind: 'exact',
      path: '/maomao-draw/api/draw',
      handler: async (req, res) => {
        if (req.method !== 'POST') { json(res, 405, { error: '用 POST' }); return }
        let args
        try { args = JSON.parse(await readBody(req)) } catch { json(res, 400, { error: 'body 不是 JSON' }); return }
        try {
          const r = await draw({
            prompt: args.prompt,
            size: args.size,
            negative: args.negative,
            watermark: args.watermark,
            out: args.out,
            outDir: config.outDir,
            envFile: config.envFile,
            apiKey: config.apiKey,
            model,
          })
          json(res, 200, r)
        } catch (e) {
          json(res, httpErrorStatus(e), { error: String(e?.message ?? e) })
        }
      },
    }))

    return () => { for (const off of disposers) try { off?.() } catch {} }
  }, 'draw: http routes')

  // ── 面板的脸：和猫的时钟 / 内心同一个级别 ─────────────────────────
  // 纯原生 DOM，零 React、零构建链：一个浮动猫爪，点开就是画图面板。
  // 走的是和 dsh-bus / dsh-maomao-clock 完全一样的 tapIndex 注入法。
  ctx.effect(() => ctx.webServer.register({
    kind: 'exact',
    path: PANEL_URL,
    handler(_req, res) {
      try {
        const js = readFileSync(PANEL_PATH, 'utf8')
        res.statusCode = 200
        res.setHeader('Content-Type', 'text/javascript; charset=utf-8')
        res.setHeader('Cache-Control', 'no-store')
        res.end(js)
      } catch (err) {
        res.statusCode = 500
        res.end('draw panel missing: ' + String(err?.message ?? err))
      }
    },
  }), 'draw: panel script')

  ctx.effect(() => ctx.webServer.tapIndex((html) => {
    if (typeof html !== 'string' || html.includes(PANEL_URL)) return html
    return html.replace('</body>', `\n<script src="${PANEL_URL}" defer></script>\n</body>`)
  }), 'draw: inject panel')

  ctx.logger?.info?.(`猫的画笔已挂上：${model} → ${outDirOf()}（key 路线：config / MOSS_API_KEY / ${String(config.envFile || defaultEnvFile())}；面板 ${PANEL_URL}）`)
}
