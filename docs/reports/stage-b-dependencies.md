# Stage B · 第三方依赖说明

Windows 主程序通过 ed25519-dalek 2.2.0（关闭默认特性）做 Ed25519 严格验签。所有来源均为 crates.io。锁文件新增条目如下，含条件依赖。发行时通过 tests/licenses.cjs 生成完整许可正文。

| 包 | 版本 | 许可 | 缓存字节 |
|---|---|---|---:|
| [block-buffer](https://crates.io/crates/block-buffer/0.10.4) | 0.10.4 | MIT OR Apache-2.0 | 10538 |
| [cpufeatures](https://crates.io/crates/cpufeatures/0.2.17) | 0.2.17 | MIT OR Apache-2.0 | 13466 |
| [crypto-common](https://crates.io/crates/crypto-common/0.1.7) | 0.1.7 | MIT OR Apache-2.0 | 9619 |
| [curve25519-dalek](https://crates.io/crates/curve25519-dalek/4.1.4) | 4.1.4 | BSD-3-Clause | 316609 |
| [curve25519-dalek-derive](https://crates.io/crates/curve25519-dalek-derive/0.1.1) | 0.1.1 | MIT/Apache-2.0 | 11723 |
| [digest](https://crates.io/crates/digest/0.10.7) | 0.10.7 | MIT OR Apache-2.0 | 19557 |
| [ed25519](https://crates.io/crates/ed25519/2.2.3) | 2.2.3 | Apache-2.0 OR MIT | 17802 |
| [ed25519-dalek](https://crates.io/crates/ed25519-dalek/2.2.0) | 2.2.0 | BSD-3-Clause | 98034 |
| [fiat-crypto](https://crates.io/crates/fiat-crypto/0.2.9) | 0.2.9 | MIT OR Apache-2.0 OR BSD-1-Clause | 495390 |
| [generic-array](https://crates.io/crates/generic-array/0.14.7) | 0.14.7 | MIT | 15950 |
| [sha2](https://crates.io/crates/sha2/0.10.9) | 0.10.9 | MIT OR Apache-2.0 | 29271 |
| [signature](https://crates.io/crates/signature/2.2.0) | 2.2.0 | Apache-2.0 OR MIT | 15531 |
| [subtle](https://crates.io/crates/subtle/2.6.1) | 2.6.1 | BSD-3-Clause | 14562 |

新增压缩归档合计 1068052 字节，均已逐一核对 Cargo.lock 中的 SHA-256。仓库本地 .cargo-local 目录不进入 Git 或发行包。
