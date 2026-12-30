# 本地文本统计工具 · Local Text Statistics

ModuHelm 官方跨语言外部工具示范插件，演示如何在不安装 Node.js 或 Python 的前提下，通过 Windows 受限子进程与标准 **MCP / JSON-RPC (`stdio`)** 协议扩展 Agent 工具能力。

## 功能说明

- 提供工具 `stats`：统计输入文本的行数、总字符数与非空白字符数，不访问磁盘文件。
- 可在扩展中心详情页直接点击「受限测试调用」验证协议往返，或在 Agent 会话中按需加载 `plugins` 工具包后调用。

## 安全边界说明

- 进程运行在 Windows Low IL + `WRITE_RESTRICTED` 受限令牌 + Job Object 下，写入严格受限，且在插件撤销或超时时自动终止整棵进程树。
- 外部进程通用读取与网络未隔离，仅在您明确启用并授予 `tools.execute` 后方可运行。
