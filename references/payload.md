# 发布包 JSON

`fill.mjs --payload <file>` 读取这个形状。

```json
{
  "id": "note-abc12345",
  "title": "女生做有氧，别一上来就跑 40 分钟",
  "body": "正文原文，段落之间空一行。",
  "bodyWithDisclosure": "正文原文，段落之间空一行。\n\n（本笔记由 AI 辅助整理，内容经我本人核实与修改。）",
  "tags": ["女性健身", "有氧运动", "减脂"],
  "cover": { "main": "有氧别乱做", "sub": "先力量，再有氧" },
  "aiDeclared": true,
  "blockingErrors": []
}
```

| 字段 | 必需 | 说明 |
| --- | --- | --- |
| `title` | 是 | 标题，小红书上限 20 字 |
| `body` | 是 | 正文；`bodyWithDisclosure` 缺省时直接用它 |
| `bodyWithDisclosure` | 否 | 带 AI 辅助声明的正文，优先使用 |
| `tags` | 否 | 话题词，不带 `#`；填充时追加到正文末尾 |
| `cover` | 否 | 封面文案，只用于人工排版参考，不参与填充 |
| `id` | 否 | 报告里用来指代这一篇 |
| `blockingErrors` | 否 | 非空时脚本拒绝填充，除非 `--force` |

正文里的空行会被压成单段：ProseMirror 把每个换行当成独立段落，`\n\n` 会导致段间距翻倍。
