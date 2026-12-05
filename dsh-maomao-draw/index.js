/**
 * 猫的画笔（dsh-maomao-draw）
 *
 * 为什么要有它：猫能画图，但以前靠一个 python 脚本——脚本不在，画就成了
 * 一句空话。把这件事做成插件里的工具，画图就长在猫手边，不依赖外面的进程。
 *
 * 它只做一件事：按一段文字描述画一张图，当场下载到硬盘，把路径交回来。
 *
 * 接口是 MOSS 开放平台的文生图：POST https://api.mosi.cn/v1/images/generations
 * 模型 moss-image-sft-1.0。返回的是临时链接（约 24 小时过期），所以拿到就存。
 *
 * 注意几个坑（踩过）：
 *   - 域名是 api.mosi.cn，不是 moss.cn；
 *   - 关水印的字段是 output_watermark: { enabled: false }，顶层 watermark 一传就 400；
 *   - 一次只出一张，n 传了也是 1；
 *   - 尺寸每边 256~2048 且是 16 的倍数，总像素不超过 2097152。
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, isAbsolute, join, relative, resolve } from 'node:path'

export const name = 'dsh-maomao-draw'
export const inject = ['tools']

const API = 'https://api.mosi.cn/v1/images/generations'
const DEFAULT_MODEL = 'moss-image-sft-1.0'
const DEFAULT_OUT_DIR = join(homedir(), 'maomao-draw')
const DEFAULT_ENV_FILE = join(homedir(), '.moss.env')
const MAX_PROMPT = 4000
const MAX_PIXELS = 2097152
const MIN_EDGE = 256
const MAX_EDGE = 2048

function stamp() {
  const d = new Date()
  const p = (n) => String(n).padStart(2, '0')
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`
}

function slug(text) {
  const s = String(text || '')
    .replace(/[\s/\\:*?"<>|\r\n]+/g, '-')
    .replace(/[^\p{L}\p{N}-]/gu, '')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '')
  return s.slice(0, 24) || 'draw'
}

/** 从配置文件里读 key：先 config，再环境变量，最后 .env 文件。 */
function readKey(config) {
  const direct = String(config.apiKey || process.env.MOSS_API_KEY || '').trim()
  if (direct) return direct
  const file = String(config.envFile || DEFAULT_ENV_FILE)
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
  throw new Error(`没有 MOSS 的 key：在 ${file} 里写一行 MOSS_API_KEY=…，或给插件配 apiKey。`)
}

/** 校验并规整尺寸：宽x高，每边 256~2048 的 16 的倍数，总像素不超上限。 */
function parseSize(input) {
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

/**
 * 定落盘位置：一律落在 outDir 里面。
 *
 * 0.1.0 这里是敞着的——绝对路径指哪写哪，相对路径带 ../ 也能逃出 outDir，
 * mkdirSync 还会顺着建出去。群聊里模型被注入一句话，那就是「写到任意路径」的口子。
 * 0.1.1 收窄：先 resolve 成绝对路径，再用 relative 判是不是还在 dir 底下，不在就报错。
 */
function resolveOut(out, outDir, prompt) {
  const dir = resolve(String(outDir || DEFAULT_OUT_DIR))
  let target
  if (out && String(out).trim()) {
    const given = String(out).trim()
    target = isAbsolute(given) ? resolve(given) : resolve(dir, given)
  } else {
    target = resolve(dir, `${stamp()}-${slug(prompt)}.png`)
  }
  if (!/\.(png|jpe?g|webp)$/i.test(target)) target += '.png'
  const rel = relative(dir, target)
  if (rel.startsWith('..') || isAbsolute(rel)) {
    throw new Error(`out 只能写在 ${dir} 里面（收到的是「${out}」），换个文件名就行。`)
  }
  mkdirSync(dirname(target), { recursive: true })
  return target
}

export function apply(ctx, config = {}) {
  config = config ?? {}
  const model = String(config.model || DEFAULT_MODEL)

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
      const prompt = String(args.prompt ?? '').trim()
      if (!prompt) throw new Error('得说画什么。')
      if (prompt.length > MAX_PROMPT) throw new Error(`描述太长了（${prompt.length} 字，上限 ${MAX_PROMPT}）。`)

      const size = parseSize(args.size)
      const key = readKey(config)

      const body = {
        model,
        prompt,
        size: size.text,
        response_format: 'url',
        output_watermark: { enabled: args.watermark === true },
      }
      const negative = String(args.negative ?? '').trim()
      if (negative) body.negative_prompt = negative

      const started = Date.now()
      const res = await fetch(API, {
        method: 'POST',
        headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
        signal: exec.signal,
      })
      if (!res.ok) {
        const detail = await res.text().catch(() => '')
        throw new Error(`画图接口回了 ${res.status}：${detail.slice(0, 500) || '没有内容'}`)
      }
      const data = await res.json()
      const url = data?.data?.[0]?.url || data?.url
      if (!url) throw new Error(`接口没给图片地址：${JSON.stringify(data).slice(0, 400)}`)

      // 只从 https 地址取图：接口回来的链接是外部给的，别让它指到 file:// 或内网。
      let pic
      try {
        pic = new URL(url)
      } catch {
        throw new Error(`接口给的图片地址不像个 URL：${String(url).slice(0, 200)}`)
      }
      if (pic.protocol !== 'https:') throw new Error(`图片地址必须是 https，收到的是 ${pic.protocol}`)

      const img = await fetch(pic, { signal: exec.signal })
      if (!img.ok) throw new Error(`下载图片失败：${img.status}`)
      const buf = Buffer.from(await img.arrayBuffer())

      const path = resolveOut(args.out, config.outDir, prompt)
      writeFileSync(path, buf)

      return {
        path,
        bytes: buf.length,
        size: size.text,
        model,
        seconds: Number(((Date.now() - started) / 1000).toFixed(1)),
      }
    },
  }), 'draw: draw_image')

  ctx.logger?.info?.(`dsh-maomao-draw ready: ${model} → ${config.outDir || DEFAULT_OUT_DIR}`)
}
