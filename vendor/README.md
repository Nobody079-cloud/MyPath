# 固定后端依赖（Vendored dependencies）

- CivetWeb v1.16：官方 tag 的 `src/civetweb.c`、`include/civetweb.h` 与 `.inl` 文件。来源：https://github.com/civetweb/civetweb/tree/v1.16 。许可证见 [civetweb/LICENSE.md](civetweb/LICENSE.md)。
- cJSON v1.7.19：官方 tag 的 `cJSON.c`、`cJSON.h`、`LICENSE`。来源：https://github.com/DaveGamble/cJSON/tree/v1.7.19 。许可证见 [cjson/LICENSE](cjson/LICENSE)。
- 不修改上游源码（Unmodified upstream）。构建时关闭 TLS、CGI 与缓存；服务只监听本机。SQLite 链接系统库。
- cJSON 的 macOS 弃用警告仅在编译该第三方文件时局部豁免；项目自己的 C 文件仍使用 `-Wall -Wextra -Werror`。测试版第三方 JSON 对象也启用 ASan／UBSan。
- 前端依赖由 npm 锁文件管理（Lockfile），不把 `node_modules` 或浏览器下载包提交进 Git。
- `SHA256SUMS` 固定全部后端供应商文件的校验值；文档测试验证校验值。升级需同时复核官方变更、更新校验和并执行完整测试。
- `.gitattributes` 对这两个上游目录保留原始字节和换行，不将原生 CRLF／上游空格当成本项目格式错误；项目自己编写的文件仍正常检查格式。
