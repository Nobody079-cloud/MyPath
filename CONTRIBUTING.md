# Local code review

[简体中文](#提交前审核)

Maintainers with a local copy of `scripts/review.py` can review staged changes with DeepSeek Harness. A fresh clone can build and test My Path. Tests specific to the local script are skipped when it is absent.

Stage the files you intend to commit and inspect `git diff --cached` for secrets, including any embedded in source code. The script sends the staged diff and acceptance criteria to DeepSeek, summarizes binary changes, and blocks known database and credential filenames and the root `data/` directory.

Run `make review` from the project root. You can supply acceptance criteria with `REVIEW_GOAL`.

```sh
REVIEW_GOAL='Completing one of four equally weighted actions shows 25% progress' make review
```

The CLI runs read-only in a temporary directory. To select an executable, set `DSH_BIN` to its absolute path. Otherwise the script looks for `dsh` on `PATH`, then falls back to the CLI bundled with the macOS app. When `DEEPSEEK_API_KEY` is unset, the script uses a temporary configuration to access the signed-in DeepSeek account and the `deepseek-flash` model. [DeepSeek headless CLI guide](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/bundle/headless/README.md)

Read the report and verify each finding. If the patch changes, stage it and review the final diff again. Run `make test` before committing. Exit code 0 means the command produced a report or the staging area was empty. A CLI error, a five-minute timeout, or an empty report produces a nonzero exit code. The review integration tests use an offline CLI stand-in.

## 提交前审核

维护者可以用本机的 `scripts/review.py` 调用 DeepSeek Harness 审核暂存改动。新克隆的仓库可以直接构建和测试 My Path。缺少本机审核脚本时，测试会跳过依赖该脚本的用例。

用 `git add` 暂存准备提交的文件，再用 `git diff --cached` 核对内容，尤其留意写在源码里的密钥。脚本会把暂存差异和验收标准发送给 DeepSeek，二进制文件只发送变更摘要。脚本会拦截项目根目录的 `data/` 以及常见的数据库和凭据文件名。

在项目根目录运行 `make review`。需要指定验收标准时，可设置 `REVIEW_GOAL`。

```sh
REVIEW_GOAL='四项等权行动完成一项时，进度显示 25%' make review
```

命令行工具（CLI）在独立的临时目录中以只读方式运行。要指定可执行文件，可将 `DSH_BIN` 设为它的绝对路径。否则脚本先在 `PATH` 中查找 `dsh`，再尝试 macOS 应用自带的 CLI。未设置 `DEEPSEEK_API_KEY` 时，脚本通过临时配置使用已登录的 DeepSeek 账号和 `deepseek-flash` 模型。[DeepSeek 官方 headless 说明](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/bundle/headless/README.zh.md)

阅读报告并逐项核实。若修改了待提交内容，重新暂存并审核最终差异，再运行 `make test` 后提交。退出码为 0 表示命令已生成报告，或暂存区为空。CLI 出错、审核超过五分钟或报告为空时，命令返回非零退出码并提示「审核未完成」。审核流程的集成测试使用离线的 CLI 替身。
