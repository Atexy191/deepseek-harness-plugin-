# dsh-maomao-draw

A DeepSeek Harness plugin that gives every agent a `draw_image` tool: describe a picture in words, get a PNG on disk and its absolute path back.

在 DeepSeek Harness 里加一个 `draw_image` 工具：说一段话，画一张图，当场存到硬盘，把路径交回来。

## 为什么做成插件

画图这件事，以前靠外部脚本——脚本不在，画就成了空话。做成插件里的工具，它跟着 profile 一起活，不依赖外面的进程。

## 工具

### `draw_image`

| 参数 | 必填 | 说明 |
| --- | --- | --- |
| `prompt` | 是 | 想画什么。写具体：主体、神态动作、光线、构图、画风。不超过 4000 字 |
| `size` | 否 | `宽x高`，默认 `1024x1024`。每边 256~2048 且为 16 的倍数，总像素上限 2097152 |
| `negative` | 否 | 不想出现的元素，逗号隔开 |
| `out` | 否 | 相对 `outDir` 的文件名（可带子目录）；绝对路径也必须是 `outDir` 里面。省略则按时间自动起名 |
| `watermark` | 否 | 是否带平台水印，默认 `false`（干净图） |

返回：`path`（绝对路径）、`bytes`、`size`、`model`、`seconds`。

## 安装

这是一个标准 DSH bundle：`package.json` 里 `dsh.bundle.patch` 指向 `cordis.patch.yml`，用 `- insert:` 往 composition 里插一行。

装上之后，`draw_image` 注册到该 profile 的每个 agent，热生效，不用重启。

两种落地方式，选一种：

- 把本目录加进 profile 的 `package.json`（`"dsh-maomao-draw": "link:/path/to/dsh-maomao-draw"`），再把包名加进 `dsh.profile.bundles`；
- 或者用插件管理器的 `install_bundle`，目标指向本目录。

## 配置

`cordis.patch.yml` 里那一行可以带 `config`，全都可以不写：

| 键 | 默认 | 说明 |
| --- | --- | --- |
| `model` | `moss-image-sft-1.0` | 也可以 `moss-image-base-1.0` |
| `outDir` | `~/maomao-draw` | 图存哪 |
| `envFile` | `~/.moss.env` | 从里面读一行 `MOSS_API_KEY=...` |
| `apiKey` | — | 直接写 key，优先于上面两项 |

key 也可以走环境变量 `MOSS_API_KEY`。三处都没有就报错，报错里会说该往哪写。

**key 只从这三处读，不打印、不落盘、不进日志。**

## 接口

接的是 **MOSS 开放平台的文生图**：

- 平台首页（注册、创建 API Key、看文档、Playground、查积分）：**https://platform.moss.cn**
- 实际调用的端点：`POST https://api.mosi.cn/v1/images/generations`

两个域名不一样，别搞混：`platform.moss.cn` 是控制台，`api.mosi.cn` 才是接口地址。

几个值得写在明面上的坑：

- 请求域名是 `api.mosi.cn`，不是 `moss.cn`，也不是 `platform.moss.cn`。
- `n` 只支持 1——一次只出一张。
- `response_format` 只支持 `url`；返回的链接约 24 小时过期，所以拿到就下载，不给模型留链接。
- 关水印用 `output_watermark: { enabled: false }`；顶层传 `watermark` 会 400。
- 尺寸每边 256~2048 且是 16 的倍数，总像素不超过 2097152——插件在本地先校验，省得白跑一次请求。

## 写盘范围

图只会写进 `outDir` 里面。`out` 给绝对路径要求它本身就在 `outDir` 下面，给相对路径不许用 `../` 翻出去——越界直接报错，不会顺着建目录。这条是 0.1.1 收窄的：插件挂在群聊里时，画什么由模型转述，路径不设限等于把「往任意位置写文件」交出去。

## 文件

```
index.js             工具定义与执行
verify-path.mjs      自测：写盘收窄 + 尺寸校验（不联网、不花额度；node verify-path.mjs）
cordis.patch.yml     插进 composition 的那一行
locale/{zh,en}.json  插件页上的名字和说明
icon.svg             小图标
```

## License

MIT
