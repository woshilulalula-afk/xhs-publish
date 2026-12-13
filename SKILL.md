---
name: xhs-publish
description: 把写好的小红书图文笔记填充进创作服务平台（停在发布前，不自动发布）
whenToUse: 用户要把一篇已经写好的小红书图文笔记"发出去""填进后台""打开创作服务平台"，或需要生成小红书图卡配图时
---

# 小红书发布填充（L2 半自动）

把一篇写好的图文笔记填进小红书创作服务平台：切到「上传图文」、传图、写标题、写正文、追加话题，**停在发布按钮前**。最后一步由人点。

这不是无人值守的批量发布。平台在 2026 年 3 月的治理公告里把「工具托管运营、自动化批量发布」列为重度违规，属于封号档；本技能只做「填表 + 人工确认」，把账号行为留在真人范围内。

## 前置

1. 有 Chrome，且能运行 `launch.mjs`（macOS 路径写死为 `/Applications/Google Chrome.app`）。
2. 有一份发布包 JSON，形状见 `references/payload.md`。
3. 有至少一张图——小红书图文的标题和正文要等图片上传成功后才渲染，没有图就没有编辑区。

## 流程

```sh
# 1. 启动专用浏览器（第一次用要在窗口里登录，登录态保存在独立 profile）
node scripts/launch.mjs

# 2. 预演，确认内容对，不碰浏览器
node scripts/fill.mjs --payload note.json --images ./images --dry-run

# 3. 填充
node scripts/fill.mjs --payload note.json --images ./images

# 4. 让人去窗口里挑封面、检查正文、点发布
```

配合 [小红书工作台](https://github.com/) 插件使用时，可以省掉 `--payload`：`node scripts/fill.mjs note-xxxx --images ./images` 会从 `$DSH_HOME/xhs-workbench/publish/` 读结构化发布包。

## 生成配图

`render-cards.mjs` 用同一个 Chrome 把 HTML 渲染成 1080×1440 的图卡：

```sh
node scripts/render-cards.mjs cards.json ./out
```

`cards.json` 的格式见 `references/cards.md`。产出的是文字图卡，不是照片；健身、穿搭这类类目用真人照片通常点击率更高。

## 写死的限制

| 限制 | 值 |
| --- | --- |
| 图片 | 至少 1 张 |
| 两次填充间隔 | ≥ 30 分钟 |
| 每 24 小时 | ≤ 5 次 |
| 有硬性错误的稿子 | 拒绝填充（`--force` 可跳过） |
| 遇到验证码/安全验证 | 立即停止 |
| 发布按钮 | 永远不点 |

限频状态写在 `.state/publish-log.json`（已在 `.gitignore` 里）。

## 退出码

- `0` 字段填好了，等人工点发布
- `1` 连接失败或页面结构不符 → 跑 `node scripts/probe.mjs --image-text --upload ./test.png` 拿页面结构
- `2` 发布包不存在、缺图片、或稿子有硬性错误
- `3` 触发限频

## 不要做

- 不要改成自动点「发布」
- 不要用重试循环绕开限频
- 不要尝试处理验证码
- 不要用同一个浏览器 profile 同时登录多个客户账号

## 已知限制

- 话题以纯文本 `#标签` 追加在正文末尾，不是平台的话题胶囊
- 不处理封面选择、定时发布、位置、合集
- 页面选择器随平台改版会失效，失效时给出明确报错而不是乱填
