/**
 * 验证 dsh-maomao-draw 的「写盘收窄」与尺寸校验（0.1.1）。
 *
 * 不联网、不算积分、不碰真 key：只调 resolveOut / parseSize 这两个纯函数。
 * 用法：把本文件放在包目录里（和 index.js 同级），然后
 *   node verify-path.mjs
 * 想指定别的目录：node verify-path.mjs /path/to/dsh-maomao-draw
 *
 * 原理：index.js 没导出内部函数，所以复制一份到临时目录、在末尾补一行 export，
 * 再 import 它——测的还是同一份源码，原文件一个字节不动。
 */
import { copyFileSync, readFileSync, rmSync, unlinkSync, readdirSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { tmpdir } from 'node:os'
import { fileURLToPath, pathToFileURL } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
const pkgDir = process.argv[2] ? String(process.argv[2]) : here
const src = join(pkgDir, 'index.js')

const probe = join(tmpdir(), `maomao-draw-probe-${process.pid}.mjs`)
copyFileSync(src, probe)
const tail = readFileSync(probe, 'utf8') + '\nexport { resolveOut, parseSize }\n'
const { writeFileSync } = await import('node:fs')
writeFileSync(probe, tail)

const { resolveOut, parseSize } = await import(pathToFileURL(probe).href)

const DIR = join(tmpdir(), `maomao-draw-test-${process.pid}`)
rmSync(DIR, { recursive: true, force: true })

let pass = 0
let fail = 0
const ok = (label, got, want) => {
  const good = got === want
  good ? pass++ : fail++
  console.log(`${good ? 'PASS' : 'FAIL'}  ${label}`)
  if (!good) console.log(`        期望 ${JSON.stringify(want)}，得到 ${JSON.stringify(got)}`)
}
const throws = (label, fn, needle) => {
  try {
    fn()
    fail++
    console.log(`FAIL  ${label}  →  没报错，这个口子是漏的`)
  } catch (e) {
    const msg = String(e.message)
    const good = !needle || msg.includes(needle)
    good ? pass++ : fail++
    console.log(`${good ? 'PASS' : 'FAIL'}  ${label}`)
    if (!good) console.log(`        报错信息里没有「${needle}」，实际：${msg}`)
  }
}

console.log('—— 不该写出去的位置（都应该报错）——')
throws('绝对路径指到 outDir 外面', () => resolveOut('/etc/cron.d/pwn.png', DIR, 'x'), '只能写在')
throws('相对路径用 ../ 翻出去', () => resolveOut('../pwn.png', DIR, 'x'), '只能写在')
throws('多翻两层', () => resolveOut('../../root/pwn.png', DIR, 'x'), '只能写在')
throws('绝对路径中间夹 ../ 绕圈', () => resolveOut(`${DIR}/../../etc/pwn.png`, DIR, 'x'), '只能写在')
throws('目录名只是前缀相似', () => resolveOut(`${DIR}-evil/x.png`, DIR, 'x'), '只能写在')

console.log('\n—— 该放行的位置 ——')
ok('不传 out：自动起名落在 outDir 里', resolveOut(undefined, DIR, '一只猫').startsWith(DIR + '/'), true)
ok('相对文件名', resolveOut('cat.png', DIR, 'x'), join(DIR, 'cat.png'))
ok('没写扩展名会补 .png', resolveOut('cat', DIR, 'x'), join(DIR, 'cat.png'))
ok('带子目录也行', resolveOut('2026/12/cat.png', DIR, 'x'), join(DIR, '2026/12/cat.png'))
ok('outDir 里面的绝对路径', resolveOut(join(DIR, 'abs.png'), DIR, 'x'), join(DIR, 'abs.png'))
ok('outDir 末尾多一个斜杠也不误判', resolveOut('cat.png', DIR + '/', 'x'), join(DIR, 'cat.png'))
ok('~ 不是绝对路径，当普通文件名处理', resolveOut('~/cat.png', DIR, 'x'), join(DIR, '~/cat.png'))

console.log('\n—— 尺寸 ——')
ok('1024x1024', parseSize('1024x1024').text, '1024x1024')
ok('大小写和乘号都认', parseSize('768×768').text, '768x768')
ok('星号也认', parseSize('1024*1024').text, '1024x1024')
ok('不传用默认', parseSize(undefined).text, '1024x1024')
throws('1000 不是 16 的倍数', () => parseSize('1000x1000'), '16 的倍数')
throws('200 太小', () => parseSize('200x200'), '之间')
throws('4096 太大', () => parseSize('4096x4096'), '之间')
throws('总像素超上限', () => parseSize('2048x2048'), '像素太多')
throws('写成中文', () => parseSize('大一点'), '宽x高')

console.log(`\n${pass} passed, ${fail} failed`)
rmSync(DIR, { recursive: true, force: true })
unlinkSync(probe)
process.exit(fail ? 1 : 0)
