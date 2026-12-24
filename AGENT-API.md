# ModuHelm 万象坞 · Agent 接入（v0.4.2）

> 外部 Agent 请从 [SDK/START-HERE.md](SDK/START-HERE.md) 开始：版本化 Schema、最小示例、校验命令与适配器登记/回滚。实例化接口 `GET/POST /api/instances`、参数 Schema `GET /api/params/schema`、`POST /api/params/validate`、适配器 `GET/POST /api/adapters` 自 v0.3.1 起可用。

## 快速使用

在程序目录下使用 Node 20 或更高版本。外部 Agent 可通过 CLI 按需静默拉起托盘，不要求用户事先打开软件。普通桌面用户不需要安装 Node。

```text
node agent.cjs state
node agent.cjs engines
node agent.cjs show
node agent.cjs exit
node agent.cjs request /api/capabilities
node agent.cjs submit job.json
node agent.cjs get <id>
node agent.cjs cancel <id>
node agent.cjs retry <id> queue
node agent.cjs unload <model-id>
```

`submit` 和 `request` 支持用减号代替文件名，从标准输入读取 UTF-8 JSON。`show`、`exit`、`engines` 已内置为便捷命令。MCP 客户端的 stdio 命令设为 `node`，参数为 `agent.cjs` 的完整路径和 `mcp`。当前基础 MCP 工具仍为 state、submit、get、cancel、retry、unload；其余新接口通过 `request` 调用。仅在工具实际调用时启动服务。未配置全局 Agent 设置。

Windows PowerShell 示例（单引号里的 JSON 原样传给 stdin，路径用单引号可避免转义；不要用 Git Bash 猜路径）：

```powershell
node agent.cjs state
node agent.cjs request /api/capabilities
'{"name":"示例引擎","adapter":"llama.cpp","exe":"C:\\Models\\llama.cpp\\llama-server.exe"}' | node agent.cjs request /api/engines -
'{"name":"示例模型","path":"C:\\Models\\example-Q4_K_M.gguf","engineId":"e_ENGINE_ID"}' | node agent.cjs request /api/models -
'{"name":"本机端点","base":"http://127.0.0.1:1234/v1","remote":"model-id"}' | node agent.cjs request /api/models -
node agent.cjs show
node agent.cjs exit
```

## 本机调用

默认 `http://127.0.0.1:17846`。数据目录为 `%LOCALAPPDATA%\ModuHelm`，可用 `MODUHELM_HOME` 和 `MODUHELM_PORT` 覆盖目录与端口。请求头 `Authorization: Bearer <token>`，令牌来自数据目录下 `token` 文件；**不要打印、记录或分享令牌**。所有写操作发送 JSON；`agent.cjs` 会自动带上鉴权头。持有令牌等同于拥有本地管理权限，包括更改可执行程序路径和调用引擎。仅对可信客户端开放，监听地址始终为本机回环。

`ModuHelm.exe --background` 启动托盘；`--serve` 只启动无窗口 HTTP 核心。使用纯服务模式时请先结束服务再切换到桌面模式，两个进程不可同时管理同一数据目录（有数据目录锁）。

### 错误格式

非 2xx 返回：

```json
{"error":{"code":"INVALID_REQUEST","message":"可读的错误原因"}}
```

- `400 INVALID_REQUEST`：字段缺失、类型/取值错误、路径不存在、引擎与模型用途不匹配、引擎当前不可用等。`message` 就是可操作提示。
- `401`：缺少或错误的 Bearer 令牌。
- `404 NOT_FOUND`：不存在的路径。
- `405 METHOD_NOT_ALLOWED`：路径存在但不支持该 HTTP 方法，`error.code` 为 `METHOD_NOT_ALLOWED`，例如 `GET /api/models`。不再是误导性的 `NOT_FOUND`。

## 核心概念（B5–B7）

- **模型身份**：`models[].id` 是稳定 ID（手动登记为随机 `m_`/uid，旧版兼容 ID 如 `qwen9` 保留）。改名、排序、更换引擎、删除其他模型都不会改变它；会话与任务保存模型 ID，不保存数组下标。模型记录持久化在数据目录数据库中，无配置时可以为空。
- **模型来源**：`source` 为 `file`（单文件）、`dir`（语音模型目录）、`http`（本机 OpenAI 兼容服务，外部管理）。`format` 为 `GGUF`、`HTTP`、`目录`，未知扩展名会保留为其大写扩展名或 `unknown`。
- **模型用途与能力**：`kind` 为 `chat`、`tts`、`asr` 或 `unknown`；`caps` 从用途映射（对话→`["对话"]`；配音→`["配音","音色设计"]`；转写→`["转写","字幕"]`；未知→`[]`）。不会按名字猜测图片、视频、工具调用等能力。未知格式可以登记，但不会获得对话能力，`engineNote` 提示需要合适的引擎/适配器。
- **引擎**：独立记录在 `engines` 中。`adapter` 是适配器类型（协议/程序适配）：`llama.cpp`、`kintsugi`（旧专用启动脚本）、`voxcpm`、`qwen3tts`、`qwen3asr`、`openai-http`（仅标记）。其他任意值会被接受登记但 `kind:"unknown"`、`supported:false`、`available:false`，绝不会被当成对话引擎。`exe` 是本地程序可执行文件，`path` 是工作目录或语音环境根目录，`python` 是语音 Python 环境可执行文件。
- **模型与引擎关系**：`engineId` 是默认引擎，`engineIds` 是兼容引擎列表（两者可多个）。同一引擎可服务多个模型；同一模型可在多个兼容引擎间切换默认值，无需重新登记模型。`source:"http"` 的模型不需要、也不接受引擎。
- **默认加载配置**：仍由 `POST /api/jobs {kind:"load", model, ...}` 或本地加载对话框提交；引擎只决定由什么程序加载。
- **运行实例**：`online`/`managed`/`external`/`apiBusy` 表示当前观测。受管模型（GGUF / 语音目录）由 ModuHelm 启动进程，可卸载；外部 HTTP 模型由外部程序启动，ModuHelm 只连接。
- **外部 HTTP 状态**：`serviceStatus` 为 `unreachable`（不可达）、`http-error`（服务可达但 HTTP 非 2xx）、`invalid-response`（响应不是有效 OpenAI `/models` 结构）、`empty`（目标列表为空）、`other-models`（列表有其他模型但没有目标）、`match`（`/models` 列出的模型 ID 包含 `remote`）；`online` 仅当 `match` 为真。`remoteListed`/`loadedKnown:false` 说明列表包含不等于权重已驻留，ModuHelm 不伪造加载状态。`serviceDetail` 给出可操作说明，`external:true`、`managed:false`。
- **`engineAvailable` 与 `online` 分离**：`engineAvailable` 是配置/路径有效性（引擎存在、适配器受支持且 `available`，或 HTTP 来源），`online` 是运行时探测结果。`engineNote` 说明为何不可用及下一步，`pathMissing` 标记本地模型文件/目录消失但保留登记。
- **量化**：`quant` 可能来自手动标注、文件名推测或保持 `未知`；`quantSource` 分别为 `手动标注`、`文件名推测`、`未提供量化信息`。模型实测不是文件名推测的承诺。

## API 参考

`GET /api/capabilities` 返回本版本真实路由（`api` 数组包含以下全部接口，含 `POST /api/show` 与 `POST /api/exit`）、可用任务 `jobs` 与策略 `policies`。

### 状态与硬件

| 接口 | 必填字段 | 可选字段 / 类型 | 说明与示例 |
|---|---|---|---|
| `GET /api/state` | 无 | 查询 `?refresh`（触发硬件重新采样，非 JSON 字段） | 返回 `models`、`engines`、`engineCandidates`、`serverAvailable`、`localServers`、`config`、`voices`、`root`、`version`、`gpu`、`system` 等。每项模型已附带 `source`、`kind`、`engineId`、`engineIds`、`engine`（显示名）、`engineAvailable`、`engineNote`、`pathMissing`、`quant`、`quantSource`、`online`、`managed`、`external`、`serviceStatus`、`serviceDetail`、`remoteListed`、`loadedKnown`、`apiBusy`、`metadata`、`lastUsed`、`caps`、`format`。`engines[]` 含 `id,name,adapter,kind,exe,path,python,available,supported`。 |
| `GET /api/hardware` | 无 | — | `{gpu:{devices:[...],...},system:{cpus:[...],total,...}}`，容量 MiB；首次采样前可能为空。 |
| `GET /api/status` | 无 | — | `{revision,ui,...}` 桌面连接标记与数据库修订计数。 |
| `GET /api/capabilities` | 无 | — | 真实路由、策略、任务类型列表。 |
| `POST /api/show` | 无（可发 `{}`） | — | 唤回托盘窗口；`{"ok":true}`。CLI：`node agent.cjs show`。无桌面时也只设置标记。 |
| `POST /api/exit` | 无（可发 `{}`） | — | 空闲时结束本机核心；有活跃任务会返回错误提示。CLI：`node agent.cjs exit`。 |
| `POST /api/window` | `action`：`min|max|hide|drag|activate|state`；可选 `label` | — | 仅桌面应用内可用，否则 400。`activate` 显示/取消最小化/置前并返回 `{ok,pid}`；`state` 返回 `{pid,visible,focused,minimized,foreground}`。 |

`GET /api/state` 示例（精简，来自临时测试库，无个人路径）：

```json
{
  "version": "0.3.0",
  "root": "C:\\Users\\me\\AppData\\Local\\ModuHelm",
  "config": {"id": "paths", "reserve": 384, "policy": "ask"},
  "models": [{
    "id": "a41e428611f546f3af0aaa86c1271c74",
    "name": "示例模型",
    "source": "file", "kind": "chat", "format": "GGUF",
    "path": "C:\\Models\\example-Q4_K_M.gguf", "port": 18101,
    "base": "http://127.0.0.1:18101/v1",
    "engineId": "e_38ee9d7aba26441585afaf4f01b6e434",
    "engineIds": ["e_38ee9d7aba26441585afaf4f01b6e434"],
    "engine": "本机 llama.cpp", "engineAvailable": true, "engineNote": "",
    "pathMissing": false,
    "quant": "Q4_K_M", "quantSource": "文件名推测",
    "caps": ["对话"], "online": false, "managed": false, "apiBusy": false,
    "metadata": {"id": "a41e428611f546f3af0aaa86c1271c74", "alias": "", "tags": ""}
  }],
  "engines": [{"id": "e_38ee9d7aba26441585afaf4f01b6e434", "name": "本机 llama.cpp",
               "adapter": "llama.cpp", "kind": "chat", "exe": "C:\\Tools\\llama-server.exe",
               "available": true, "supported": true}],
  "engineCandidates": [],
  "serverAvailable": true,
  "voices": []
}
```

外部 HTTP 模型的模型项会多出例如：

```json
{"source":"http","engineId":"","engine":"OpenAI 兼容 · 外部服务","online":true,"managed":false,"external":true,
 "base":"http://127.0.0.1:1234/v1","remote":"model-id","serviceStatus":"match","remoteListed":true,"loadedKnown":false,
 "serviceDetail":"服务可达，/models 已列出目标模型「model-id」；是否已加载权重由外部程序决定"}
```

`online:false` 且 `serviceStatus:"other-models"` 时 `serviceDetail` 类似“服务可达，但 /models 未列出目标模型「…」（共 N 个：…）”。

### 引擎接口

| 接口 | 必填字段 | 可选字段（类型） | 返回 / 常见错误 |
|---|---|---|---|
| `GET /api/engines` | — | — | `{engines:[...],candidates:[{key,name,adapter,kind,exe?,path?,python?,available,source,registered}]}`。候选只读固定已知目录（LM Studio 的 llama.cpp 后端、旧语音环境的三个标准目录），不执行未知程序、不联网、不扫描整盘。候选从不自动登记为引擎或模型。移除引擎登记后，对应自动发现候选进入忽略台账并不再出现在 `candidates`；显式 `POST /api/engines` 保存该程序会清除忽略记录。 |
| `POST /api/engines` | `name`（string，非空）、`adapter`（string） | `id`（更新已有引擎）、`exe`、`path`、`python`（string） | 新建/更新引擎；返回 `{engine,available,supported}`。`kind` 由适配器推导。未知适配器返回 `kind:"unknown"`、`supported:false`、`available:false`（仍返回 200 并保存基础信息）。常见错误：`name` 为空；`id` 不存在。显式保存/更新与已忽略自动候选匹配的引擎会清除该忽略记录（主动重新登记）。 |
| `POST /api/engines/forget` | `id`（string） | — | 移除引擎登记：仍被模型引用时拒绝（400，提示数量/先改默认引擎）；被引用为默认 `engineId` 的模型会清空默认并从 `engineIds` 移除，引擎删除；返回 `{ok:true,modelsCleared}`。不删除任何程序或文件。若匹配自动发现的候选，同时写入引擎忽略台账（`POST /api/engines/discover` / `GET /api/engines` 不再列出该候选），直到用户显式重新登记。 |
| `POST /api/engines/discover` | 无 | — | 重新扫描已知候选，返回 `{candidates:[...]}`（同 GET `candidates`）。 |

创建/更新引擎示例：

```powershell
'{"name":"本机 llama.cpp","adapter":"llama.cpp","exe":"C:\\Tools\\llama.cpp\\llama-server.exe","path":"C:\\Tools\\llama.cpp"}' | node agent.cjs request /api/engines -
```

```json
{"engine":{"id":"e_38ee9d7aba26441585afaf4f01b6e434","name":"本机 llama.cpp","adapter":"llama.cpp","kind":"chat","exe":"C:\\Tools\\llama.cpp\\llama-server.exe","path":"C:\\Tools\\llama.cpp","available":true,"supported":true},"available":true,"supported":true}
```

语音引擎示例：`adapter` 为 `voxcpm`/`qwen3tts`/`qwen3asr`，`path` 是语音环境根目录，`python` 是可执行 Python 路径（如 `C:\\Models\\voice-studio\\.venv-tts\\Scripts\\python.exe`）。路径缺失时 `available:false`，但记录可保存；修复后编辑保存即可重新选用，不需要重启。

### 模型接口

| 接口 | 必填字段 | 可选字段（类型） | 返回 / 常见错误 |
|---|---|---|---|
| `POST /api/models`（新建） | `name`；且 `path` 或 `base`+`remote` 二选一 | `path` 存在的 GGUF 文件/目录；`kind`: `chat|tts|asr`（目录可省略则由引擎推导，否则 `unknown`）；`engineId`；`engineIds`（string[]）；HTTP：`base`（`http://127.0.0.1:端口/v1` 或 localhost，且不能是 ModuHelm 自身端口）、`remote`（非空 string） | 新建并返回模型记录（原始记录字段）。GGUF 单文件默认 `kind:"chat"`、分配空闲端口（18101–19000，仅作为本地运行时端口，不是 ID）；文件不存在→400 `路径不存在：…`；无 path/base→400；非 GGUF 文件不给 `chat` 除非显式指定 `kind`；无 `kind` 且无引擎→`unknown`、`caps:[]`。HTTP 端点只接受回环地址与 `/v1` 结尾。 |
| `POST /api/models`（更新） | `id` | `name`、`path`、`base`、`remote`、`engineId`、`engineIds` | 原 ID 不变，返回更新后的模型记录。改 `engineId` 时若为目标新引擎则要求其当前 `available:true`；`engineId:""` 可清空默认。`engineIds` 会去重并校验每个引擎 `supported` 且 `kind` 与模型匹配；HTTP 模型传引擎→400 “外部 HTTP 服务由外部程序管理，不需要选择引擎”。更新 `base/remote` 仍仅限本机 `/v1`。 |
| `POST /api/models/order` | `ids`（string[]，要排序的模型 ID） | — | 按数组顺序写入 `order`；返回 `{ok:true,models:[...]}`。排序不改变任何模型 ID 或会话绑定。 |
| `POST /api/forget` | `id`（string） | — | 移除模型登记（文件、目录、HTTP 全来源）：只删数据库中的模型记录，保留引擎、文件、历史会话与任务（任务里的旧模型 id 仍保留）；并写入忽略台账，避免自动发现把同一已删除登记重新带回，显式 `POST /api/models` 重新登记会清除该记录。模型有活跃任务/API 请求时拒绝（等待结束）。HTTP 外部服务只断开/移除本机登记，不结束进程、不卸载权重。返回 `{ok:true}`；不存在的 id→400。 |
| `POST /api/metadata` | `id`（string，模型必须存在） | `alias`、`tags`、`notes`、`format`、`engine`、`quant`、`types`（数字数组） | 整体保存元数据到 `metadata` 桶（`types` 按该模型允许模式过滤）；返回完整元数据。`quant` 手动标注后 `quantSource:"手动标注"`。 |
| `POST /api/models/delete-plan` | `id`（string） | — | 删除本地文件的完整清单，**不删除任何东西**：返回 `{modelId,modelName,source:"file"|"dir",path(完整规范路径),files:[{rel,path,size}],fileCount,totalBytes,sharedReferences:[{kind:"model"|"engine",id,name,path,reason}],skipped:[{path,reason}],blockedReasons:[{code,message}],deletable,confirmToken,hint}`。阻断码：`EXTERNAL`（HTTP 只能移除登记）、`MISSING`、`PATH_CHANGED`、`REPARSE_POINT`（目录内链接/重解析点不跟随并列入 `skipped`）、`UNKNOWN_OWNERSHIP`（目录无登记时归属清单）、`MANIFEST_CHANGED`（登记清单与当前目录新增/缺失/改动不一致，列出文件名）、`PROTECTED_CONTENT`（`.venv*`/`venv`/`Scripts`、`python.exe`/`llama-server.exe` 等不删）、`SHARED_REFERENCE`（其他模型同路径/父子关系，或引擎 exe/path/python 在范围内）、`BUSY`（加载/请求/任务占用）。只有 `deletable:true` 才给 `confirmToken`；token 绑定规范根路径和每个文件的相对路径/大小/mtime。 |
| `POST /api/models/delete` | `id`、`confirmToken`（刚取出清单的 token）；建议 `confirmPath`（完整规范路径，必须与清单一致） | — | 与旧 `POST /api/models/recycle` 同一实现：服务端重新生成清单并校验阻断项/token，随后仅对 **Windows 回收站** 逐文件回收（不提供静默永久删除回退）；目录逐文件回收后只删空目录，不删 Python 环境或引擎。全部成功→移除模型登记并写入忽略台账，返回 `{ok:true,modelRemoved:true,deleted:[...],failed:[],fileCount,totalBytes}`。部分失败（如文件被占用）→返回 200 `{ok:false,modelRemoved:false,deleted:[...],failed:[{path,reason}],...}`，保留登记并更新目录 `manifest` 为剩余文件，解除占用后可重新 plan/delete；完全阻断/token 过期/路径不一致→400 且不删除。文件改动后旧 token 必然被拒绝，需要重新查看清单确认。`confirmName` 仅旧接口兼容，不再作为删除依据。 |
| `POST /api/models/recycle` | `id`、`confirmToken`（新格式）；可选 `confirmPath` | — | 兼容旧路由的别名，语义与 `/api/models/delete` 相同；旧的 `confirmName` 单独校验不再足够。目录型语音模型也可通过 plan + delete 删除。 |
| `POST /api/settings` | 至少 `policy`、`reserve` 或一个语音字段 | `policy`:`ask|queue|force`；`reserve`: number(MiB，≥0)；`voicePolicy`:`auto|always|idle|task`；`voiceIdleMinutes`:0–1440（默认 5）；`voiceTimeoutSeconds`:0.05–3600（默认 120） | 只接受资源调度与语音驻留字段，局部合并并返回新 `config`。旧的 `studio/server/gguf/kintsugi` 路径字段已移除，不再接受/写入为运行时默认。`auto` 请求后按策略驻留（显式加载默认 `always`，否则 `idle`）；`always` 保持；`idle` 空闲超时释放；`task` 任务结束释放。逐模型 `POST /api/models {id,voicePolicy:"inherit"|"auto"|"always"|"idle"|"task"}` 覆盖全局；`locked:true` 禁止自动释放。 |
| `POST /api/unload` | `id`（string） | — | 卸载 ModuHelm 启动的受管实例；外部 HTTP 或非本程序启动的实例→400 “未由本程序启动，无法卸载外部服务”；有活跃任务/API 请求时拒绝并提示等待。 |

新建 GGUF 模型（共享同一引擎）示例：

```powershell
'{"name":"模型一号","path":"C:\\Models\\model-one-Q4_K_M.gguf","engineId":"e_ENGINE_ID"}' | node agent.cjs request /api/models -
'{"name":"模型二号","path":"C:\\Models\\two.gguf","engineId":"e_ENGINE_ID"}' | node agent.cjs request /api/models -
```

返回示例（新建记录的字段；列表状态请再读 `GET /api/state`）：

```json
{"id":"a41e428611f546f3af0aaa86c1271c74","name":"模型一号","origin":"manual","custom":true,"createdAt":1797900000000,"order":0,"caps":["对话"],"source":"file","path":"C:\\Models\\model-one-Q4_K_M.gguf","kind":"chat","format":"GGUF","port":18101,"base":"http://127.0.0.1:18101/v1","need":1026,"ctx":4096,"engineId":"e_38ee9d7aba26441585afaf4f01b6e434","engineIds":["e_38ee9d7aba26441585afaf4f01b6e434"],"updatedAt":1797900000000}
```

更改默认引擎（保留原登记、会话与兼容列表）：

```powershell
'{"id":"a41e428611f546f3af0aaa86c1271c74","engineId":"e_OTHER_LLAMA_ENGINE","engineIds":["e_38ee9d7aba26441585afaf4f01b6e434","e_OTHER_LLAMA_ENGINE"]}' | node agent.cjs request /api/models -
```

登记未知格式（不会获得对话能力）：

```powershell
'{"name":"未知格式文件","path":"C:\\Models\\unknown.bin"}' | node agent.cjs request /api/models -
```

返回 `kind:"unknown"`、`caps:[]`；该模型 `engineNote` 说明“模型格式或用途未知，需要合适的引擎或适配器；不会当作对话模型使用”，为其选不匹配/未知适配器的引擎会 400。

登记外部 HTTP 模型（不需要引擎）：

```powershell
'{"name":"本机模拟端点","base":"http://127.0.0.1:1234/v1","remote":"model-id"}' | node agent.cjs request /api/models -
```

常见错误：`请填写模型名称`、`路径不存在：…`、`填写本机 http://127.0.0.1:端口/v1 和模型 ID`、`引擎「…」适用于 …，与模型用途 … 不匹配`、`引擎「…」的适配器尚未支持`、`引擎「…」当前不可用，请检查路径后重试`。

### 任务、时间线、语音与桌面文件

| 接口 | 必填字段 | 可选字段 | 说明 |
|---|---|---|---|
| `GET /api/jobs`、`GET /api/jobs/{id}` | — | — | 列表/单项进度。活动状态 `queued|waiting|running`，终态 `done|failed|cancelled|interrupted`。失败读 `error.code/message`。受管加载运行期间 `progress` 含 `stage`（启动引擎进程 / 加载模型权重 / 初始化推理槽位 / 校验服务身份）、`elapsed_ms`（实际已用）、`timeout_ms`（本次上限）与 `log`（日志绝对路径）；超时/退出错误消息同时包含实际耗时、所处阶段与日志路径。 |
| `GET /api/jobs/{id}/log` | — | — | 读取任务引擎日志 `{id,path,exists,truncated,text}`；只读取任务记录的日志（必须位于 ModuHelm 数据目录内），`text` 最多返回末尾 16000 字符。加载界面“日志”按钮和失败卡片“日志”入口使用此接口。 |
| `POST /api/jobs` | `kind` | `model`、`session`、`title`、`policy`、任务字段（见下） | 提交任务返回持久化 task（含 id）。`kind`: `chat|load|benchmark|synth|asr|design|reference|audio|timeline`。受管 `chat/load/benchmark` 会校验引擎与资源；HTTP `chat` 需先探测 `online`（`serviceStatus:"match"` 且 `remoteListed:true`），离线时任务失败并给出“重新连接/编辑连接”的可操作错误。 |
| `POST /api/jobs/{id}/cancel` | —（`{}`） | — | 请求取消；等待终态再重试。 |
| `POST /api/jobs/{id}/retry` | —（`{}`） | `policy`、`layers`、`ctx`、`threads`、`batch`、`gpu`、`reserve`、`timeout_s`、`mmap`、`kv`、`flash`、`ubatch`、`parallel`、`cacheK`、`cacheV` | 用同一个任务 id 重跑失败/中断/取消任务；传入的字段覆盖原输入（未传的保持原值）。界面“纯 CPU 重试”传 `layers:0, ctx:2048, policy:"ask"`，仅本次生效，不修改已保存的模型/引擎配置，也不会静默切换以后加载。 |
| `GET/POST /api/timeline` | POST：`timeline` 对象（`lanes`、`marks`、`clips`） | — | 读取/整体保存时间线；保存与导出独立。 |
| `GET /api/voices/{id}`、`GET /api/files/{id}/{name}` | — | — | 试听音色 / 读取输出文件（音频、字幕、文本、worker.log）。 |
| `POST /api/folder/{id}`、`POST /api/reveal`、`POST /api/picker`、`POST /api/ready` | — | — | 桌面辅助：打开任务目录 / 资源管理器定位 / 本地文件选择 / 桌面就绪标记。 |
| `GET /v1/models`、`POST /v1/chat/completions` | chat：`model`、`messages` | OpenAI 风格：`temperature`、`top_p`、`max_tokens`、`presence_penalty`、`stop`、`response_format`、`stream`、`chat_template_kwargs` 等 | `/v1/models` 列出已登记文本模型的稳定 ID。`chat/completions` 代理已加载/受管模型或匹配的外部模型；流式转发 SSE。 |

任务请求样例（每行一个 JSON，路径与 ID 需来自真实 `state`）：

```jsonl
{"kind":"load","model":"MODEL_ID","ctx":4096,"layers":0,"threads":8,"batch":512,"kv":false,"mmap":true}
{"kind":"chat","model":"MODEL_ID","messages":[{"role":"user","content":"你好"}],"max_tokens":512}
{"kind":"benchmark","model":"MODEL_ID"}
{"kind":"audio","file":"C:/Audio/background.wav","title":"背景音"}
{"kind":"timeline","timeline":{"lanes":[0,1,2],"marks":[1.5],"clips":[{"id":"a","lane":2,"start":0,"len":3,"job":"AUDIO_JOB_ID","text":"片头"}]}}
{"kind":"design","model":"TTS_MODEL_ID","name":"旁白","description":"沉稳清晰的青年女声","text":"欢迎收听今天的故事。","seed":1234}
{"kind":"reference","model":"TTS_MODEL_ID","name":"参考音色","file":"C:/Audio/ref.wav","text":"参考原文"}
{"kind":"synth","model":"TTS_MODEL_ID","voice":"VOICE_ID","text":"需要朗读的文字。","format":"wav"}
{"kind":"synth","model":"TTS_MODEL_ID","lines":[{"voice":"A","text":"第一句。"},{"voice":"B","text":"第二句。"}],"gap":350,"format":"flac"}
{"kind":"asr","model":"ASR_MODEL_ID","file":"C:/Audio/example.mp4"}
{"kind":"asr","model":"ASR_MODEL_ID","checkJob":"SYNTH_JOB_ID"}
```

时间线的 `lanes` 中 0 表示人声、1 表示字幕、2 表示背景音。片段 `lane` 是从 0 开始的数组下标。`start`、`len`、`offset` 和 `marks` 使用秒，`rate` 范围 0.5 到 2。音频片段 `job` 须引用已完成的 `audio/synth/reference/design` 任务。导出一次最多 500 个片段。界面不会自动刷新其他客户端写入的时间线，避免并发编辑互相覆盖。

受管加载补充：`load` 请求可选 `timeout_s`（5–900，默认 90），按实际经过时间计时（不是固定轮询次数），超时会释放受管子进程与端口；`progress.elapsed_ms` / `progress.log` 在加载中持续更新。相同配置（包括 `ctx/layers` 等；省略的键会按模型当前建议值补全后比较）的并发或后续加载复用同一个受管实例；不同配置会被拒绝并提示“该实例已按另一配置加载，请先卸载再应用新配置”。已有实例正在加载时，界面显示阶段、已用秒数、日志入口与取消；失败卡片提供重试、改配置、日志和纯 CPU 重试。临时 fake engine 的 C1/C3 自动化见 `tests/load-diagnosis.cjs`。

语音常驻（P1-E）：`synth` / `design` / `asr` 使用已登记语音适配器（`voxcpm` / `qwen3tts` / `qwen3asr`）时走每模型常驻工作进程，本地 stdin/stdout JSON 协议，每请求带独立 `id`。`POST /api/jobs {kind:"load",model,timeout_s}` 显式加载（并默认置为常驻）；`POST /api/unload {id}` 手动卸载该模型的全部语音槽。`GET /api/state` 的语音 `model.voice` 含 `{supported,adapter,kind,policy,locked,timeoutSeconds,idleMinutes,mode:"resident"|"batch"|"none",state:"loading"|"ready"|"running"|"idle"|"unloading"|"released"|"crashed",pid,initCount,initMs,requestIds,explicit,error,instances}`；`ready` 只在真实权重加载完成后出现。相同模型+用途共享进程，`design` 与 `synth` 分开加载；取消只影响指定请求，崩溃会自动清理并由下一次请求重建；显式加载超时/初始化失败返回 `ENGINE_ERROR`（含实际等待秒数）且不残留死进程。不支持常驻的适配器仍按任务批加载。真实适配器验证与假模块隔离测试分别见 `tests/voice-real.cjs`、`tests/voice-persist.cjs`。

RC2 语音预算与绑定（v0.2.3 第二候选）：显式 `load` 与 `synth/design/asr` 任务共用同一决策入口。语音槽键包含登记模型、用途、引擎/适配器、最终权重目录、Python 环境、设备与有效加载配置（`fingerprint`）；`qwen3tts` 的 `design` 与 `synth` 分别解析并加载 VoiceDesign 与 Base 权重。标准目录布局绑定到已选引擎根目录，换绑后只解析新根目录；缺失的所需目录在加载前以可读错误拒绝。`voice.instances[]` 现在含 `engineId`、`weights`、`device`、`dtype`、`fingerprint` 与 `binding`。冷启动按完整 `need` 原子预约，进程就绪/加载完成后释放；已就绪槽的任务只预约增量（默认策略下为完整预算的 5%、最低 64 MiB，属于估算而非实测峰值，诊断中写明 `estimateBasis`）。`/api/jobs/{id}` 新增顶层 `admission`（及 `error.diagnostics` 同结构）：`decision:"cold"|"reuse"`、`outcome:"reserved"|"waiting"|"rejected"`、`reason`、`device`、`availableMiB`、`freeMiB`、`reserveMiB`、`pendingMiB`、`incrementMiB`、`fullNeedMiB` 等。等待中任务可取消并释放；被拒绝不影响常驻进程。新登记的语音目录模型若未显式给 `need`，按旧版实测口径估算（Qwen3-TTS 4250 MiB、VoxCPM2 5650 MiB、Qwen3-ASR 4608 MiB）并标 `needSource:"estimated"`/`needBasis`。仅测试环境变量 `MODUHELM_TEST_GPU_FILE` 用于确定性显存夹具，正常启动不读取。见 `tests/voice-admission.cjs`。

### 受管模型与外部服务的区别

| 维度 | 受管模型（GGUF / 语音目录） | 外部 HTTP 模型 |
|---|---|---|
| 谁启动进程 | ModuHelm 根据已登记引擎（`llama.cpp`/`kintsugi`/语音适配器）启动并监管 | 外部程序（用户、Agent 或其他管理器）；ModuHelm 从不启动、结束或强杀它 |
| 模型登记要素 | `path` + `engineId`（默认引擎）+ 可选 `engineIds`；`source:"file"|"dir"` | `base` + `remote`；`source:"http"`；不需要引擎 |
| 状态 | `online` 表示受管/兼容服务在 `/models` 列出该模型 ID 或旧 kintsugi；`managed:true` 可卸载；`engineAvailable` 表示引擎配置有效 | `serviceStatus` 区分不可达/HTTP 错误/无效响应/空列表/其他模型/match；`online`=`match`；`external:true`、`managed:false`、`loadedKnown:false` |
| GUI 操作 | 加载/卸载/配置/编辑引擎；无可用引擎时显示“选择引擎”并解释原因，不显示可点击却必败的加载按钮 | 在线：`外部服务` + `连接详情`；离线：`重新连接`、`编辑连接`，并明确告知由外部程序启动；不出现“加载”按钮 |
| 移除 / 卸载 | `POST /api/forget` 移除登记保留文件与历史；`POST /api/unload` 卸载权重并结束受管子进程 | `forget` 只移除本机登记，不结束外部服务、不卸载其权重；`unload` 拒绝对外部实例操作 |
| 删除文件 | `POST /api/models/delete-plan` 先列清单（完整规范路径、文件数/容量、共享引用、跳过项/阻断项），`POST /api/models/delete`（旧别名 `/api/models/recycle`）用清单 token + 完整路径确认，经 Windows 回收站删除；单文件/目录均可，共享、占用、清单变化、链接/重解析点、Python 环境/引擎一律阻断 | 不适用；`EXTERNAL` 阻断删除，不会修改外部程序文件 |
| 改名/换引擎/排序 | 保持模型 `id`；会话仍绑定同一 ID；换默认引擎无需重新登记 | 同样保持 `id`；可编辑 `base/remote` 后重新探测 |

### 参数兼容性（GUI 与 HTTP 请求）

- 对 `source:"http"` 模型，桌面参数面板只显示并发送 `temperature`、`top_p`、`presence_penalty`、`max_tokens`、`stop`、`response_format`。不显示、不发送 `top_k`、`min_p`、`repeat_penalty`、`chat_template_kwargs`，并在面板中明确说明。
- 本地 `llama.cpp`/`kintsugi` 引擎可在界面看到 `Top K`、`重复惩罚`、`Min P` 与 `模型思考`（默认 `引擎默认`，不发送思考模板；仅用户明确选择开启/关闭时发送 `chat_template_kwargs.enable_thinking`）。
- `最大输出`（`max_tokens`）在参数面板一级区域，滑块与精确数字输入同步，可输入 1–32768，无全局隐藏的 4096 上限。默认 2048 仍由界面显示。
- 迭代调用 `/v1/chat/completions` 的 Agent 自行负责请求 JSON；代理只透传请求，不会自动把 UI 未显示的字段加进去。不要把 llama.cpp 私有字段盲目发给未确认支持的 HTTP 服务。

### 常见问题排查

- 启动后没有任何模型/引擎是正常的：新用户数据目录为空。用 `GET /api/engines` 查看候选（只提示，不自动登记），或 `POST /api/engines` + `POST /api/models` 显式登记。
- `engineAvailable:false` 时先读 `engineNote`；修好程序路径后 `POST /api/engines {id,...}` 更新，再对模型 `POST /api/models {id,engineId}` 重新选用即可就地生效。
- 旧版数据库升级：只对存在旧配置/任务等使用痕迹的已有数据库做一次迁移；空库/全新库不会生成任何个人路径或模型。迁移事务失败时不会留下半套记录，可安全重试；删除的旧模型不会在重启后复活。
- 迁移/回归测试只应使用 `MODUHELM_HOME` 指向的临时目录；不要针对日常数据库运行写入测试。

## 变更记录（v0.2.3）

- 引擎与模型拆分持久化；新增 `/api/engines`、`/api/engines/forget`、`/api/engines/discover`、`/api/models/order`；`/api/models` 支持创建/更新引擎绑定及目录/未知格式/HTTP 三种来源；`/api/state` 增加引擎、候选、外部服务状态与可操作提示；`/api/settings` 去除旧路径字段。
- `/api/capabilities` 同步真实路由并列出 `POST /api/show`、`POST /api/exit`；`agent.cjs` 新增 `engines`、`show`、`exit` 便捷命令并升级版本号。
- 路径存在但方法错误返回 `405 METHOD_NOT_ALLOWED`。
- P1-D 模型操作：`POST /api/models/delete-plan`、`POST /api/models/delete`（`/api/models/recycle` 为新语义别名）；`POST /api/models` 记录目录归属 `manifest`；`POST /api/forget` 与 `POST /api/engines/forget` 写入忽略台账，显式重新登记可恢复自动发现候选。卸载有活跃任务/API 请求时返回占用清单，`POST /api/unload` 仍拒绝强行卸载；GUI 提供返回、等待完成、取消所选/全部与自动卸载。
- P1-E/F：语音模型可显式加载/卸载并常驻复用；新增逐模型 `voicePolicy`、`locked`、`need`（测试/调度 MiB）字段与全局语音驻留配置；`/api/jobs` 的 `load` 返回真实就绪的语音实例；音频消息使用真实进度播放器，播放/暂停/拖动/时间与插入时间线、打开文件夹按钮保持原动作，轮询重绘不重置播放。

## v0.3.1 additions

- `GET/POST /api/instances`: unified instances (`hosted|partial|connect`) and actions (`load|start|unload|stop|cancel|connect|probe`). External HTTP services are connect-only.
- `GET/POST /api/adapters`: declarative adapter manifest validate/register/update/rollback.
- `GET /api/params/schema`, `POST /api/params/validate`: unified parameter schema v1 with evidence, ranges, reload flags and provenance.
- `GET/POST /api/context/versions`, `POST /api/context/policy`, `POST /api/context/plan`: layered context budgets, rule-fallback summary versions, input/output over-limit error codes.
- `GET /api/sdk`, `GET /api/sdk/schema.json`; see `SDK/START-HERE.md` and run `node SDK/examples/inspect.cjs --check`.
- Chat result `usage`: `prompt_tokens`, `completion_tokens`, `total_tokens`, `cached_tokens`, `uncached_tokens`, `cache_hit_rate`, `reportedBy`; unknown cache stays null, never guessed. Request `max_tokens` omitted when unset (no implicit 2048).

### Generic external adapter protocol (`protocol: "exec"`)

Manifest `command` runs per job, receives one JSON object on stdin (`request`, `kind`, `model`, `engine`) and writes JSON on stdout (`{"ok":true,"result":{"text":"..."}}` or result fields directly). No HTTP port and no OpenAI chat protocol is required; any executable language works. See `SDK/examples/echo-adapter.cjs`. `SDK/moduhelm.mjs` exposes the complete CLI flow: discover / validate / register [--update] / rollback / engine / model / test / integrate / --check.

### Lightweight probe

Registering a declarative engine stores `probe {ok, at, detail, signature}`. `/api/state` marks engines `probeStale` when version/config signature changes; `POST /api/engines/probe {id}` rechecks. Probe is free (path/executable check only); expensive tests remain explicit.

## v0.3.2 additions

### Hosted declarative HTTP adapters and ports

- A `declarative` engine with `protocol:"http"` (or omitted) and hosting `hosted`/`partial` receives a loopback port (18101–18999) when a model is created or saved, **regardless of the model file extension** (`.onnx`, `.safetensors`, `.bin`, etc.). The port and `base:"http://127.0.0.1:<port>/v1"` are written on the model record. `hosting:"connect"` and `protocol:"exec"` engines do not allocate a port.
- Resaving an existing model keeps its current port while it is valid and unused; another model using that port causes reallocation. Updating a model `path` refreshes `source:"file"` and `format` from the new extension.
- `POST /api/instances {id, action:"load"}` for a hosted HTTP adapter without a port fails immediately with a readable error (`…需要本地端口…请编辑并保存模型…`), rather than waiting for the adapter timeout. `.gguf` + `llama.cpp` behavior is unchanged; no `.gguf` hardlink is needed for non-GGUF adapters.

### Stateless exec instances

- `protocol:"exec"` engines are on-demand, not resident. In `GET /api/instances` their row is `state:"ready"`, `ready:true`, `stateless:true`, `managed:false`, `actions:[]`, with no PID. `GET /api/state` models carry the boolean `stateless`; such a model is not reported as `online` and the model dock shows `按需运行` instead of a load/unload button. Chat requests still run directly without a load job.

### Chat usage and non-stream responses

- Manifest optional boolean `"stream"` (default `true`) controls the request body for declarative HTTP chat. `"stream": true` sends `stream_options:{"include_usage":true}` unless already present; `"stream": false` sends non-streaming chat. Streaming SSE adapters should put `usage` (and optionally `timings`) in the final chunk before `[DONE]`; the chunk may have an empty/final `choices` delta. ModuHelm aggregates normalized result usage from the final chunk.
- A non-`text/event-stream` response body is parsed as a normal OpenAI `chat.completion` JSON object (`choices[0].message.content`, optional `reasoning_content`/`reasoning`, optional `usage`/`timings`) and produces the same job result shape as SSE. For non-stream responses `result.first_ms` is the measured wall time and `result.tokens_s` uses `timings.predicted_per_second` when present, otherwise completion tokens / wall seconds.
- Normalized `result.usage`: `reportedBy` (`engine-usage` or `engine-timings` or `unavailable`), `prompt_tokens`, `completion_tokens`, `total_tokens`, `cached_tokens`, `uncached_tokens`, `cache_hit_rate`, `completion_estimated`. Unknown values stay `null` (never guessed as zero). `result.tokens` mirrors completion tokens when available.

### Idempotent model registration and declared parameters

- `POST /api/models` accepts optional string `externalKey`. A repeat request carrying the same `externalKey` **without `id`** updates the existing record and keeps its original `id` (session bindings stay valid), rather than creating a duplicate. A different model attempting to claim an existing key is rejected. Requests without `externalKey` keep the previous create/update behavior.
- `/api/params/schema` merges adapter and engine manifest declarations: the same key in both is one row where the engine manifest overrides the adapter (`source:"engine"|"adapter"`, `declaredBy` = owning record id, default `evidence:"engine-declared"`). Built-in schema keys (for example `temperature`) are never shadowed by declarations.

### UI information cards

- Clicking the compact composer entries `会话统计` / `Token 用量` / `上下文管理` opens an anchored dark card (not a dock panel directly). Cards close on outside click, Escape, or clicking the same entry again. Each card's `移到独立窗口` button (`ExternalLink` icon, tooltip/aria-label) closes the card and opens the session-bound panel in an independent window; it can be re-docked (`重新停靠`) or closed there. Existing stats/tokens/context dock panels and their context policy/summary actions remain available.

### Attached viewer lifecycle and core-loss recovery (v0.3.2 follow-up)

- When a GUI is attached to an existing `--serve` core, the viewer now supervises that core. If the core process disappears unexpectedly, the viewer starts a replacement headless core with the same `MODUHELM_HOME` and port, then reloads its main and `child_*` windows. The recovered core keeps the same token/job database and marks jobs that were running in the lost core as `interrupted` (never silently completed).
- An intentional `POST /api/exit` writes an exit-intent marker before the core stops; the attached viewer closes itself and does **not** restart the core. A fresh core start clears that marker.
- Normal double-click launch remains a single-process core+viewer; the supervisor only applies to the attached-viewer path. A core that is alive but hung without releasing its port is not force-killed or recovered. Recovery reloads the frontend, so unsent input in the old page may be lost. See `tests/background-recovery.cjs`.

## v0.3.3 additions

### Single interactive viewer

- One interactive viewer is allowed per `MODUHELM_HOME` + `MODUHELM_PORT` (named mutex). A second normal launch no longer creates a second core or viewer. It waits briefly for the existing viewer's loopback `viewer-window.json` endpoint, calls `POST /api/window {"action":"activate"}` through that authenticated endpoint, then exits with code 0. The existing page is not reloaded; its unsent draft and panels stay intact.
- `activate` shows the main window, unminimizes it and asks Windows to bring it to the foreground (`AllowSetForegroundWindow` is called by the secondary process first, then `ShowWindow`/`SetForegroundWindow`/`SetFocus` in the owner process). Hidden-to-tray and minimized windows are supported. `state` reports the owner `pid` plus `visible`, `focused`, `minimized` and OS `foreground` (inspection is read-only; it does not activate anything).
- A headless `--serve` core does not take the interactive lock, so a first desktop launch still attaches to it. A second launch while that attached viewer exists reuses the same viewer. An expired `viewer-window.json` / absent viewer falls back to the normal attach path. `--serve` and `--background` process modes keep their previous behavior.
- Real WebView2 evidence: `tests/single-instance.cjs` covers both the normal core+viewer and the attached-to-headless-core cases (hidden-to-tray return shows the same PID/endpoint/draft, OS foreground/focus observed, second process exit 0, no second window). Browser UI evidence for the composer layout is in `tests/chatbox.cjs`.

## v0.3.4 UI follow-up

- `GET /api/state` / `/api/sdk` / Agent `serverInfo` now report version `0.3.4`; no API shape or job semantics changed in this follow-up (read-only UI/theme corrections).
- The composer and its telemetry/info cards now resolve their translucent colours from the active theme (`--ch-*` variables generated per `--pN` palette in `ui/desk/palette.cjs`), so 云白/暖砂 render light surfaces instead of fixed dark slate; all six themes were switched through the real settings window and contrast-checked by `tests/theme-chatbox.cjs`.
- The model selector is back in the session panel toolbar (v0.3.2 placement) beside load/unload/reconnect/connect controls; there is no model selector inside the composer. The composer retains `+`, the mode button with real icon/chevron, send/stop, and telemetry below.
- The chat-mode 性能测试 entry moved from the composer subtext to the final `.paramsPerf` block of the parameter panel and still opens the real benchmark tool window. Other modes' quick links remain. When no quick link exists the composer omits the subtext and settles lower. See `tests/chatbox.cjs`.

## v0.4.0 Harness

Harness is a persistent, permission-checked tool loop behind the existing chat session. It is independent of ordinary chat jobs: plain chat never executes tools; `ask`/`plan` are forced to the read-only ceiling; `agent` and `preset` may use the explicitly granted session permission. State is stored in the existing local SQLite records (buckets `harness_runs`, `harness_approvals`, `harness_sessions`, `harness_presets`, `harness_memory`); no daily data migration is needed.

### Runs and events

| Method | Path | Purpose |
|---|---|---|
| POST | `/api/harness/runs` | Start a run. Body: `session`, `model` (chat model id), `mode` (`ask`/`plan`/`agent`/`preset`), `prompt` or `messages`, `permission` (see below), optional `preset`, `max_turns`, `max_tool_calls`, `max_tokens_total`, `title`. Returns the persisted run including `id` and initial state. |
| GET | `/api/harness/runs` | List persisted runs (optional `?session=<id>`). |
| GET | `/api/harness/runs/{id}` | Read run state, steps, messages, partial output, result, error, pending approval, inbox, usage/context metadata. |
| GET | `/api/harness/runs/{id}/events?after=<seq>` | Ordered events with `seq > after`, plus `lastSeq` and current state; reconnect and dedupe by `seq`. |
| POST | `/api/harness/runs/{id}/cancel` | Request stop. Model request/tool cancellation is observed by the worker; partial output is retained and remaining queue is paused. Returns `{ok,run}`. |
| POST | `/api/harness/runs/{id}/messages` | Add intervention: `{kind:"steer"|"queue", text}`. `steer` is delivered before the next safe model call, `queue` waits for the current user task to finish; both get `id`, `state` (`pending`/`delivered`/`paused`). |
| POST | `/api/harness/runs/{id}/inbox` | Manage pending inbox: `{action:"edit", itemId, text}`, `{action:"move", itemId, direction:"up"|"down"}`, `{action:"remove", itemId}`. Returns updated run. |
| POST | `/api/harness/runs/{id}/resume` | Resume a `paused` run after a budget decision; for `interrupted` runs pass `{confirm_unknown:true}` only after the user has verified unknown side effects. Cancelled runs cannot be resumed. |

Run states: `queued`, `running`, `waiting_resource`, `waiting_approval`, `cancelling`, `cancelled`, `done`, `failed`, `paused`, `interrupted`. Steps keep `type` (`model`/`tool`), `name`, `title`, `status`, `args`, `output`/`diff`, `reasoning`, `toolCallId`, `started`/`ended`/`durationMs`. Model tool-call results are appended with matching `role:"tool"` and `tool_call_id`; malformed JSON, denied permissions, unknown tools and rejected approvals become tool error results for the next model turn and never execute.

### Permission object

```json
{
  "mode": "read",
  "directories": ["C:\\work\\project"],
  "custom": {"read": true, "write": false, "terminal": false, "models": false, "external": false}
}
```

- `read` (default): read-only tools. `directory`: reads/writes only inside canonical explicitly authorized directories (symlink/relative escape and junction targets are checked); terminal and model calls still need approval in this mode. `full`: first-wave tools allowed only after explicit selection. `custom`: per-capability flags; unknown/unset capabilities default off.
- `ask` and `plan` force `mode:"read"`. A preset can only lower permission (mode rank and custom flags are intersected with the explicitly requested session permission); an omitted permission is read-only, never the preset's grant. Imported presets saved through the UI are additionally forced to the read-only cap.
- `run_terminal` is not sandboxed by its working directory: it requires approval (`allow_once` / `allow_session` scope `terminal` / `deny`) under directory/custom permission; `transcribe_file` uses approval scope `model:transcribe` unless fully permitted. Workspace/cwd is set to the first authorized directory when present.

### Approvals

- `GET /api/harness/approvals` (optional `?state=pending`) and `GET /api/harness/approvals/{id}` inspect persisted approvals.
- `POST /api/harness/approvals/{id}` with `{decision:"allow_once"|"allow_session"|"deny"}`. Only a pending approval whose run is `waiting_approval` can be decided. `allow_session` persists a scope grant for that session; `deny` returns a denial tool result to the model so the conversation can continue.
- The UI also exposes this inline in the current session; external callers can poll `runs/{id}` for `state:"waiting_approval"` and `pendingApproval`.

### Presets, tools, config, memory

- `GET /api/harness/tools` returns OpenAI-style tool definitions plus `builtins`. `GET /api/harness/presets` lists built-ins (`builtin-general`, `builtin-subtitle`, `builtin-survey`) and local presets. `POST /api/harness/presets` saves `{action:"save", id?, name, description, role, system, model, tools, permission}`, or deletes with `{action:"delete", id}` (built-in presets cannot be deleted). A preset's `tools` array is an upper bound; empty means no extra restriction beyond the run permission.
- `GET /api/harness/config?session=<id>` / `POST /api/harness/config` persists selected session mode/permission/grants used by the desktop UI. Grants are scoped and do not turn into global grants.
- Memory: `GET /api/harness/memory` (optional `scope`/`owner` filters) lists `{id, scope, owner, text, enabled, source, updated}`; `POST /api/harness/memory` accepts `{action:"save", id?, scope:"session"|"directory"|"global", owner, text, enabled, source}` or `{action:"delete", id}`. `session` owner is the session id; `directory` owner must be an existing directory and is canonicalized; `global` ignores owner.
- At run creation, only enabled memories matching the session (session scope), explicitly authorized canonical roots (directory scope), or global scope are injected once into that run's system messages with a non-instruction warning and bounded budget. Automatic memory capture is disabled; tool outputs are never written as memory implicitly. Deleted/disabled memories stop injecting in future runs; historical run messages remain historical evidence.

### Limits and non-goals in v0.4.0

- Tool budget/loop/failure guards persist counters and expose `paused` for user continuation; there is no autonomous retry of unknown side effects after restart.
- Summary generation/edit/restore, historical image budgets/original exclusion, fine-grained capability probing/compat modes, external tool registration fixtures, Dockview-docked auxiliary panels and multi-instance/sub-agent/MCP network extensions are not finished in this release (see report).
- Examples for external callers: `node agent.cjs request /api/harness/runs body.json` (and `mcp` exposes `harness_start`, `harness_get`, `harness_events`, `harness_stop`, `harness_resume`, `harness_approve`, `harness_inbox`).

## v0.4.1 Agent 会话与上下文预算

### Session/timeline and internal jobs

- `POST /api/harness/runs` now creates internal chat jobs with `input.internal:true`, `input.agentRun:<run id>`, `input.session:<real conversation id>` and title `Agent · …`. These jobs are diagnostics only; `GET /api/jobs` still lists them, but the desktop `reconcile` and session projections never turn them or legacy `Harness · …` jobs into conversation rows. `input.messages` remains the full raw request; only `input.context.messages` is the trimmed list sent upstream.
- A started conversation has a fixed mode. Runs on an existing `harness_sessions` record must match `fixedMode`; the UI shows a read-only `.harnessModeFixed` label after the first message, and creating a different mode requires a new session (the Plan "按计划执行" action opens a new Agent session).
- Ordinary local messages and persisted runs are displayed chronologically (`created` order); tool calls/results stay inside collapsible tool steps, not user bubbles. The three `insightChip` entries appear only for chat sessions with real replies and usage/context data; Agent modes render none.
- User-visible legacy `Harness · …`/`job-…` rows are first copied into browser local storage key `ModuHelm-legacy-harness-backup` (metadata plus visible q/r excerpts) and then removed from visible history. Raw job records are never deleted by this cleanup.

### Context admission plan

Every `kind:"chat"` job (including each Harness model step) is run through `context::prepare` before scheduling unless the internal diagnostic caller explicitly sets `contextPreview:true`. `job.context` (and, for Harness, `run.context`) has:

- `capacity`, `capacitySource` (`manual|engine-declared|unknown`), `reserveOutput`, `reserveExplicit`, `safetyMargin`, `autoRules`, `policy`.
- `profile: {family, source}` for Qwen/Llama/llama.cpp/GPT/DeepSeek/generic detection. Default reserve is `min(4096, max(128, floor(capacity/8)))` for normal windows (small windows scale down), capped at capacity/4; safety margin is 1% for capacity>=2048. `reserveOutput` affects only budget unless the caller supplied `max_tokens` (never injected automatically).
- `before` / `after` estimate objects: `system, template, tools, history, current, attachments, input, attachmentTokensKnown, estimated`. `beforeTokens`/`afterTokens` are total estimates; `trimmed`, `removedTurns`, `shortenedToolOutputs`, `offloadedImages`, `imageAdjusted`, `versionId`, `summarySource`, `messagesStored`, `beforeMessageCount`, `afterMessageCount` when relevant.
- `imageBudget: {known, formula, source, maxImageTokens, manualLimit, count, knownCount, unknownCount, resized, images:[{beforeTokens, afterTokens, budget, beforeSize:[w,h], afterSize:[w,h], resized}], note}`. Unknown images contribute zero numeric tokens and never a made-up constant; `known:false` + `note` is explicit. Non-PNG or unsupported images are left unchanged.
- Unknown capacity => no proactive truncation. `policy:"off"` or `autoRules:false` with over-budget input returns a failed job with `CONTEXT_INPUT_TOO_LONG`/`CONTEXT_OUTPUT_RESERVE_TOO_LARGE` and makes no upstream call.
- S1 when over budget: older image items (before the last user message) are replaced by a text reference only in the outgoing copy; old `role:"tool"` content over 1600 chars is head/tail pruned (800/400 chars) with a note that raw content stays in local task records. If that suffices, `summarySource` is `tool-output-prune` or `old-image-offload`; no summary model call.
- S0: if still over, oldest whole turn groups are removed (preserving leading system messages and the latest turn) and an editable `context_versions` summary is saved (`source:"rule"`, active). An active saved `source:"ai"|"manual"|"manual-edit"` summary for the session is preferred over the rule fallback (`summarySource:"ai-summary"`/`source`+`-summary`), and its id becomes `versionId`.

`POST /api/context/policy` now also accepts `autoRules` (boolean) and `imageTokenLimit` (integer, >=64, advisory cap for images without a formula). `vision` is accepted as a model/session context object, e.g.:

```json
{"known":true,"formula":"tile","baseTokens":85,"tileSize":512,"tokensPerTile":170,"maxImageTokens":4096}
```

When `known:true, formula:"tile"`, PNG data URLs are decoded, scaled with nearest-neighbor (aspect ratio preserved) until the tile formula fits the remaining image budget, and re-encoded as PNG data URLs only in the outgoing copy; original job input and local attachment bytes stay intact. Built-in family vision profiles are estimates for Qwen-VL/vision/omni, GPT-4o/4.1/4.5/o-series and DeepSeek-VL style names; text-only or unknown families do not claim vision support.

`POST /api/context/summarize` body `{session, model, allowCloud?, maxSummaryTokens?}` explicitly calls that chat model (internal job, title `上下文摘要`, `contextPreview:true`, `max_tokens` default 700/clamped 128..2048) on older raw history only; the latest user turn is not sent to the summarizer. It saves an active `source:"ai"` `context_versions` record with `summarizer`, `summarizerName`, `jobId`, returns `{version, jobId}`, and never runs automatically from `prepare`. `cloud:true` models require `allowCloud:true`. The desktop context panel has `AI 摘要`, `自动裁剪：开关`, `图片上限`, and editable/restorable version actions.

### Provider overflow

Non-success provider responses whose text mentions context window/length now become `error.code:"CONTEXT_OVERFLOW"`, a readable message with parsed capacity/prompt tokens where available, `retryable:false`, and `details.raw` preserving the original text/JSON excerpt. The run is `failed`, no automatic retry is sent, and the UI renders `.ctxError` with capacity/input/reserve and action buttons plus a collapsed raw-error detail.

### Limits in v0.4.1

- S2 auto-ask/remembered-choice policy and a full separate summarizer management UI are still not complete: AI summary is an explicit action, with model id entry remembered in `S.summaryModel`; the failure card offers an `AI 摘要` button. Automatic rule trimming (S0/S1) runs by default and can be turned off.
- Real tokenizer accounts are still estimates (not an engine tokenizer); unknown image token counts are intentionally not guaranteed. Only PNG data URLs are auto-resized. Existing v0.4.0 limits for tools/approvals/presets/memory remain.

## v0.4.2 input, queue, sandbox and Basalt behavior

### Modes and run inputs

- `POST /api/harness/runs`: `mode` accepts only `"agent"` or `"preset"`; legacy `"ask"`/`"plan"` are rejected with the readable error `Harness 运行模式只能是 agent 或 preset`. UI chat is still an `agent` run without tool calls. Historical plan/ask data is not deleted.
- Permission mode remains `read|directory|full|custom` (plus the existing workspace/directories shape). New Agent/preset sessions default to directory permission bound to their own workspace; presets retain the existing imported cap of `read`.
- `max_tokens` is optional on a run. When supplied it is stored on the run and forwarded to each model call; when absent no default is added. `OUTPUT_LENGTH` runs pause with `result.truncated:true` and the partial text preserved. `POST /api/harness/runs/:id/resume` continues the same run with +4096 budget (cap 262144) plus an explicit continuation user message; it never auto-retries.
- Inbox attachments may include text files (bounded) and images; the follow-up model request receives their real content. Steering is delivered before the next safe boundary; queued items run as later turns of the same run.

### Windows terminal sandbox (partial write boundary)

- Under `permission.mode:"directory"` or `custom` with terminal enabled, `run_terminal` normally executes in the restricted-token sandbox without per-command approval. The tool output includes `sandbox:"restricted-token-write-acl"`, `network:"not-isolated"` and (on real denial) `sandboxDenied:true`, `error.code:"SANDBOX_DENIED"`, `error.escalate_to:"full"`.
- The boundary is **write-only**: reads are not confined and network is not isolated. Do not present it as AppContainer or network approval. Writing outside the session workspace/private sandbox temp is denied by Windows ACL/restricted-token checks and recorded in the run's `sandboxDenials`.
- To request escalation the model must retry the **same command/cwd** with `escalate_to:"full"` and a non-empty `reason`. The core verifies a real prior sandbox denial for that command before opening `POST /api/harness/approvals/:id` UI/API options `allow_once` / `allow_session` / `deny`. Scope is `terminal:full:<lowercased command prefix>`; `allow_session` only grants that exact scope inside that session (conservative same tool + full target + same first program/command token). Any other prefix or session re-asks; deny performs no write.
- When approved for one command, the direct (non-sandbox) retry runs only with the approved scope; it is not reused to silently widen other commands. Job cancellation terminates the process tree.

### Basalt `max-context` and model state

- Basalt hosted/declarative engines may use `--config <path>` to a `basalt_config.json` with `models:[{alias, model, "max-context", ...}]`. `GET /api/state` models include `basaltContext` (actual config value) and `basaltContextSource:"basalt_config.json max-context"`; when the managed instance is online `contextWindow` comes from its real load `activeOptions.ctx` and drives the context budget. The load UI's “上下文长度” defaults from `basaltContext`.
- A load/chat request carrying `ctx` (512–262144) applies that value to the matching Basalt config entry (alias first, then normalized model path). First mutation creates `<config>.moduhelm.bak`; other fields are preserved. Changing an already-loaded instance's `ctx` is rejected by the normal compatibility check with “请先卸载再应用新配置”; reload applies it. State `contextWindow` / budget capacity then reflect the reloaded window. Requests outside 512–262144 fail without modifying config.
- Loading/unloading UI: `loadingJob` active shows “正在加载…” with dot off; terminal job completion triggers immediate state refresh; unload transition shows “正在卸载…” until `/api/unload` returns and state refreshes. Top model button `title` carries `已加载` / `未加载`.
