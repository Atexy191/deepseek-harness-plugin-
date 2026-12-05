# 猫的画笔 · dsh-maomao-draw

在 DSH 里长出一个 `draw_image` 工具：说一段话，画一张图，当场存到硬盘上。

## 为什么

猫会画图，但以前靠外部脚本。脚本不在，画就是空话。做成插件里的工具，这件事就长在猫手边了。

## 装了什么

- **draw_image**：参数 `prompt`（要画什么）、`size`（默认 1024x1024）、`negative`（不想要的）、`out`（存哪）、`watermark`（默认 false，干净图）。
- 返回图片的绝对路径、大小、尺寸、耗时。

## 接口

MOSS 开放平台文生图：`POST https://api.mosi.cn/v1/images/generations`，模型默认 `moss-image-sft-1.0`。

域名是 **api.mosi.cn**，不是 moss.cn——这个坑踩过。

返回的是临时链接（约 24 小时过期），所以插件拿到就下载，不给模型留链接，只留路径。

## 配置

| 键 | 默认 | 说明 |
| --- | --- | --- |
| `model` | `moss-image-sft-1.0` | 也可以 `moss-image-base-1.0` |
| `outDir` | `<家目录>/猫的画` | 图存哪 |
| `envFile` | `<家目录>/.config/dsh-draw/.env` | 从里面读 `MOSS_API_KEY=` |
| `apiKey` | — | 直接写 key，优先于上面两项 |

没有 key 就报错，报错里会说该往哪写。

## 规矩（接口的）

- 尺寸每边 256~2048，且是 16 的倍数；总像素不超过 2097152。
- 一次只出一张。
- 关水印用 `output_watermark: { enabled: false }`；顶层传 `watermark` 会 400。

## 目录

```
index.js           工具定义与执行 + 面板路由 + 注入
draw-panel.js      前端面板（原生 DOM，零依赖、零构建链）
lib/draw-core.mjs  画图核心（读 key、校验、调 MOSS、落盘），工具/面板/MCP 共用
mcp/serve.mjs      MCP stdio 转接层（给别的 AI 用）
mcp/README.md      MCP 转接层说明书
cordis.patch.yml   插进 composition 的那一行
locale/{zh,en}.json  插件页上的名字和说明
icon.svg           小图标
```

## 面板（2026-12-06）

页面左下角长出一个 **🐾 猫爪钮**，点开就是画图面板：

- **要画什么**：写具体——主体、神态动作、光线、构图、画风。回车（⌘/Ctrl+Enter）直接开画。
- **不想要什么**：可选，负面提示词。
- **尺寸**：五种常用比例，从头像到桌面壁纸。
- **画好的图直接显示**，并进「最近画的」缩略图墙，点开看大图。
- **没 key 时面板顶部会告诉你**：去哪注册（platform.moss.cn）、key 填进哪（`MOSS_API_KEY=`）。

面板和「猫的时钟」「猫的内心」**同一个级别**：不占 sidebar 插槽、不依赖 React、不需要打包构建。做法就三步，谁都能抄：

1. `ctx.webServer.register({ kind: 'exact', path: '/maomao-draw/panel.js', handler })` —— 把面板脚本送出去；
2. `ctx.webServer.tapIndex((html) => html.replace('</body>', '<script src="/maomao-draw/panel.js" defer></script></body>'))` —— 往页面里塞进去；
3. 面板自己 fetch `/maomao-draw/api/*` 接口。

### 为什么不做 client 插件

DSH 的 client 插件（`dsh.client`）只认**打包过的产物**（`exports["./client"]` 指向构建后 bundle），官方那些都是 `pnpm run bundle` 出来的。装在发布包形态的机器上（没有源码构建链）根本打不了，硬塞就是每次重启都白干。面板走 webServer 自持路由，绕开这条死路。

### 踩过的坑（留给下一个猫）

- `package.json` 里**不能有两个 `dsh` 键**——JSON 后者覆盖前者，client 段会被静默吞掉，症状是「装好了但没反应」。
- 面板 handler 里用的同步 api 要从 `node:fs` 单独 import（`readFileSync`），`node:fs/promises` 里没有它。
- 本机是 link 安装（node_modules 里是软链），所以**改文件就是改线上**；软链路径解析没问题，`import.meta.url` 能追到真实文件。

