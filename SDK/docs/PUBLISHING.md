# 离线发布与更新

[English](PUBLISHING.en.md) · [包格式](../schema/bundle.v2.json) · [清单](../schema/plugin.v2.json) · [目录](PLUGIN-CATALOG.md)

## 发布者操作

在离线、加密、只有发布者可访问的工作目录运行 Node.js 22 或以上版本。下列路径相对此目录，SDK、源文件和输出目录相互分离，输出名必须尚不存在。命令不安装依赖、不执行插件、不连接商店。

```sh
node SDK/publisher.cjs keygen private.pem public.pem
node SDK/publisher.cjs pack my-plugin plain.json
node SDK/publisher.cjs validate plain.json
node SDK/publisher.cjs sign plain.json private.pem plugin.bundle.json
node SDK/publisher.cjs verify plugin.bundle.json
```

只在首次生成密钥时执行 keygen。私钥为未加密 PKCS#8，须在受控离线介质中保管和备份，严禁放入代码库、插件源目录、制品、日志或聊天。公钥为 SPKI。通过独立可信渠道公布并核对指纹。verify 最后可传预期的完整小写指纹，不传时只能验证包自带公钥与签名是否匹配。开发目录可将 sign 的第四个参数设为 my-plugin/plugin.signature.json，签名旁文件和 plugin.json 不作为资源打包。修改后重新打包签名。

发布前使用隔离 Core 做 plugin-dev/validate 和安装预览，验证设置、运行与回退。CLI 基础校验不覆盖全部宿主语义。审核源目录，不放密钥、链接或无关文件。仅分发签名包、公钥、说明和目录索引。对最终下载文件计算 SHA-256，更新目录的版本和 sha256 后再由发布者发布。分发包、下载外部资源、安装运行环境及授予执行权限分别确认，签名不覆盖外部下载和运行时。

## 签名契约 ed25519-v1

顶层仅有 manifest、files 和可选 signature。签名对象仅含 format（固定 ed25519-v1）、publicKey（32 字节原始公钥）、value（64 字节签名），二进制用标准带填充 Base64。指纹为原始公钥的 SHA-256 小写十六进制。签名输入为 ASCII `ModuHelm/plugin/Ed25519/v1`、一个零字节，再拼接下列值的规范编码。

```text
[fingerprint, manifest, [[path, encoding, decodedLength, sha256], ...]]
```

插件版本必须为 `A.B.C`，三段均为非空 ASCII 十进制数字，含点总长不超过 32。按段数值比较，前导零不提高版本。不支持预发布或构建后缀（INVALID_PLUGIN_VERSION）。签名针对解析后的 JSON 值，允许有限小数和指数表示，按 binary64 舍入（含下溢归零），不保留十进制拼写。超范围数拒绝，精确十进制标识请在允许字符串的字段用字符串表示。

完整清单包含插件 ID、三段版本、权限、贡献和可选数据声明。文件表按路径 UTF-8 字节升序，不做 Unicode 折叠，encoding 为 utf8 或 base64，长度和小写 SHA-256 针对解码后字节。对象键同样排序，数组保持顺序。类型标签为单个 ASCII 字节。n、t、f 表示空、真、假。常规 JSON 整数与非整数浮点使用 d 后跟大端 IEEE 754 binary64，显式整数值浮点（如 `1.0`、`-0.0`）使用独立标签 r 后跟原样大端 IEEE 754 binary64（不将 `-0.0` 归零），以区分 `1` 与 `1.0`；绝对值均不超过 9007199254740991（`SDK/publisher.cjs` 输出标准 `JSON.stringify` 格式，仅产出常规整数与非整数浮点，与宿主 `d` 编码逐字节一致）。s 后跟 UTF-8 长度和内容。a 后跟元素数再依次编码元素。o 后跟键数再依次编码字符串键和值。所有长度和计数为大端 u32。重名键、未知封套字段或坏签名拒绝。宿主 digest 另对解析后的整包序列化计算，客户端原样回传。

## 管理端流程

1. 本地包用 preview，网络和目录索引用 remote.preview，开发目录用 preview 加 directory。首次安装只保存已核对快照。验签通过后，在扩展中心「来源与更新」核对完整指纹。管理端 publisher.trust 传 id、digest、fingerprint、trusted=true、confirm=true，仅对当前插件固定公钥。撤销用 trusted=false。单独用 trust、grant、workspace.grant、enable 管理执行。目录标记和下载地址均无授信能力。
2. 对已绑定更新端或开发目录用 update.check。审查 requested、granted、added、removed、data、publisher 与当前版本。granted 包含至少一个工作区仍授予的权限种类，明细用 workspace.permissions 查询。更新端用 update.apply 回传 id、currentDigest、digest、downloadSha256。开发目录省略下载摘要。直接本地 update 同时传 bundle。remote.install 更新回传一次性 previewId、digest、confirm=true。应用前复读可变来源，变更则重新预览。
3. 已核实同钥且权限没有增加、数据格式未变时可直接应用。其余需 confirm=true，拒绝则不提交。签名缺失、换钥或未核实时只允许手动更新，停用并清空原执行授权。同钥仅继承仍有效且仍被请求的授权。签名版本必须高于当前版本及该安装历次验签应用的最高版本，回滚不降低上限。卸载结束该安装历史，重装须重新核实。
4. 数据格式变化在清单声明 `"dataSchema":{"version":"2","rollbackSafe":true}`。版本为 1 至 9 位数字字符串。变化时必须确认，无法安全回退则阻止替换。声明由作者负责，宿主不运行迁移脚本或恢复数据库内容。
5. SQLite 单行原子保存新快照与上版。pendingActivation 期间需完成首次运行。管理端可用 activation.result 回传 id、digest 和 ok。失败、手动 rollback 或验证前重启恢复旧版，停用并清空执行信任和授权，保留独立数据、设置和产物。updateState 区分 active、rolledBack、recovered。应用后回读 get。启动检查不覆盖后续业务错误和所有外部副作用。
