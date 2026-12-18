# 实现说明与扩展入口

## 请求怎样到达主机

```mermaid
flowchart LR
  A[本机浏览器] --> H[HTTP 服务]
  B[个人设备] --> T[Tailscale Serve]
  T --> H
  H --> W[写作项目]
  H --> D[个人模块]
  H --> E[主机 AI 连接]
  W --> P[工程文件与版本]
  W --> C[Tectonic 或 WPS]
  D --> S[SQLite 和本地文件]
  P --> Z[恢复包]
  S --> Z
  Z --> G[可选的云盘目录]
```

前端使用原生 JavaScript 和 CSS，无需打包。个人面板通过 Shadow DOM 隔离样式，LaTeX 与 Word 使用各自的编辑页面。Python 主机承载 HTTP 路由、版本控制、编译、备份和模型调用。

| 想改的功能 | 从这些文件开始 |
| --- | --- |
| 启动、路由、请求来源、项目加载 | `app/server.py`、`common.py`、`library.py`、`bridge.py` |
| 项目列表、导入和恢复 | `app/library.html`、`library.js`、`library.py` |
| LaTeX 分块、编译、对照 | `app/parser.js`、`app.js`、`project.py`、`comparison.js` |
| DOCX 节点、历史与 WPS 排版 | `app/wordxml.py`、`worddesk.py`、`word.js`、`WpsHost.cs` |
| AI 接口及人工确认 | `app/engines.py`、`codex-worker.mjs`、`assistant_service.py`、`studio-tools.js` |
| 研究数据和图件文字 | `app/data.js`、`research.py`、`figure-tools.js`、`figure_edits.py`、`plot_*.py` |
| 外部改稿和送审 | `paperctl.py`、`app/external.py`、`external.js`、`review_scan.cjs` |
| 终端界面、名称、模块和同步 | `app/portal/main.js`、`settings.js`、`client.js`、`app/shared.js` |
| 记事、提醒、日历和日报 | `app/personal/store.py`、`dates.py`、`beijing.py`、`reports.py` |
| 文献、资讯、博士文件台 | `app/personal/papers.py`、`scholar.py`、`paper_files.py`、`briefs.py`、`sources.py`、`phd*.py` |
| 备份 | `app/backup.py`、`app/personal/mirror.py`、`phd_files.py` |

同一行的简写文件名沿用前一文件的目录。

## 两类版本检查

**写作项目**　浏览器以 `/p/{project}/api/` 为入口。保存时主机检查基准版本，发生冲突返回 HTTP 409。LaTeX 先保存旧源码再更新工作稿，在临时副本中调用 Tectonic。只有成功且编译基准未过期的 PDF 会替换预览。插图另存为新文件，旧版本仍能解析原引用。Word 使用 DOCX 快照，网页编辑修改对应的 XML 节点。WPS 负责需要本机排版的操作。

**个人模块**　`/api/desk/state` 返回实例号、修订号与记录。浏览器带上 instance 和 since 增量拉取，主机重启后重新读取。保存记录时在 `Store.transaction()` 中先调用 `check(key, rev)`，再调用 `put(key, kind, value)`。终端名称使用独立的 identity 记录，清空名称回到默认值。数据库快照进入个人恢复包。

## 怎样增加个人模块

1. 在 `app/personal/` 新建业务模块，由 `Desk` 初始化并管理生命周期。通过 `modules.py` 显式注册路由。默认只允许本机调用，确需个人专网访问才标注 `remote=True`。二进制响应在 `personal/__init__.py` 中处理。
2. 在 `app/portal/` 添加 ES 模块，导出 `{id, label, mount, hint}`，在 `main.js` 注册。挂载函数返回可选的 `leave` 和 `dispose`，离开时处理未保存输入并取消订阅。
3. 用 `client.js` 的 post、watch 和 item 复用同步逻辑。长任务放在主机后台，在记录里暴露进度、失败原因和结果，不把大文件塞入轮询接口。
4. 明确文件保存位置、是否云复制、如何恢复。数据库以外的大文件需单独制定备份策略。测试冲突、服务重启、异常文件和远程权限。

## 数据与绘图

表格生成的绘图脚本包含固定绘图模板、筛选后的数值、源文件摘要和标签。主机核对模板与数据结构，用自身渲染函数重绘。上传脚本仅作文本解析。PDF 路径通过 PyMuPDF 定位字符，保留图像和矢量路径，并核对未修改字符的位置。文字重叠或字形无法可靠写入时拒绝替换。预览票据按工程隔离，使用一次后失效，闲置约 15 分钟后需要重做。

可选源码候选目录为 `workspace/绘图脚本待导入/<项目编号>/`。本机维护的 `index.json` 以图件字节 SHA-256 为键，值包含同目录脚本文件名 name、脚本 SHA-256 值 hash 和可选的 Python 函数名 scope。用户明确导入后才会进研究数据区及项目备份。仓库不附带研究脚本。

## 安装、调试与发布

- 运行 `setup.cmd` 后，开发时可以在控制台运行 `.\.venv\Scripts\python.exe -X utf8 app\server.py --serve`。该参数只关闭自动打开浏览器的行为。
- 安装脚本从 [Tectonic 官方发行包](https://github.com/tectonic-typesetting/tectonic/releases/tag/tectonic%400.17.0) 下载 Windows x64 MSVC ZIP。也可把下载的 ZIP 原样放到 `runtime/tectonic.zip`，再运行安装脚本。校验值写在 `tools/bootstrap.py`。首次编译还需要宏包缓存。可用 `tools/smoke.py --compile --allow-download` 预热基础模板。
- WPS 桥由 Windows .NET Framework 的 C# 编译器现场构建。空白 Word 文档由 python-docx 在内存生成。可选 CLI 和 Node 依赖单独安装。
- 个人数据根目录默认为 `workspace/`。测试设置 PAPER_TEST_ROOT 并使用独立 PAPER_PORT，模拟云盘与模型设置也会随之隔离。不要把测试变量指向正式资料。
- `tools/test.py` 运行离线回归测试，有 Node 时额外检查前端语法。`tools/smoke.py` 从临时空目录启动，检查改名、工程读写和 Word 导出，可选真实编译。
- 农历离线表由 `app/personal/build_calendar.ps1` 使用 .NET 日历生成。升级版本时检查表的起止日期与测试。
- 打包时使用 `git archive`，只从审核后的 Git 树导出。禁止直接压缩运行过的工作区。
