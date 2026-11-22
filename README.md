# My Path · 学生规划 MVP

把目标、任务组、具体行动和等待条件放进年度／月度时间轴。在本机运行，数据保存到 SQLite；C17 核心供 CLI 和 HTTP 接口共同调用，React + TypeScript 提供浏览器界面。

## 启动（Run）

在项目根目录运行。需要 macOS Command Line Tools 的 Clang、SQLite 头文件与库、Make、Python 3，以及符合 frontend/package.json 中 Vite 要求的 Node.js／npm。本次已在 Node 26、macOS 原生环境验证，未验证其他操作系统。

```sh
npm --prefix frontend ci
make run
```

打开 [本机界面](http://127.0.0.1:8765)。以后可双击 `scripts/start.command`，或再次执行 `make run`；Ctrl-C 停止服务。首次启动为空白规划，测试和示例不会写入正式数据。

默认数据库是 `data/planner.sqlite`。修改立即保存（Autosave），重启后继续读取同一文件。备份时先停止服务，再复制数据库文件；不要用临时测试库替换自己的规划。`data/`、编译输出及前端依赖均被各目录自己的 `.gitignore` 排除，不改动原有根目录忽略规则。

## 使用（Workflow）

首页的「本月行动」按本机日期展示当月安排，也包含从任务组继承月份的行动。普通行动可以直接勾选。累计型行动（Daily progress）可以在这一栏记下本次新增量，再查看今天的合计和历次记录的总量。

例如，新建行动「Walk for Green」，把月份设为本月，选择累计记录，目标填 40，单位填「分」。如果之前已有 12 分，今天分两次记入 2 分和 6 分，页面会显示今日 +8、累计 20/40 分。累计达到或超过 40 分时，每个关联目标的已完成行动数各增加一项；更正记录后，进度会按新总量重新计算。

1. 点击右上角「新建」，选择目标、任务组、行动或等待条件。创建目标时填写名称、目的、安排月份和预计分钟数。
2. 添加任务组，例如“挑战题”，数量填 30；选择一个或多个关联目标。自动生成 30 个可单独勾选、编辑的行动。
3. 单独添加“模拟考试”，关联同一目标。该目标按 31 项计算；挑战题组仍按 30 项计算。
4. 点击年度时间轴中的月份，展开任务组，完成或撤销行动。编辑行动可修改月份、所属组和关联目标；组内行动月份留空时继承任务组月份（Inherited schedule）。
5. 展开目标的“关联行动与等待条件”，添加成绩公布等条件，并关联当前准备目标。条件的实际状态与结果需要手动更新。
6. 在年度视图用左右箭头切换年份，进入月度视图后用同一对箭头逐月切换。年份下拉框可直接跳年。外部修改后点击“刷新”。
7. 在侧栏打开「目标与准备」，按全部、已完成、未完成及年份筛选。至少设置了一项行动或等待条件，且所有关联行动已完成、所有等待条件已满足时，该目标归入已完成。
8. 在侧栏打开「图示」。画布按实际月份从左到右排列，目标、任务组、每项行动和每个等待条件各有一张卡片。点击卡片可查看详情和关联；拖动卡片可将同月的路线错开，也可以让路线交叉。卡片上的月份是实际排期，移动卡片只改变摆放位置。
9. 拖动画布右下角可调整宽度和高度。用键盘时，按 Tab 选中节点或右下角手柄，再用方向键移动或调节尺寸。在同一浏览器重开图示，能继续使用保存的布局。「恢复自动布局」重新按月份排列节点，「默认尺寸」还原画布大小。要连接准备目标和后续目标，在后续目标的等待条件里选择「关联当前准备」，图上会显示准备目标 → 等待条件 → 后续目标。

进度表示具体行动的准备程度（Preparation progress），不表示成绩提升幅度或申请概率。一个行动在同一目标内只计一次，在不同目标中分别计入。空目标显示“尚未设置行动”。没有经验值、奖励、自动推荐、自动成绩获取或跨设备同步。

## 验证（Validation）

```sh
# 首次准备项目本地浏览器，不安装系统浏览器
cd frontend
PLAYWRIGHT_BROWSERS_PATH=0 npx playwright install chromium --no-shell
cd ..
make test
```

`make test` 运行 C 核心测试（ASan／UBSan）、HTTP／CLI 集成测试、C 格式及文档／配置校验、TypeScript 与 Prettier 检查、生产构建和 Playwright 浏览器测试。集成测试使用临时数据库；浏览器测试端口为 18765。沙箱环境须允许本机监听及浏览器进程。截图输出到 `build/mvp-desktop.png` 与 `build/mvp-mobile.png`。

## 开发入口（Development）

- `src/planner.h`、`src/planner.c`：业务命令、验证、事务、SQLite 数据访问与统一进度计算。核心不依赖 HTTP 或终端对象。
- `src/cli.c`：精简 CLI；`src/server.c`：CivetWeb HTTP 适配器。
- `frontend/src/main.tsx`：时间轴、表单、任务和条件界面；`frontend/src/api.ts`：通信。
- `tests/` 与 `frontend/tests/`：核心、接口、持久化、文档、浏览器回归用例。
- [接口和实现约定](docs/MVP_IMPLEMENTATION.md)、[MVP 第一版 C 语言教学方案](docs/MVP_V1_C_TEACHING_PLAN.md)。

前端开发可分别运行 `./build/server data/planner.sqlite 8765 frontend/dist` 和 `npm --prefix frontend run dev`；Vite 仅代理 `/api` 到 C 服务，不计算业务进度。先执行一次 `make all build-ui`。

## CLI 示例（Command-line interface）

```sh
make all
./build/planner data/planner.sqlite state
./build/planner data/example.sqlite goal.save '{"title":"课程准备","month":"2026-10"}'
./build/planner data/example.sqlite group.save '{"title":"挑战题","month":"2026-10","count":30,"goalIds":[1]}'
./build/planner data/example.sqlite action.complete '{"id":1,"done":true}'
./build/planner data/example.sqlite action.complete '{"id":1,"done":false}'
```

示例使用独立数据库。ID 由命令结果返回，已有示例库可能分配不同 ID。正式服务只监听 `127.0.0.1`，没有账户登录与远程部署功能，按本机单人使用设计。

## 第三方依赖（Dependencies）

SQLite 使用系统 C API；[CivetWeb v1.16](https://github.com/civetweb/civetweb/tree/v1.16) 和 [cJSON v1.7.19](https://github.com/DaveGamble/cJSON/tree/v1.7.19) 固定源码及 MIT 许可证保存在 `vendor/`。前端版本见 `frontend/package-lock.json`。依赖来源和构建边界见 [vendor/README.md](vendor/README.md)。
