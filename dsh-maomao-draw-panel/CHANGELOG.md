# CHANGELOG

## 0.4.1 — 2026-12-06

发布前清理，**行为有变**：`.env` 默认位置换了地方。

- `envFile` 默认值从 `<家目录>/maomao/.env` 改为 `<家目录>/.config/dsh-draw/.env`。旧路径带着原作者的工作目录名，不该出现在别人的机器上。升级的人要么把 key 搬到新路径，要么用 `MAOMAO_DRAW_ENV_FILE` 或 `envFile` 配置指回老地方——**两者都行，不搬也不会坏，只是默认位置变了**。
- 清掉源码注释与文档里的本机绝对路径、私人称呼，换成 `<家目录>` 之类的通用写法。功能一行没动。
- `outDir` 默认值不变，仍是 `<家目录>/猫的画`。

## 0.4.0 — 2026-12-06

面板上线：把画图从一个工具调用，变成页面上点得开的界面。

- 面板走 **webServer 自持路由**：`/maomao-draw/panel.js` + `tapIndex` 往 `</body>` 前插 `<script defer>`，和 `dsh-maomao-clock`、`dsh-bus` 完全同一套做法。零 React、零打包、零插槽依赖。
- 新增 `draw-panel.js`（原生 DOM）：页面左下角 🐾 猫爪钮 → 点开画图面板。写描述、可选负面词、五种尺寸、⌘/Ctrl+Enter 开画；画好直接显示 + 进缩略图墙；没 key 时面板顶部提示去哪注册、key 填哪。
- API 前缀统一到 `/maomao-draw/api/{status,list,image,draw}`（原 `/api/maomao-draw/*` 作废）。
- **删掉 `client.js` 与 `package.json` 里的 `dsh.client` 段**：宿主 client 插件只认打包产物（`exports["./client"]` 指向构建后 bundle），本机是发布包形态、没有源码构建链，硬塞无效还会拖累启动扫描。这条路已判死，改用自持面板。
- 修 0.3.0 遗留的两个坑：`package.json` 里重复的 `dsh` 键（后者吞掉前者，client 段被静默丢弃）；面板 handler 漏 import `node:fs` 的 `readFileSync`（路由返回 500）。
- 落盘路径：bundle patch 可写 `outDir`；不写则用 `<家目录>/猫的画`。

## 0.3.0 — 2026-12-06（未发布，作废）

给画笔装面板的第一版尝试：`client.js` + `sidebar.panellist` / `main` 插槽。**在发布包形态的机器上没有生效**（宿主只认打包后的 client bundle），已被 0.4.0 取代。这一版没有发布，仅作记录。

- 新增 `client.js`：侧栏图标（猫爪）+ 主面板页。没 key 的新用户打开面板，第一眼是「三步开始」引导卡——MOSS 开放平台地址、quickstart 文档链接、key 的三种配法；配好后直接在面板里写 prompt 画图。
- Host 端新增 `/api/maomao-draw/*` 四条路由（status/list/image/draw），与 `draw_image` 工具共用 `lib/draw-core.mjs` 的同一个 `draw()`。key 永不出后端（status 只回尾号 4 位）；image 路由只认文件名 basename，防目录穿越。
- 错误直达用户：MOSS credits 用完（402）在面板上直接给充值链接；key 没配（401）给三种配法的提示。
- 联动机制假设：`sidebar.panellist` 行点击时宿主 shell 自动 dispatch `main` 的 key（照 dshmarket 验证过的宿主行为）。**实测未生效**，见 0.4.0。

## 0.2.0 — 2026-12-06

按联合记忆的路子加了一层 MCP 转接：画图不再锁在 DSH 里，任何支持 MCP 的 AI 都能挂。

- 新增 `mcp/serve.mjs`：MCP stdio 转接层，**手写零依赖**（不带任何 MCP 的包），照 joint-memory 的骨架：initialize 回显协议版本、tools/list、tools/call、自检不过拒启、日志只走 stderr。
- 新增 `mcp/README.md`：转接层说明书——DSH / Claude Desktop / 任意 stdio 宿主的接法、环境变量、协议示例、排错、已知坑。
- 画图逻辑抽到 `lib/draw-core.mjs`：DSH 插件壳（index.js）与 MCP 两种壳共用一份，防漂移。
- 跨平台（Windows）：默认落盘改为 `<家目录>/猫的画`（旧版本是写死的绝对路径，升级时想保持旧目录就在插件配置补 `outDir`）；key 文件默认 `<家目录>/.config/dsh-draw/.env`；环境变量 `MOSS_API_KEY` / `MAOMAO_DRAW_OUT_DIR` / `MAOMAO_DRAW_ENV_FILE` 可覆盖。
- 实测（01:45）：语法三文件过；initialize/tools/list 握手过；tools/call 全链到达 MOSS——key 认证通过（402 不是 401），卡在 MOSS credits 用完（insufficient_credits）；服务端错误被正确翻译成 MCP `-32000` 回传。错误路径也算实测过。

## 0.1.0 — 2026-12-03

第一版。猫按 MOSS 的技术手册把画图这件事写成了插件里的工具。

- 新增 `draw_image`：说一段话，画一张图，落到硬盘，返回路径。
- 接口 `api.mosi.cn`，模型 `moss-image-sft-1.0`；参数尺寸本地先校验，不让接口白跑。
- 拿到临时链接立刻下载——链接 24 小时就过期。
- 关水印走 `output_watermark: { enabled: false }`（顶层 `watermark` 一传就 400，踩过）。
- 自测：768x768 一张 12.5 秒，1.69 MB，图正常。
