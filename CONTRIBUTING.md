# 参与共创 PlumeDrive 云羽

感谢你愿意一起把 PlumeDrive 做得更好！无论是修一个解析失效、适配一个新网盘、改一行文档，还是提一个使用体验建议，都很有价值。

> 参与本项目即表示你同意遵守 [行为准则](./CODE_OF_CONDUCT.md)。安全漏洞请不要公开提交 Issue，按 [SECURITY.md](./SECURITY.md) 私下报告。

## 目录

- [你可以怎么参与](#你可以怎么参与)
- [协作模式与权限边界（主管者负责制）](#协作模式与权限边界主管者负责制)
- [本地开发](#本地开发)
- [代码结构速览](#代码结构速览)
- [适配新网盘 / 修复解析器](#适配新网盘--修复解析器)
- [提交 Pull Request](#提交-pull-request)
- [提交规范](#提交规范)
- [不能接受的内容](#不能接受的内容)
- [许可与版权](#许可与版权)

## 你可以怎么参与

| 方式 | 入口 | 说明 |
|---|---|---|
| 🐞 报告 Bug | [Bug Report](../../issues/new?template=bug_report.yml) | 带版本、复现步骤、脱敏日志 |
| 🔌 反馈解析失效 / 申请新平台 | [平台反馈](../../issues/new?template=platform_request.yml) | **不要填任何 Cookie / Token / 密码** |
| 💡 功能建议 | [Feature Request](../../issues/new?template=feature_request.yml) | 说清使用场景比说“加个功能”更有用 |
| 💬 问答 / 经验 / 展示 | [Discussions](../../discussions) | 使用交流、配置分享、投票 |
| 🗺️ 想做的方向 | [ROADMAP.md](./ROADMAP.md) | 标注了 `good first issue` 的任务适合第一次贡献 |
| 📖 文档补充 | 直接 PR | 错别字、失效链接、平台差异说明都欢迎 |
| ⭐ Star / 转发 | 仓库右上角 & [B站宣传片](https://www.bilibili.com/video/BV1xjSYz5EMm) | 让更多需要的人看到 |

第一次贡献不知道从哪开始？在 Issue 里留言「我想认领这个」，维护者会协助你走完第一次 PR。

## 协作模式与权限边界（主管者负责制）

- 本项目采用 **主管者负责制**：维护者（[@mengyuruxing](https://github.com/mengyuruxing)）是当前唯一拥有仓库写权限的人，所有合并与发布由维护者把关；
- **你怎么改代码**：Fork 本仓库 → 在自己的 Fork 建分支 → 修改并提交 → 向上游 `main` 发 Pull Request。你不需要、也不会得到本仓库的直接写权限；
- **`main` 分支保护**：必须走 PR、至少 1 个维护者批准（CODEOWNERS 审核）、解决全部评审评论；禁止强推与删除；
- **任何人都可以**：提 Issue、参与 Discussions、评论 PR、评审与建议；
- **任何人都不能**：直接 push 到本仓库分支、合并 PR、改标签/Release/仓库设置、绕过维护者发布；
- 详细权限表与治理流程见 [GOVERNANCE.md](./GOVERNANCE.md)。

> 也就是说：**问题随便提，改进请出分支 + PR，合并权在维护者。**

## 本地开发

环境要求：**Node.js ≥ 22.19（推荐 24）**、**pnpm ≥ 10.26（推荐 12，仓库已在 `engines.pnpm` 声明 `>=10.26.0`）**，Windows 10/11 为当前主要交付平台。

```bash
pnpm install
pnpm dev            # 同时启动后端核心（127.0.0.1:8787）与 Vite 前端（127.0.0.1:5173）
pnpm desktop        # 启动 Electron 桌面端（缺构建产物时会先自动 pnpm build）
pnpm typecheck      # 全仓 TypeScript 类型检查
pnpm test           # 核心单元测试（Vitest，120 项）
pnpm check          # 一键跑完 typecheck + test（提交 PR 前推荐）
pnpm test:downloads # 自动先打包内核，再跑 33 项隔离下载全场景回归（不碰你的真实账号库/默认目录）
pnpm build          # 构建前端 + 后端单文件内核 + Electron 主进程
pnpm build:bundle   # 只重新打包后端单文件内核（dist-bundle）
pnpm dist           # 本地离线打 Windows 便携包
```

提交 PR 前至少保证 `pnpm check` 通过；改动下载引擎或适配器时请补跑 `pnpm test:downloads` 并在 PR 里写明结果（Windows / macOS / Linux 源码运行均欢迎反馈，交付物目前只提供 Windows 便携版）。

## 代码结构速览

```
packages/
  core/         后端核心（Hono REST + MCP 服务 + 网盘适配器 + 下载引擎 + 凭证库）
    src/adapters/     各网盘适配器：quark.ts(夸克/UC)、pan123.ts、pan115.ts、baidu.ts、
                      xunlei.ts、c139.ts、lanzou.ts(蓝奏/蓝奏优享)、guangya.ts、openlist.ts、webdav.ts
                      index.ts 注册表、base.ts NetdiskAdapter 接口
    src/downloader/   多线程 Range 分片下载、断点续传、任务管理
    src/mcp/          Streamable HTTP / stdio MCP 服务与工具定义（tools.ts）
    src/services/     Vault 加密存储、账号、链接识别等
    tests/            Vitest 单元测试
  web/          React 19 + Vite + Tailwind 4 前端（极速解析 / 下载管理 / AI·MCP 接入等页面）
  desktop/      Electron 45 桌面壳（内嵌官方登录窗、托盘、safeStorage）
scripts/        开发启动、打包、下载引擎回归测试（test-downloads-suite.cjs）等
API_CONTRACT.md REST / MCP 接口约定（改接口时请同步更新）
```

## 适配新网盘 / 修复解析器

1. **先开 Issue（平台反馈模板）** 说明是哪家网盘、解析/下载/列表哪一步失效、返回的错误提示或错误码。不要贴真实账号的 Cookie/Token/手机号/身份证。
2. 在 `packages/core/src/adapters/` 新建适配器，实现 `NetdiskAdapter` 接口（参考 `base.ts` 与 `lanzou.ts` / `quark.ts` 的写法），并在 `adapters/index.ts` 与 `listProviderMetas` 的展示顺序里注册。
3. 解析逻辑优先参考开源实现（如 [YunX](https://github.com/CYQawa/YunX) / [YunX-Desktop](https://github.com/tidain/YunX-Desktop)）并适配最新协议；移植自 AGPL 代码的部分请在文件头保留来源说明，并在 `NOTICE` 中致谢。
4. 为修复补一个**不依赖真实账号**的回归测试（mock HTTP 响应即可），放到 `packages/core/tests/` 或 `scripts/test-downloads-suite.cjs`。
5. 测试时优先使用**公开分享链接 / 测试账号**；提交日志与截图前务必脱敏（打码 Cookie、Token、本地用户名、分享者昵称等）。

> 解析协议会随网盘官方更新而变化。修复失效解析的 PR 非常欢迎，哪怕只改了几行请求参数或一个正则。

## 提交 Pull Request

1. **Fork 本仓库**并在自己的 Fork 上基于 `main` 切分支：`feat/xxx`、`fix/xxx`、`docs/xxx`（不要向维护者索要写权限，也不要直接请求推送上游分支；外部贡献一律通过 Fork → PR）。
2. 一个 PR 尽量只解决一件事；UI 改动请附前后对比截图（注意脱敏）。
3. 按模板填写 PR 描述：变更说明、关联 Issue、验证记录（命令 + 结果）、是否含敏感信息、是否同意以 AGPL-3.0-or-later 发布。
4. `pnpm check`（`typecheck` + `test`）需通过；改动下载引擎或适配器时请加跑 `pnpm test:downloads` 并在 PR 里写明结果。
5. 维护者会尽快审查：通过（Approve）后由维护者合并；需要修改时会在 PR 里说明原因。如果 3 天没有回应，可以在 PR 下礼貌 ping 一次。

## 提交规范

推荐使用简洁的 [Conventional Commits](https://www.conventionalcommits.org/)：

```
feat(adapter): 新增某网盘解析支持
fix(lanzou): 适配 2026 文件夹 data 协议
fix(download): 修复暂停后续传偶发校验失败
docs(readme): 补充某平台登录说明
```

也可以写自然的中文说明，说清「改了什么、为什么」即可。

## 不能接受的内容

以下 PR / Issue 会被直接关闭，敬请理解：

- 破解会员限速、绕过付费/流量包/空间限制、批量注册或黑产滥用类功能；
- 提交真实账号凭证、未脱敏 Cookie/Token/手机号/身份证、他人隐私数据；
- 在日志/错误上报中明文输出凭证、分享提取码以外的敏感信息；
- 与 PlumeDrive 无关的广告、引流、刷量或恶意代码。

## 许可与版权

- 本项目采用 **AGPL-3.0-or-later**。你的贡献将以同一许可发布；无需签署 CLA，但请在 PR 中确认「同意以 AGPL-3.0-or-later 发布我的贡献」。
- 移植或参考第三方代码时请确认其许可兼容（AGPL-3.0 兼容），并在 PR 与 `NOTICE` 中注明来源与原作者。
- 请勿提交属于前雇主或他人的专有代码。
