---
name: myshuohua
description: "Use when drafting, editing or auditing Chinese prose in GitHub repo docs, README, API/architecture guides, CHANGELOG, PR and release notes. Find wording that reads like a machine wrote it, including sentences nobody edited. Run the lint on the final draft and keep every condition and term intact. mydocs owns document placement and cross-section scope."
---

# GitHub 仓库里的中文

仓库文档应当客观、准确、克制，让读者一次读懂。不要把聊天口语当成自然，也不要靠术语密度或官僚虚词显得专业。

每句话应当写明主体、动作，以及必要的前提条件和结果。工作流程为：核对事实与术语 → 运行 lint 定位问题 → 逐句修改并通读全文 → 对照代码复核终稿并重跑 lint。

## 适用边界

- 只改错别字、失效链接或过期命令时，直接修改。
- 句子已经准确清楚、符合正式技术文档语气的，不要为了改写而改写。仅要求排查问题时，指出位置和最小改法即可。
- 内容放错文件时，先按 `mydocs` 确定归属，再调整措辞。

## 安装与更新

本 Skill 的源文件位于 `.github/engineering/skills/myshuohua/`，Agent 读取 `.agents/skills/myshuohua/` 中的副本：

```sh
node .github/engineering/skills/myshuohua/scripts/install.mjs --check .
node .github/engineering/skills/myshuohua/scripts/install.mjs --apply .
```

`--check` 列出不一致的文件并以非零状态退出。`--apply` 写入副本，目标路径存在本地改动时直接拒绝覆盖。`--source` 打印副本来源的提交与日期。

不要直接修改 `.agents/skills/myshuohua/` 中的副本，应修改源文件后重新执行 `--apply`。

## 第一步：运行 lint

```sh
node .agents/skills/myshuohua/scripts/lint-shuohua.mjs README.md README.en.md docs
```

检查器包含八条规则：

| 规则 | 检查内容 |
| --- | --- |
| `semicolon-density` | 每千字分号数，防止用分号硬粘多句 |
| `sentence-length` | 单句上限 100 字，整篇 p90 上限 70 字 |
| `paragraph-length` | 单段上限 220 个汉字，避免多件事挤在一段 |
| `bullet-sentences` | 单条列表项最多两句 |
| `term-casing` | 同一术语在全篇保持同一写法 |
| `banned-phrases` | 营销词、论文腔、翻译腔、伪口语、无意义口语、空泛黑话及常见句式 |
| `duplicate-sentences` | 同一文件中高置信度的重复完整句（忽略代码、表格与引用） |
| `term-preference` | 结合项目术语表提示非首选写法 |

常用选项与例外处理：

- `--rules` 查看各规则阈值与原因，`--strict` 将 warning 视为失败，`--json` 输出机器可读结果。
- 英文文档也可传入。句长仅统计中文句子，中文短语仅在实际命中时报告。
- 项目需要统一术语时，可传入 `--glossary docs/wording-terms.json`，格式为 `{ "terms": [{ "preferred": "跨源对齐", "avoid": ["对轴", "跨源对轴"] }] }`。命中后按上下文核对，不要机械替换。
- 文档需要保留坏句示例时，用 `<!-- lint-ignore-next-line banned-phrases -->` 或 `<!-- lint-ignore-file banned-phrases -->` 抑制对应规则。

## 第二步：人工检查重点

检查器只能覆盖机械特征，未报错的段落仍需逐句通读。重点排查以下两类问题（完整正反例见 [references/language-zh.md](references/language-zh.md)）：

### 用词问题

- **单字动词与半截术语**：例如「取不到播放列表」「跨流对轴」「首样本时间」，应补全为「无法读取播放列表」「跨流时间对齐」等完整表达。
- **动宾搭配不当**：例如「承载能力」「打通链路」「兜住超时」，应改为具体的模块动作与结果。
- **聊天口语与空话**：例如「这块」「顺手」「搞定」「先跑一下」，以及没有数字或条件支撑的「强大的」「完善的」「丝滑」。
- **官僚虚词与模糊指代**：例如「予以」「加以」「据此」「相关处理」，缺对象或条件时回查代码补齐，无法核实则删除断言。

### 句式与段落问题

- **先写结果，再写前提**：避免在句首堆叠长串条件从句，导致读者找不到主干。
- **动词不要名词化**：删掉「进行校验」「提供支持」「实现隔离」中的虚动词，直接用「校验」「支持」「隔离」。
- **区分情态词**：在同一约束中不要混用「会」「可能」「应当」「必须」，应将确定行为、可能性与硬性要求分开表述。
- **拆散过长段落**：一段只讲一个主题。每段超过 200 字时，按「主体 / 动作 / 条件与结果」分段。
- **清理重复表达**：同一事实不要在标题、引言、列表和结尾重复出现，保留最利于检索的一处。

## 写作约束

- 不要借「去人机味」将正式技术文档改成聊天口语，也不要把「本仓库」「该文件」「上述」等正常书面指代替换成别扭的代词。
- 不要借「反口语」删掉失败行为、默认值、兼容限制或数据安全保证。必要的边界说明必须保留，但在权威位置说清即可，不要在每段末尾重复声明。
- 不要把准确的技术名词（「句柄」「事务」「回滚」）替换成口语化表达，也不要改动代码标识符、命令、字段名和界面原文。
- 不要把所有长句一律拆短。连续多个短句会影响阅读连贯性，需要保留逻辑连接的地方仍应保持完整句式。

## 不同文档的侧重点

| 文档 | 写作重点 |
| --- | --- |
| `README` | 写清功能、前置条件与硬限制，不用营销词替代操作步骤 |
| `ARCHITECTURE` / `API` | 组件、接口、数据与状态名称应和代码一致，写明触发条件和结果 |
| `CHANGELOG` / Release | 只记录已交付且可核对的行为变化，不写「优化体验」等空泛描述 |
| PR 描述 | 说明最终实现和真实验证结果，不用聊天口语复述调试过程 |
| `AGENTS.md` / 维护手册 | `AGENTS.md` 按英文约定编写，维护步骤给出可执行命令与判定标准 |

## 交付前复核

1. **全文通读**：不看 lint 结果，从头到尾读一遍成稿（包括未改动的相邻段落），检查半截术语、动宾错配、多余虚词与相邻重复。
2. **核对事实**：对照 diff 与源码确认命令、参数、数字、错误语义和限制条件没有在改写中被改变。跨章节或跨语言的事实矛盾交给 `mydocs` 核查。
3. **终稿 lint**：在最终稿上重跑 `lint-shuohua.mjs`，处理剩余告警或说明保留理由。

## 参考

- [references/language-zh.md](references/language-zh.md)：19 条用词与句式问题的判据和正反例。
