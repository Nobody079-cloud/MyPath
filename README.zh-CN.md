# My Path · 学生规划 MVP

[English](README.md)

把目标、任务组、具体行动和等待条件放进年度／月度时间轴。在本机运行，数据保存到 SQLite；C17 核心供 CLI 和 HTTP 接口共同调用，React + TypeScript 提供浏览器界面。

## 启动（Run）

在项目根目录运行。需要 macOS Command Line Tools 的 Clang、SQLite 头文件与库、Make、Python 3，以及符合 frontend/package.json 中 Vite 要求的 Node.js／npm。本次已在 Node 26、macOS 原生环境验证，未验证其他操作系统。

```sh
npm --prefix frontend ci
make run
```

打开 [本机界面](http://127.0.0.1:8765)。以后可以双击 `scripts/start.command`，也可以再次运行 `make run`。在终端按 Ctrl-C 停止服务。

在「本机保存」下方打开齿轮按钮「设置 → 语言」，选择 English，再点击「Save」即可保存英文界面。颜色与主题在同一窗口的「外观 / Appearance」页调整。语言和外观可一起预览，取消会撤销本次修改。这些偏好保存在当前浏览器。

## 选择数据文件夹（Data folder）

规划自动保存（Autosave）。未选择文件夹时，默认数据库为 `~/Library/Application Support/My Path/planner.sqlite`。如果该文件不存在，但项目里已有 `data/planner.sqlite`，程序会打开项目里的数据库。

1. 在 My Path 打开「设置 → 数据 → 选择文件夹」。
2. 在 macOS 的文件夹选择窗口中，选择一个由你管理且位于代码仓库之外的文件夹。程序会切换数据库并刷新页面。点击取消会继续使用当前数据库。

如果所选文件夹已有 `planner.sqlite`，程序会打开该数据库。若文件夹中没有这个文件，程序会把当前数据库复制过去，原文件留作备份。程序会记住所选文件夹，后续修改会保存到那里。切换后，请刷新其他已打开的 My Path 标签页，再保存修改。

如果所选数据库无法访问，导致程序无法启动，可以重新连接原文件夹。也可以在服务停止时，在 Finder 双击 `scripts/choose-data-folder.command`，或在项目根目录运行 `make data-folder`，选一个含有 `planner.sqlite` 的文件夹，再启动程序。

要备份规划，先在「设置 → 数据」查看数据库路径，再停止服务并复制该文件。测试使用临时数据库。项目 `data/` 下的数据库会被 Git 忽略。

## 使用（Workflow）

首页的「本月行动」按本机日期展示当月安排，也包含从任务组继承月份的行动。普通行动可以直接勾选。累计型行动（Daily progress）可以在这一栏记下本次新增量，再查看今天的合计和历次记录的总量。

例如，新建行动「课外阅读」，把月份设为本月，选择累计记录，目标填 40，单位填「页」。假设今天之前已经累计记录了 12 页，今天上午记录 2 页，晚上再记录 6 页，页面会显示「今日 +8 页」和「累计 20/40 页」。读满 40 页时，每个关联目标的已完成行动数各增加一项。更正记录后，进度会按新总量重新计算。

1. 点击右上角「新建」，选择目标、任务组、行动或等待条件。创建目标时填写名称、目的、安排月份和预计分钟数。
2. 在侧栏打开「对象管理」。顶部的「目标」「任务组」「行动」「等待条件」各有一个页面，每页只列出当前类型的对象，也可在该页新建。等待条件条目会写明对应目标，单击或双击条目打开该目标的详情。要查看或修改条件本身，点「条件详情」。在「任务组」页，点「组内成员」可添加行动和子任务组。创建空组时，具体行动数量填 0。父组汇总所有后代行动。
3. 给任务组选择关联目标并填写目标占比，默认 100%。一个占 40% 的组完成一半，给目标贡献 20 个百分点。多个组的设定占比相加超过 100% 时按比例折算，例如 60% 和 80% 实际各占 42.86% 和 57.14%。总和低于 100% 时，其余份额由未被组权重覆盖的直接关联行动平分；没有这些行动时，剩余份额暂空。祖孙组关联同一个目标时，行动计入最近的一层。旧规划在显式设置组与目标的关联前继续按行动等额计算。
4. 点击年度时间轴中的月份，展开任务组，完成或撤销行动。编辑行动可修改月份、所属组和关联目标；组内行动月份留空时继承任务组月份（Inherited schedule）。
5. 展开目标的“关联行动与等待条件”，添加成绩公布等条件，并关联当前准备目标。条件的实际状态与结果需要手动更新。
6. 在年度视图用左右箭头切换年份，进入月度视图后用同一对箭头逐月切换。年份下拉框可直接跳年。外部修改后点击“刷新”。
7. 在侧栏打开「目标」，按完成状态和年份筛选。有行动的目标达到 100%、关联行动全部完成且等待条件全部满足后，归入已完成。只有等待条件的目标按条件状态判断。点击目标卡片查看目的和进度，点击右下角的 ↙ 展开关联项目。点击或双击项目名称可查看该对象的详情，例如等待条件的实际结果。
8. 在年度时间轴，点击月份打开月度视图，点击月份里列出的行动、目标或等待条件打开对象详情。时间轴和图示默认折叠任务组，单击组卡展开或收起，双击打开组详情。总图及组内关系图里的其他节点也可以双击打开，或从节点菜单选择「详情」。
9. 在图示中打开卡片右上角「⋯ → 连线」。选「正向」后点击后置节点，或选「逆向」后点击前置节点。箭头从前置节点指向后置节点。展开有前后关系的任务组时，前置对象连到组内各个起点，各个终点连到后置对象。组内独立成员同时承接两端。也可从「对象管理」进入「组内成员」，在成员图中设置顺序。
10. 拖动卡片可调整位置。「恢复原生排列」按当前月份与连线重新排列，「恢复」回到上次保存的位置，点击「修改」才会保存本次排列。卡片菜单的「修改」「恢复」作用于单张卡。总图和各组成员图在当前浏览器分别保存布局。拖动右下角手柄可调节画布大小，「默认尺寸」还原宽高。
11. 在画布上用缩放按钮或触控板捏合查看任务链。缩小时，卡片会逐步隐藏日期、状态和标题，最后显示为方块。时间尺固定在画布上方，随横向移动对齐任务，空间不足时逐步省略月份，只保留年份。拖动空白处可平移视图，「适合全图」会把整张图放进可见区域。
12. 要移除手动建立的连线，在卡片菜单选择「取消指向」，再点击高亮的箭头并确认。同一箭头代表多条关系时，先选择其中一条。点击画布空白处可退出选线。

进度表示具体行动的准备程度（Preparation progress），不表示成绩提升幅度或申请概率。一个行动在同一目标内只计一次，在不同目标中分别计入。空目标显示“尚未设置行动”。没有经验值、奖励、自动推荐、自动成绩获取或跨设备同步。

## 验证（Validation）

完整测试还需要 Git、`clang-format` 和 `zsh`。安装前端依赖后，按以下步骤安装项目本地 Chromium 并运行测试。

```sh
# 首次准备项目本地浏览器，不安装系统浏览器
cd frontend
PLAYWRIGHT_BROWSERS_PATH=0 npx playwright install chromium --no-shell
cd ..
make test
```

`make test` 运行 C 核心测试（ASan／UBSan）、HTTP／CLI 集成测试、C 格式及文档／配置校验、TypeScript 与 Prettier 检查、生产构建和 Playwright 浏览器测试。集成测试使用临时数据库；浏览器测试端口为 18765 与 18766。沙箱环境须允许本机监听及浏览器进程。截图输出到 `build/mvp-desktop.png` 与 `build/mvp-mobile.png`。

## 提交前审核（Code review）

`scripts/review.py` 由开发者在本机维护。新克隆的副本可以直接构建和测试应用，审核脚本专用的测试会自动跳过。在已配置脚本的工作区，先用 `git add` 暂存准备提交的文件，再从项目根目录运行：

```sh
REVIEW_GOAL='空目标显示 0%，完成四项中的一项显示 25%' make review
```

`REVIEW_GOAL` 可省略。命令把验收标准和暂存差异发送给 DeepSeek。二进制文件仅显示变更摘要。CLI 在独立临时目录以只读权限运行。发送前用 `git diff --cached` 检查范围和内容。脚本遇到 `data/`、常见数据库或密钥文件名时会停止；文件名筛查无法识别写在源码里的秘密。

需要能执行 headless 任务的 DeepSeek Harness 及其模型凭据。脚本优先使用 `DSH_BIN` 指定的可执行文件绝对路径，然后查找 `PATH` 中的 `dsh`，在 macOS 上也可使用安装在“应用程序”中的 DeepSeek Harness 自带的 CLI。如果环境中没有 `DEEPSEEK_API_KEY`，命令通过临时配置启用 Harness 自带的凭据服务，由 CLI 使用已登录的 DeepSeek 账号和 deepseek-flash 模型。认证配置见 [DeepSeek 官方 headless 说明](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/bundle/headless/README.zh.md)。

读取终端报告，核实每条意见。修复后重新暂存并审核最终版本，运行 `make test` 后提交。命令返回 0 表示已输出报告或暂存区为空。CLI 出错、超过五分钟或报告为空时返回非零并提示“审核未完成”。`make test` 对审核入口使用离线测试替身。

## 开发入口（Development）

- `src/planner.h`、`src/planner.c`：业务命令、验证、事务、SQLite 数据访问与统一进度计算。核心不依赖 HTTP 或终端对象。
- `src/cli.c`：精简 CLI；`src/server.c`：CivetWeb HTTP 适配器。
- `frontend/src/main.tsx`：时间轴、表单、任务和条件界面；`frontend/src/api.ts`：通信。
- `tests/` 与 `frontend/tests/`：核心、接口、持久化、文档、浏览器回归用例。

前端开发时，在一个终端运行 `make run`，再在另一个终端运行 `npm --prefix frontend run dev`。Vite 将 `/api` 请求转发给 C 服务，业务进度由 C 服务计算。

## CLI 示例（Command-line interface）

以下命令使用独立数据库 `data/example.sqlite`。

```sh
make all
./build/planner data/example.sqlite goal.save '{"title":"课程准备","month":"2026-10"}'
./build/planner data/example.sqlite group.save '{"title":"挑战题","month":"2026-10","count":30,"goalIds":[1]}'
./build/planner data/example.sqlite state
./build/planner data/example.sqlite action.complete '{"id":1,"done":true}'
./build/planner data/example.sqlite action.complete '{"id":1,"done":false}'
```

示例使用新数据库分配的 ID。如果复用已有示例库，请用 `goal.save` 返回的目标 ID，并在 `state` 的结果中查找要更新的行动 ID。正式服务只监听 `127.0.0.1`，没有账户登录与远程部署功能，按本机单人使用设计。

## 第三方依赖（Dependencies）

SQLite 使用系统 C API；[CivetWeb v1.16](https://github.com/civetweb/civetweb/tree/v1.16) 和 [cJSON v1.7.19](https://github.com/DaveGamble/cJSON/tree/v1.7.19) 固定源码及 MIT 许可证保存在 `vendor/`。前端版本见 `frontend/package-lock.json`。依赖来源和构建边界见 [vendor/README.md](vendor/README.md)。
