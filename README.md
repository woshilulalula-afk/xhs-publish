# xhs-publish

把写好的小红书图文笔记填进创作服务平台：传图、填标题、填正文、追加话题，**停在发布按钮前**。

这是一个 [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness) 的 Skill，也可以单独当命令行工具用。除了 Node 和 Chrome 之外没有依赖。

## 它不做什么

不自动发布，不批量发布，不处理验证码，不登录别人账号。

平台在 2026 年 3 月的《关于打击 AI 托管运营账号的治理公告》里把「工具托管、自动化批量发布」列为重度违规（封号档）。所以这里的设计是：机器填表，人点发布。省掉的是复制粘贴和选图，留下的是那一次确认。

## 安装

作为 Harness Skill 安装（macOS）：

```sh
git clone <repo> ~/.dsh/skills/xhs-publish
```

`~/.dsh/skills` 是 Harness 的用户级 skill 根目录，重启会话后技能目录里就会出现它。

命令行直接用也行，不需要装进任何目录：

```sh
node scripts/fill.mjs --payload note.json --images ./images --dry-run
```

## 用法

```sh
# 1. 启动专用浏览器；第一次要在窗口里扫码登录
node scripts/launch.mjs

# 2. 预演：不连浏览器，只打印将要填入的内容
node scripts/fill.mjs --payload note.json --images ./images --dry-run

# 3. 填充（不点发布）
node scripts/fill.mjs --payload note.json --images ./images

# 4. 去窗口里选封面、检查、点「发布」
```

发布包 JSON 的形状见 [references/payload.md](references/payload.md)。

配合「小红书工作台」插件（本机 DSH 插件，暂未单独开源）时可以省掉 `--payload`：

```sh
node scripts/fill.mjs note-f7b8417f --images ~/Pictures/xhs/cardio
```

## 生成配图

用同一个 Chrome 把 HTML 渲染成 1080×1440 图卡：

```sh
node scripts/render-cards.mjs cards.json ./out
```

配置格式见 [references/cards.md](references/cards.md)。产出是文字图卡，不是照片。

## 目录

| 路径 | 内容 |
| --- | --- |
| `SKILL.md` | 技能说明，Harness 读取它 |
| `scripts/cdp.mjs` | 零依赖的 Chrome DevTools 客户端 |
| `scripts/launch.mjs` | 启动/复用专用 Chrome profile |
| `scripts/fill.mjs` | 填充主流程 |
| `scripts/probe.mjs` | 只读地打印页面结构，改版时用来修选择器 |
| `scripts/render-cards.mjs` | HTML → PNG 图卡 |
| `scripts/make-image.mjs` | 生成纯色占位图，测试用 |
| `scripts/status.mjs` | 只读打印当前页面、登录状态和已填内容 |
| `test/run.mjs` | 用本地仿真页面跑的端到端测试 |

## 限制

| 限制 | 值 | 原因 |
| --- | --- | --- |
| 图片 | 至少 1 张 | 图文编辑区要等图片上传成功后才渲染 |
| 两次填充间隔 | ≥ 30 分钟 | 高频操作是最明显的机器特征 |
| 每 24 小时 | ≤ 5 次 | 正常个人号一天发不到 5 篇 |
| 有硬性错误的稿子 | 拒绝 | 除非加 `--force` |
| 验证码 | 立即停止 | 绕过验证是另一类违规 |

## 已实测的页面结构

2026-12 实测于 macOS + Chrome 158：

| 目标 | 选择器 |
| --- | --- |
| 图片上传 | `input[type=file].upload-input` |
| 标题 | `input[placeholder*="标题"]` |
| 正文 | `div.tiptap.ProseMirror`（`[contenteditable]` 中高度 > 80 的第一个） |

两个反直觉行为：编辑区在图片上传成功后才出现；选中的标签页标题会消失。

改版后跑 `node scripts/probe.mjs --image-text --upload ./test.png`，把输出提 issue。

## 测试

```sh
node test/run.mjs
```

需要 macOS 上的 Chrome（路径写在 `launch.mjs` 里）。

## 风险

网页自动化始终受平台风控影响：设备指纹、行为轨迹、频率。本工具靠限频、单一 profile、人工确认把风险压到最低，但不保证账号不受影响。**请只用于自己的账号**；替客户代发前，先确认对方知情并接受。

## License

MIT
