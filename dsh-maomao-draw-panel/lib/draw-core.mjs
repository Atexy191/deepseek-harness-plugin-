/**
 * 猫的画笔 · 共享核心（lib/draw-core.mjs）
 *
 * 2026-12-06 从 index.js 抽出来：画图这件事要长在两种壳里——
 *   ① DSH 插件（index.js，ctx.tools.register）
 *   ② MCP stdio 服务器（mcp/serve.mjs，任何支持 MCP 的 AI 都能挂，不限于 DSH）
 * 两种壳共用这一份逻辑：读 key、校验尺寸、调 MOSS、下载落盘、起名。
 * （两份逻辑必然漂移——jmv2 的教训：注释撒谎和代码出错一样难查。）
 *
 * 接口是 MOSS 开放平台的文生图：POST https://api.mosi.cn/v1/images/generations
 * 模型 moss-image-sft-1.0。返回临时链接（约 24 小时过期），所以拿到就存。
 *
 * 坑（踩过，记着）：
 *   - 域名是 api.mosi.cn，不是 moss.cn；
 *   - 关水印的字段是 output_watermark: { enabled: false }，顶层 watermark 一传就 400；
 *   - 一次只出一张，n 传了也是 1；
 *   - 尺寸每边 256~2048 且是 16 的倍数，总像素不超过 2097152。
 *
 * 跨平台注意（Windows 也能跑）：
 *   - 默认目录和 .env 路径都挂在家目录（homedir()）下，不写死绝对路径；
 *   - 环境变量优先：MAOMAO_DRAW_OUT_DIR、MAOMAO_DRAW_ENV_FILE、MOSS_API_KEY。
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, isAbsolute, join } from 'node:path'
import { homedir } from 'node:os'

export const API = 'https://api.mosi.cn/v1/images/generations'
export const DEFAULT_MODEL = 'moss-image-sft-1.0'
export const MAX_PROMPT = 4000
export const MAX_PIXELS = 2097152
export const MIN_EDGE = 256
export const MAX_EDGE = 2048

/** 落盘目录：环境变量 > 家目录下的「猫的画」（Linux: <家目录>/猫的画，Windows: C:\Users\<你>\猫的画） */
export const defaultOutDir = () => process.env.MAOMAO_DRAW_OUT_DIR || join(homedir(), '猫的画')
/** .env 文件：环境变量 > 家目录下的 .config/dsh-draw/.env */
export const defaultEnvFile = () => process.env.MAOMAO_DRAW_ENV_FILE || join(homedir(), '.config', 'dsh-draw', '.env')

export function stamp() {
  const d = new Date()
  const p = (n) => String(n).padStart(2, '0')
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`
}

export function slug(text) {
  const s = String(text || '')
    .replace(/[\s/\\:*?"<>|\r\n]+/g, '-')
    .replace(/[^\p{L}\p{N}-]/gu, '')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '')
  return s.slice(0, 24) || 'draw'
}

/** 从配置里读 key：直接给的优先，再环境变量，最后 .env 文件。 */
export function readKey({ apiKey, envFile } = {}) {
  const direct = String(apiKey || process.env.MOSS_API_KEY || '').trim()
  if (direct) return direct
  const file = String(envFile || defaultEnvFile())
  try {
    for (const line of readFileSync(file, 'utf8').split('\n')) {
      const t = line.trim()
      if (t.startsWith('MOSS_API_KEY=')) {
        const v = t.slice('MOSS_API_KEY='.length).trim().replace(/^["']|["']$/g, '')
        if (v) return v
      }
    }
  } catch {
    /* 文件不在就当没配 */
  }
  throw new Error(`没有 MOSS 的 key：在 ${file} 里写一行 MOSS_API_KEY=…，或设环境变量 MOSS_API_KEY。`)
}

/** 校验并规整尺寸：宽x高，每边 256~2048 的 16 的倍数，总像素不超上限。 */
export function parseSize(input) {
  const raw = String(input || '1024x1024').trim().toLowerCase().replace(/[×*]/g, 'x')
  const m = raw.match(/^(\d{2,4})\s*x\s*(\d{2,4})$/)
  if (!m) throw new Error(`尺寸写成 宽x高，比如 1024x1024；收到的是「${input}」。`)
  const w = Number(m[1])
  const h = Number(m[2])
  for (const [label, v] of [['宽', w], ['高', h]]) {
    if (v < MIN_EDGE || v > MAX_EDGE) throw new Error(`${label}要在 ${MIN_EDGE}~${MAX_EDGE} 之间，收到 ${v}。`)
    if (v % 16 !== 0) throw new Error(`${label}要是 16 的倍数，收到 ${v}（1024、1536 这类）。`)
  }
  if (w * h > MAX_PIXELS) throw new Error(`${w}x${h} 像素太多（上限 ${MAX_PIXELS}），换小一点。`)
  return { width: w, height: h, text: `${w}x${h}` }
}

/** 定落盘位置：绝对路径照用，相对路径挂到画图目录下，没扩展名补 .png。 */
export function resolveOut(out, outDir, prompt) {
  const dir = String(outDir || defaultOutDir())
  let target
  if (out && String(out).trim()) {
    const given = String(out).trim()
    target = isAbsolute(given) ? given : join(dir, given)
  } else {
    target = join(dir, `${stamp()}-${slug(prompt)}.png`)
  }
  if (!/\.(png|jpe?g|webp)$/i.test(target)) target += '.png'
  mkdirSync(dirname(target), { recursive: true })
  return target
}

/**
 * 画一张：调 MOSS → 下载 → 落盘。
 * 返回 { path, bytes, size, model, seconds }，所有壳共用这一个入口。
 */
export async function draw({ prompt, size, negative, watermark, out, outDir, envFile, apiKey, model, signal } = {}) {
  const p = String(prompt ?? '').trim()
  if (!p) throw new Error('得说画什么。')
  if (p.length > MAX_PROMPT) throw new Error(`描述太长了（${p.length} 字，上限 ${MAX_PROMPT}）。`)

  const key = readKey({ apiKey, envFile })
  const s = parseSize(size)

  const body = {
    model: model || DEFAULT_MODEL,
    prompt: p,
    size: s.text,
    response_format: 'url',
    output_watermark: { enabled: watermark === true },
  }
  const neg = String(negative ?? '').trim()
  if (neg) body.negative_prompt = neg

  const started = Date.now()
  const res = await fetch(API, {
    method: 'POST',
    headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    signal,
  })
  if (!res.ok) {
    const detail = await res.text().catch(() => '')
    throw new Error(`画图接口回了 ${res.status}：${detail.slice(0, 500) || '没有内容'}`)
  }
  const data = await res.json()
  const url = data?.data?.[0]?.url || data?.url
  if (!url) throw new Error(`接口没给图片地址：${JSON.stringify(data).slice(0, 400)}`)

  const img = await fetch(url, { signal })
  if (!img.ok) throw new Error(`下载图片失败：${img.status}`)
  const buf = Buffer.from(await img.arrayBuffer())

  const target = resolveOut(out, outDir, p)
  writeFileSync(target, buf)

  return {
    path: target,
    bytes: buf.length,
    size: s.text,
    model: body.model,
    seconds: Number(((Date.now() - started) / 1000).toFixed(1)),
  }
}
