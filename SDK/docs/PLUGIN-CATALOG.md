# 插件目录与分发协议 v1

以下地址是维护者约定的源模板，不代表已上线。本地构建、测试和打包均不访问这两个地址。

- official 为 https://raw.githubusercontent.com/HWX-Xuan/ModuHelm-Plugins/main/registry.json
- mirror 为 https://cdn.jsdelivr.net/gh/HWX-Xuan/ModuHelm-Plugins@main/registry.json

客户端只在显式请求时拉取。索引、bundle、update 均为无 BOM 的 UTF-8 JSON。公网仅接受无用户信息、无查询参数和片段的 HTTPS，禁止重定向。不依赖外部包管理器或安装期脚本。使用 Windows 静态 HTTPS 代理和 bypass，未启用 PAC/WPAD。地址字面量先检查公网范围。系统代理路径依赖代理解析和访问控制。直连路径检查域名解析结果，允许公网地址及 TUN 使用的 198.18.0.0/15 映射地址。请求 20 秒超时。下载中断、来源不可达或校验失败均不执行安装。

## 发布仓库示例

```text
registry.json
context-insights/
  2.1.0.bundle.json
  update.json
jiqimao-widget/
  2.0.0.bundle.json
  update.json
```

目录 v1 最多 1 MiB、512 条。id 符合清单规则且不可重复，mh- 为保留前缀。示例版本和摘要仅为占位，发布前须按实际文件生成。官方和镜像条目必须提供下载文件原始字节的 SHA-256，64 位小写十六进制。自定义索引缺失摘要时省略该字段，并显示未验证。索引不能代替发布者签名。

```json
{
  "schemaVersion": 1,
  "plugins": [
    {
      "id": "context-insights",
      "name": "上下文洞察",
      "version": "2.1.0",
      "publisher": "ModuHelm",
      "description": "查看当前会话与授权工作区的用量",
      "bundleUrl": "https://raw.githubusercontent.com/HWX-Xuan/ModuHelm-Plugins/main/context-insights/2.1.0.bundle.json",
      "sha256": "<对最终下载字节计算 SHA-256>",
      "updateUrl": "https://raw.githubusercontent.com/HWX-Xuan/ModuHelm-Plugins/main/context-insights/update.json"
    }
  ]
}
```

### 单插件 .bundle.json

文件键相对于插件根目录，路径使用 /。manifest 对应 plugin.json，files 不重复包含 plugin.json。文本直接用字符串，二进制用 {base64}。单次下载最多 16 MiB，内容仍执行现有 SDK 限制。最小有效示例为

```json
{
  "manifest": {
    "schemaVersion": 2,
    "id": "hello-catalog",
    "name": "目录示例",
    "version": "1.0.0",
    "permissions": [],
    "contributions": {"web": "index.html"}
  },
  "files": {"index.html": "<!doctype html><p>Hello</p>"}
}
```

### 单插件 update.json

```json
{
  "notes": "更新说明",
  "bundle": {
    "manifest": {
      "schemaVersion": 2,
      "id": "hello-catalog",
      "name": "目录示例",
      "version": "1.0.1",
      "permissions": [],
      "contributions": {"web": "index.html"}
    },
    "files": {"index.html": "<!doctype html><p>Hello again</p>"}
  }
}
```

更新 feed 内嵌完整 bundle。也接受直接返回裸 bundle，缺 updateUrl 时复用 bundleUrl。固定版本文件请务必另设 updateUrl。镜像索引中的官方仓库 raw 包地址会映射至对应版本的 jsDelivr，仍校验原始字节 SHA-256。独立更新地址、其他仓库、直链和已安装来源保持原样，失败不自动换源。

### 离线生成

先在隔离开发环境用 plugin_validate({directory}) 校验。按相同目录生成包，确保二进制以 base64 编码，调用 /api/plugin-dev/validate 传 {bundle} 二次验证。写出最终 JSON 后用 PowerShell 计算原始字节摘要。

```powershell
(Get-FileHash -LiteralPath .\context-insights\2.1.0.bundle.json -Algorithm SHA256).Hash.ToLowerInvariant()
```

检查版本目录、清单、索引 ID 和版本一致，禁用发布仓库对 bundle 的自动换行转换。先准备版本包，再准备 update.json，最后生成索引。SDK/examples 下两个示例均由用户确认后安装，首启不自动登记。

## 管理接口

均为 POST /api/plugins，携带 Bearer 和 X-ModuHelm-Management。失败沿用 HTTP 400 的 error.code=PLUGIN_ERROR 与 error.message，清单校验可含 error.errors。无身份 401，缺管理权限 403。

| action | 请求内容 | 结果 |
|---|---|---|
| catalog.sources | 无 | {selected,sources}，sources 为 sourceId 到 URL 的映射 |
| catalog.set | sourceId，可选 url | 选择现有来源或新增、替换并选中自定义只读源，最多 32 个。保留两个内置 ID |
| catalog.list | sourceId? | {sourceId,registryUrl,offline:false,plugins}。网络失败返回 offline:true、code:CATALOG_OFFLINE、message，默认模板附两个 offline 占位条目 |
| remote.preview | input，sourceId?，sha256? | 原 preview 字段加 previewId、expires。网络包还返回 origin、sha256、verified |
| remote.cancel | previewId | {ok:true} |
| remote.install | previewId、digest、confirm:true | 安装同一预览并返回插件管理记录，初始禁用、未信任 |

input 接受插件 ID、owner/repo、owner/repo@ref、https://github.com/owner/repo、HTTPS 直链或 Windows 本地绝对目录。GitHub 映射到 raw.githubusercontent.com/{owner}/{repo}/{ref}/plugin.bundle.json，默认 main，ref 为单段字母数字、点、下划线或连字符。本地目录复用 develop，确认时重新读目录并比较摘要。

预览保存在进程内，10 分钟有效，最多 16 份、合计约 48 MiB。首次网络安装使用缓存快照，网络更新会复读并比较下载字节摘要。列表点击安装时一并传 sourceId 和已展示的 sha256，切换镜像时保留原预期摘要。verified 仅表示预期文件摘要匹配。安装后根据用户明确选择依次 trust、grant、enable。授权与启用均独立，不可因 publisher 字符串或官方来源自动勾选。隐私权限使用 workspace.grant。Agent 的 full 本地直装和 directory/custom 提案策略保持原样。

origin.kind 为 registry、github 或 url，origin.url 指向更新端。registry 另外记录 sourceId、registryUrl、bundleUrl、updateUrl。source 保持 thirdParty 以复用既有更新机制，官方目录徽章取自宿主认可的目录条目，不能相信自报 publisher 或 origin.kind。update.check 读取当前已绑定来源，update.apply 传 currentDigest、digest、downloadSha256，按需加 confirm=true。同一受信公钥只继承仍在请求范围内的有效授权，新增权限与数据格式变化先确认。其他发布者或缺签仅可手动更新并清权，验签失败拒绝。回滚停用并清空执行授权。详见[来源更新](LIFECYCLE.md#来源更新)。重新选择目录不会偷偷改变已有更新来源。

隔离测试设置 MODUHELM_PLUGIN_TEST_LOOPBACK=1，MODUHELM_PLUGIN_REGISTRY 和 MODUHELM_PLUGIN_MIRROR 可覆盖为 HTTP 127.0.0.1 或 [::1]。这个开关仅影响插件下载器，测试中所有公网下载在 DNS 前拒绝。正常运行不要设置。tests/remote.cjs 自动提供这些设置。
