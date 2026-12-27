# dsh-instance-manager

[中文](./README.md) | [English](./README.en.md)

[![ci](https://img.shields.io/github/actions/workflow/status/xswt442-cmd/dsh-instance-manager/compat.yml?branch=main&label=ci)](https://github.com/xswt442-cmd/dsh-instance-manager/actions/workflows/compat.yml)
[![DSH](https://img.shields.io/static/v1?label=DSH&message=plugin&color=4D6BFE)](https://github.com/deepseek-ai/deepseek-harness)
[![npm](https://img.shields.io/npm/v/dsh-instance-manager?label=npm&color=4d6bfe)](https://www.npmjs.com/package/dsh-instance-manager)
[![release](https://img.shields.io/github/v/release/xswt442-cmd/dsh-instance-manager?label=release&color=16a3a3)](https://github.com/xswt442-cmd/dsh-instance-manager/releases)
[![DSH](https://img.shields.io/static/v1?label=DSH&message=%3E%3D0.4.0-rc.1&color=4D6BFE)](https://github.com/deepseek-ai/deepseek-harness)
[![node](https://img.shields.io/static/v1?label=node&message=%3E%3D20&color=339933&logo=node.js&logoColor=white)](https://nodejs.org)
[![downloads](https://img.shields.io/npm/d18m/dsh-instance-manager?label=downloads&logo=npm&color=cb3837)](https://www.npmjs.com/package/dsh-instance-manager)
[![license](https://img.shields.io/badge/license-MIT-22c55e.svg)](./LICENSE)

DSH Web 的实例管理器。它为本机可见的每个 dsh web 实例显示一行状态，并负责这些实例的启动、打开与停止。配置 peer 后，同一面板也可查询其他机器上的实例。

入口是工作区左下、侧边栏右侧的菜单图标。

## 功能

- 每个实例一行：端口、PID、运行时长、会话数、后台任务数、常驻内存与三类版本（DSH 宿主、管理器、启动 CLI），当前实例排第一行，其余按端口升序。管理器、DSH 宿主、启动 CLI 与实际 DSH 宿主，或当前桌面宿主与启动 CLI 版本不一致时，行上显示对应差异徽标。
- 启动新实例：端口留空时取起始端口段内第一个空闲端口，指定端口已被占用时报错，不改用其他端口。检测到 tmux 或 screen 时，启动在持久化会话内执行 `dsh web`，实例不随面板宿主退出。
- 打开实例：点击某行的 `:端口` 进入该实例界面，启动 token 由宿主即时换取，不进入面板状态与链接。
- 停止实例：单个、当前或全部本地实例，远程行只读，也不参与 stop-all；确认停止前提示将中断的活动会话与后台任务。
- 原地重启：在其他本地实例上仍在**同一端口**重启，无需手动 stop + start 两步。
- 当前实例重启：检测到 tmux 或 screen 时在新端口启动替代实例，就绪后带 token 跳转，旧实例随后退出。
- 启动与重启诊断：回报启动公告与认证交接结果，以及退出码和失败阶段；日志公告缺失或无效、303 交接失败都有稳定分类，应答不含 token 或完整入口 URL。
- 每个实例的只读视图：stdout/stderr 日志、会话概要（时间、折叠标题或短 id、工作目录、子代理标记、预设、委派深度、事件数），该实例正在运行的内容，以及诊断记录（崩溃黑匣子、自退出记录、写操作追踪）。
- 远程实例：配置 peer 后可查看远程实例及其日志与会话。
- Agent 工具：`instance_list`、`instance_start`、`instance_stop`、`instance_restart`、`instance_logs`、`instance_sessions`。
- web 面板中的启动会向浏览器交接一次性 token URL 以换取浏览器 cookie，Agent 工具启动与桌面端启动都保持后台无窗口（启动参数带 `--no-open`）。

## 安装

```powershell
# 从 npm 安装并注册到 web profile（推荐）
dsh plugin --profile web add dsh-instance-manager

# 仅安装 npm package
npm install dsh-instance-manager

# 或从 GitHub 安装
dsh plugin --profile web add github:xswt442-cmd/dsh-instance-manager
```

- `npm install` 只安装 package，bundle 进入 profile 后 DSH 才启用本插件，`dsh plugin add` 一次完成这两步。
- 安装后重启 DSH Web 生效。

## 配置

### live 与 startup 两节

- `live`：刷新间隔、Fleet token、peer 列表，宿主 watch 该节，修改即时生效。
- `startup`：端口清单，该节 `applies: 'restart'`，宿主仅在构造时读取一次，未生效的修改在设置界面标为待生效。

来源是 profile 条目自身的 `config`：改条目 config 会重启本插件，`live` 一节的改动仍立即生效。

### 字段与取值范围

| 分节 | 字段 | 类型 | 默认 | 取值范围 |
| --- | --- | --- | --- | --- |
| live | `refreshIntervalMs` | number | `4000` | `1000`–`60000` 毫秒 |
| live | `fleetToken` | string（secret） | 无 | 任意非空字符串 |
| live | `peers` | string | `''`（无 peer） | `id@origin` 逗号分隔，最多 16 条 |
| startup | `portRange` | string | `'3080-3129,19387'` | 逗号分隔的范围与单端口，端口在 `1`–`65535`，各段合计最多 `1024` 个 |

- `refreshIntervalMs` 超出范围时取边界值，小数取整到最近整数。
- `fleetToken` 在设置界面只写，不出现在任何 API 应答与日志中。
- `peers` 的 id 为 1–32 位 `[A-Za-z0-9_-]`，origin 可省略 `http://` 与 `https://`，带 userinfo 的 URL 被拒绝。
- `peers` 是单向配置，需要双向可见时在两端各配一份。
- `portRange` 的第一段限定新实例可启动的端口范围，其余各段只参与实例发现。
- 发现同时扫描心跳登记过的端口，`--port 4000` 手工启动的实例仍会出现在列表里。
- `portRange` 任一段不可用时，整份清单回落到内置默认值。
- 默认值包含桌面端宿主的默认端口 `19387`，未运行本插件的桌面端宿主由该端口的探测进入列表，其行不带 `runtime`，也不由本插件托管。

界面语言跟随 DSH Settings → General 的全局语言设置。本插件不单独存储语言偏好。

### 环境变量与覆盖优先级

每个字段都有同名环境变量：没有设置服务的部署用它们配置，偏好项未填写时它们充当该字段的默认值。

```powershell
$env:DSHIM_REFRESH_INTERVAL_MS = '4000'                # live.refreshIntervalMs，仅接受十进制整数
$env:DSHIM_FLEET_TOKEN = '<long-random-secret>'        # live.fleetToken
$env:DSHIM_PEERS = 'office@http://192.0.2.10:3080'     # live.peers，格式同上表
$env:DSHIM_PORT_RANGE = '3080-3129,19387'              # startup.portRange
$env:DSHIM_FLEET_TOKEN_REF = 'DSHIM_FLEET_TOKEN'       # 存放 token 的环境变量名，见下节
```

单个字段的取值顺序：

1. 当前宿主版本实际读取的来源（见上）。
2. 同名字段的环境变量。
3. 内置默认值。

- 环境变量属于 composition 的 `base` 层，位于用户已存的值之下、schema 默认值之上。
- 只有格式正确的值进入该层，格式错误的 `DSHIM_PORT_RANGE` 不会导致注册失败，该字段用内置默认值。

### Fleet token 的解析顺序

`DSHIM_FLEET_TOKEN_REF` 的值是存放 token 的环境变量名。未设置该变量时，名称取 `DSHIM_FLEET_TOKEN`。每个远程请求按以下顺序取第一个非空值：

1. `live` 节的 `fleetToken`（条目 config 或已存设置），`DSHIM_FLEET_TOKEN` 作为 `base` 层参与该字段。
2. 宿主提供凭据服务时，按上述名称向凭据服务解析。
3. 以该名称直接读取进程环境变量。

- token 按请求解析，更换后无需重启实例。
- 三项均为空时远程功能整体关闭，本地面板不受影响。

## 实例字段

心跳文件 `<home>/run/instances/<port>.json` 记录本插件的实例身份。`action=self` 应答与 agent 工具的行带其中的 `pid`、`port`、`runtime` 等字段。

- `runtime`：`desktop` 表示桌面应用自己的宿主进程，任何停止操作都跳过它，`node` 表示普通 web 实例。判据是宿主被要求运行的入口脚本，因此环境变量（`ELECTRON_RUN_AS_NODE`）只作为诊断字段：桌面端启动的 web 实例同样带该变量。
- `managerVersion`：管理该实例的 `dsh-instance-manager` 版本。旧版实例只回报 `version` 时，读取方以 `version` 作为管理器版本。
- `hostVersion`：正在运行的 DSH 宿主版本，优先读 `pluginPackages` 的 `@deepseek-ai/dsh-app-boot` 或 `@deepseek-ai/dsh`，仅在入口脚本确为 `bin.js` 时回退读取其版本；无法可靠确定时省略。
- `launcherVersion` 与 `launcherKind`：实际启动该实例的 CLI 或 `bin.js` 版本与类型（`cli` 或 `node-bin`）。
- `activeJobs`：当前实例中运行中或停止中的后台任务数，包含无主任务，不包含前台附着任务。
- `launcher`：启动该实例的宿主类型，`desktop` 或 `web`，`parentPid`：发起启动的宿主 pid。两者由打过补丁的宿主注入，无法获取时为 `null`，随 `action=self`、实例列表、agent 工具行与面板抽屉一同上报。
- `startupCli`：`action=list` 顶层给出的当前启动器信息（路径、类型与版本），面板据此提示桌面宿主与新建实例将使用的 CLI 版本差异。
- 四类差异提示分别针对管理器混版、DSH 宿主混版、启动 CLI 与实际 DSH 宿主的差异，以及当前实例在桌面宿主下运行时桌面宿主与 `startupCli` 的版本差异。
- 本插件回报的行若不带 `runtime`，按 `node` 处理，只能靠端口探测发现的行不带该字段。
- `name` 是列表进程自己的可执行文件名，同一份列表里每行相同，不是被列实例的身份，实例身份由 `runtime`、`pid` 与 `version` 区分。

## 安全

- 插件自带的本地守卫拒绝跨站 Origin、非回环 Host 与不安全的 Fetch Metadata，宿主挂载了 Connection 时，这一层由它承担。
- 是否需要 Fleet Bearer 由真实 TCP 对端地址与 `Host` 头共同判定，两者任一非回环即要求 bearer。
- 远程路由在守卫之前先按 bearer 判定，本地请求不需要 token。
- 对端地址缺失时直接拒绝，token 缺失或无法解析时拒绝远程请求。
- 写操作仅接受 POST，方法名按大小写不敏感匹配。
- 端口参数必须是 1–65535 的十进制整数。
- 事件流与所有 JSON 应答携带 `cache-control: no-store`。
- 意外失败的 500 仅返回固定 `code`，异常原文只写入宿主日志。
- Fleet token 没有操作级权限划分，持有者可启动或停止本机实例并读取会话信息，应仅授予可信设备。
- 宿主挂载了 Connection 时，浏览器 API 与事件流复用其签名 cookie，准入由 Connection 的 Host/Origin 校验与 cookie 判定，插件通过 `connection:authentication` 注入认证服务，自带守卫不参与。DSH 0.4 的 `webServer.register` 默认要求认证，只有原本依赖严格回环守卫的私有探测动作（`self`、`probe-sessions`、`stop-self`、`diagnostics`）声明 `auth: 'anonymous'`，其余动作仍要求 Connection 认证；fleet 链路在自身处理器内校验 bearer。
- 内部实例确认与转发只走严格 loopback 探测，SSE 仅向本机开放。
- 每个被接受的写操作在 `<home>/launcher/logs/dshim-requests.log` 记录一行：对端地址、准入路径、请求携带的 `Host`/`Origin`/`Referer`/`User-Agent`、目标端口与结果。
- `dshim-selfexit.log` 只记录触发者，Cookie 与 Authorization 既不读取也不写入。

## 诊断记录

实例静默消失时，面板抽屉的「诊断」标签给出该实例的三份记录，每份都是最近 200 行：

- 崩溃黑匣子 `dshim-crash.log`：进程崩溃或未处理的 Promise 拒绝时写下一行头加异常栈。
- 自退出记录 `dshim-selfexit.log`：每次以本进程退出收尾的路由写一行，说明是崩溃还是被要求离开。
- 写操作追踪 `dshim-requests.log`：每个被接受的写操作一行，含对端地址、准入路径、`Host`/`Origin`/`Referer`/`User-Agent`、目标端口与结果。

- 三份文件由本机所有实例共用，因此崩溃与自退出按该实例的 pid 筛选，写操作按实例端口筛选。
- 诊断面只接受本机回环请求，且不做 fleet 转发：持有有效 fleet bearer 的对端与受信局域网浏览器都无法读取它。远端行因此没有这个标签。
- 崩溃记录的筛选保留整条记录（头与异常栈），因此栈不会落到另一个实例名下。
- 三份文件超过 1 MB 时，下一次写入只保留较新的后半段，诊断面只读，不删除、不改写。

## 会话字段

会话摘要的每一行都是纯标量投影，绝不整体序列化宿主内部的实时 session 对象。

- `title`：折叠后的最新会话标题，来自宿主可选的 `sessionTitle` 服务。宿主没有该服务、或会话还没有合格输入时该字段不出现，此时面板退回 8 位短 id。
- `agentPreset`、`parentSession`、`delegationDepth`：来自会话 header 的谱系，缺失即不出现。委派深度只在真正被委派过时带上，顶层会话不带。
- `cwd`、`subagent`、`events`：工作目录、子代理标记与事件数。
- 这些字段全部可选。跨版本 fleet 中，旧实例的应答里没有它们，本插件的输出 schema 是封闭的，因此投影按类型逐个采纳、缺失即省略，而不是写入 `null`。

## 重启与交接

实例行的「重启」按钮与 agent 工具 `instance_restart` 重启本地实例。目标不是当前实例时，步骤固定为：转发停止（目标经自己的 `appExit` 优雅退出，会话落盘）→ 轮询等待端口真正空出来 → 在该端口启动 → 等它应答 `action=self`。

- **当前实例走交接。** 检测到 tmux 或 screen 时，在该会话里用起始端口段内的空闲端口启动替代实例，它应答 `action=self` 后，面板把它带启动 token 的绝对 URL 交给浏览器跳转，旧进程随后退出。
- **交接前先确认 token 可用。** token 只取替代实例这次启动写下的那一行；交付前用一次回环请求确认它返回 303、重定向到干净的 `/`，并设置带 `Path=/`、`HttpOnly`、`SameSite=Strict` 的 `dsh-auth-*` cookie。主机名沿用浏览器访问面板时用的那个，而替代实例就绪前旧实例一直服务面板，因此没有端口空窗。
- **启动公告与认证交接都会回报。** 启动与重启在实例应答 `action=self` 后继续检查本次日志中的启动公告（本端口、单一 token 的 `dsh web: http://127.0.0.1:<port>/?token=...`）；面板路径还会验证上述 303 交接。结果以 `announcement`（`ok` / `missing` / `invalid`）与 `auth`（`verified` / `rejected` / `unexpected` / `unreachable` / `timeout` / `unavailable` / `not_requested`）上报，不含 token 或完整 URL。
- 启动失败时，`reason` 标明失败阶段（如 `log_setup_failed`、`spawn_failed`、`session_exited`），子进程在确认窗口内退出时同时上报 `exitCode`；面板按这些稳定字段本地化提示。
- 面板发起的启动与重启优先在 tmux（其次 screen）里执行 `dsh web`，实例因此不随面板宿主退出，没有这两种工具时回退到直接派生。
- 启动器优先取 `PATH` 上的 `dsh`（仅 POSIX，Windows 上那是无法 spawn 的无扩展名 sh shim，改用 profile 内的 dsh 入口经 node 启动），其次 profile 内的 dsh 入口，两者都没有才返回 `no_dsh_bin`。
- 其他实例的原地重启仍在原端口进行：stop 与 start 之间端口是空的，被别的进程抢到即返回 `port_in_use`，端口 15 秒内未释放返回 `port_still_in_use`。两种情况都不会改用其他端口。
- 没有 tmux 或 screen 时，当前实例仍拒绝重启，桌面宿主与远端行始终不可重启。
- 面板触发的重启把启动 token 交接给浏览器，新实例因此能直接打开，agent 工具触发的重启保持无头（启动参数带 `--no-open`）。

## 开发

工程边界与提交前检查见 [AGENTS.md](https://github.com/xswt442-cmd/dsh-instance-manager/blob/main/AGENTS.md)。发布流程见 [docs/RELEASING.md](https://github.com/xswt442-cmd/dsh-instance-manager/blob/main/docs/RELEASING.md)。

## License

[MIT](./LICENSE)
