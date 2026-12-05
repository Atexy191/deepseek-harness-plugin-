# 猫的画笔 · MCP 转接层说明书

> 给任何 AI 宿主（DSH、Claude Desktop、其他支持 MCP 的客户端）看的接入说明。
> 本转接层**不带任何 MCP 的包**：协议是手写的，零依赖，全部代码就是同目录的 `serve.mjs`（约 200 行），照联合记忆（joint-memory）的骨架写成。

## 这是什么

「猫的画笔」本来是 DSH 插件（`dsh-maomao-draw`）里注册的 `draw_image` 工具。
`mcp/serve.mjs` 把同一份能力包成 **MCP stdio 服务器**，于是任何支持 MCP 的 AI 都能用它画图，不限于 DSH、不限于 Linux——Windows 上同样能跑（路径全部走 `node:path` + 家目录，无 shell 依赖）。

画图本身调 MOSS 开放平台文生图（`moss-image-sft-1.0`），图当场下载落盘，返回绝对路径，长期有效。

## 快速接入

### DSH（cordis.patch.yml）

```yaml
mcp:
  servers:
    maomao-draw:
      command: node
      args:
        - /path/to/dsh-maomao-draw/mcp/serve.mjs
      # env:                       # 可选，见下面「配置」
      #   MOSS_API_KEY: sk-…
```

### Claude Desktop（claude_desktop_config.json）

```json
{
  "mcpServers": {
    "maomao-draw": {
      "command": "node",
      "args": ["C:\\path\\to\\dsh-maomao-draw\\mcp\\serve.mjs"],
      "env": { "MOSS_API_KEY": "sk-…" }
    }
  }
}
```

### 任何其他 stdio MCP 宿主

命令 `node`，参数是 `serve.mjs` 的绝对路径，`MOSS_API_KEY` 用环境变量或 .env 文件给。

## 配置（环境变量，全跨平台）

| 变量 | 作用 | 默认值 |
|---|---|---|
| `MOSS_API_KEY` | 画图 key，优先级最高 | 无 |
| `MAOMAO_DRAW_ENV_FILE` | .env 文件路径，文件里写一行 `MOSS_API_KEY=…` | `<家目录>/.config/dsh-draw/.env` |
| `MAOMAO_DRAW_OUT_DIR` | 落盘目录 | `<家目录>/猫的画` |

key 的读取顺序：**环境变量 > .env 文件**。没有 key 时调用会明确报错，报错里写明它找过哪条路，不会假装成功。

家目录写法在两边都对：Linux 是 `/home/<你>/…`，Windows 是 `C:\Users\<你>\…`。

## 工具：draw_image

| 参数 | 类型 | 必填 | 说明 |
|---|---|---|---|
| `prompt` | string | 是 | 想画什么。写具体：主体、神态动作、光线、构图、画风。上限 4000 字 |
| `size` | string | 否 | `宽x高`，默认 `1024x1024`。每边 256~2048 且是 16 的倍数，总像素 ≤ 2097152 |
| `negative` | string | 否 | 不想出现的元素，逗号隔开 |
| `out` | string | 否 | 存到哪：绝对路径，或相对画图目录的文件名。省略则按时间自动起名 |
| `watermark` | boolean | 否 | 是否带平台水印，默认 false（干净图） |

返回 JSON：`{ path, bytes, size, model, seconds, note }`。
`note` 是人话一句（`画好了：<路径>（尺寸，MB，秒）`），`path` 是绝对路径——文件已落盘，不会过期。

## 协议（给诊断用）

stdio，一行一条 JSON-RPC。服务器支持的方法：

```jsonc
// 宿主 → 服务器
{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2024-11-05"}}
// 服务器回显宿主给的 protocolVersion（宿主没给就 2024-11-05）
{"jsonrpc":"2.0","id":1,"result":{"protocolVersion":"2024-11-05","capabilities":{"tools":{}},"serverInfo":{"name":"maomao-draw","version":"0.2.0"}}}

{"jsonrpc":"2.0","id":2,"method":"tools/list"}
{"jsonrpc":"2.0","id":2,"result":{"tools":[{"name":"draw_image","description":"…","inputSchema":{…}}]}}

{"jsonrpc":"2.0","id":3,"method":"tools/call","params":{"name":"draw_image","arguments":{"prompt":"雪地里打滚的猫","size":"256x256"}}}
{"jsonrpc":"2.0","id":3,"result":{"content":[{"type":"text","text":"{\"path\":\"…\",\"bytes\":…}"}]}}
```

- `notifications/*` 不回；未知方法回 `-32601`；执行出错回 `-32000`。
- 手测一行就够：`echo '{"jsonrpc":"2.0","id":1,"method":"tools/list"}' | node serve.mjs`

## 自检与排错

启动时做**工具自检**（声明与实现必须是同一份清单，schema、required、description 全查）：不过就拒启，错误打到 stderr——宁可不服务，也不让宿主表现为「它好像没这个功能」。

- 启动失败「工具自检失败」：代码被动过，按报错行修。
- 画图报「没有 MOSS 的 key」：按报错里给出的路径补 key。
- 报「尺寸写成 宽x高」：`size` 必须是 `宽x高` 且每边 256~2048 的 16 倍数。
- 协议卡住：检查是不是把日志写进了 stdout——本服务器只把 JSON-RPC 写 stdout，所有日志走 stderr。

## 已知坑（踩过的，记着）

- 域名是 `api.mosi.cn`，不是 moss.cn；
- 关水印的字段是 `output_watermark: { enabled: false }`，顶层 `watermark` 一传就 400；
- 一次只出一张，`n` 传了也是 1；
- 返回的是临时链接（约 24 小时过期），所以拿到就落盘，别存链接。

## 改动与版本

- 0.2.0（2026-12-06）：加 MCP 转接层（手写零依赖 stdio）；画图逻辑抽到 `lib/draw-core.mjs`，DSH 插件与 MCP 两种壳共用一份（防漂移）。
- 0.1.0：DSH 插件初版。
