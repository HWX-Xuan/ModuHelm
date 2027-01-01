# Harness Provider v1

> **trustNative · 无沙箱 · 等同本机用户权限（摘要仅防篡改，不拦截恶意行为）**。可在设置中选择「登记原生程序」，用登记请求 JSON 核对目标后确认。管理 API 调用者必须先取得用户授权。

管理端向 `POST /api/harness/providers` 发出 list、register、bind、disable。register 需要 provider（见 [Schema](../../schema/harness-provider.v1.json)）、本机 executable 和 script 绝对路径及 trustNative=true。更新指定 previous 旧代次。原生程序拥有本机用户权限，注册前须独立核实来源。bind 提交 session、id、generation。恢复官方使用 official-harness。独立实现停用后需要手动重绑，避免静默改变执行器。

每个转换启动一次受管进程，从标准输入读取一个 JSON 对象，在标准输出返回一个 JSON 对象，最多 64 KiB，30 秒超时。请求提供 major=1、run、phase、prompt、text 和 checkpoint。响应原样带回 major 和 run，并提供 action。

| phase | 可接受的 action |
| --- | --- |
| start | approve，请求宿主本次审批 |
| approved | model，调用已绑定模型 |
| result | finish 返回 text，或 pause 保存非空 checkpoint |
| resume | finish，读取检查点和已有模型输出，不重复模型调用 |

此版本只支持单次宿主模型调用。参考实现收到 prompt 为 checkpoint 时暂停。通过原有 harness/runs 创建、查询、取消或恢复。审批使用 harness/approvals/{id}，传 run 和 allow_once 或 deny 决定。查询运行的 recovery 为 checkpoint、review-required 或 unavailable。外部进程中断不允许自动重放，取消受管进程无法撤回已发生的外部副作用。
