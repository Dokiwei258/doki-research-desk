# Doki Research Desk · 科研工作台

在一台 Windows 电脑上管理论文、文献、绘图数据和博士阶段文件。用浏览器写 LaTeX、改 Word、看 PDF、对照旧稿，也可以从自己的其他设备通过 Tailscale 访问同一台主机。

**Windows x64** · **Python 3.11** · **单人多端** · [AGPL-3.0-only](LICENSE)

A self-hosted research workspace for Windows. Write LaTeX and Word documents, review changes, organize references and keep a research journal. AI, cloud backup and remote access are optional.

[快速开始](#快速开始) · [第一篇论文](#第一篇论文) · [AI 与绘图](#ai-与绘图) · [备份和远程访问](#备份和远程访问) · [实现说明](docs/IMPLEMENTATION.md) · [隐私与发布](SECURITY.md)

## 快速开始

**只想试用？** 安装 64 位 Python 3.11，下载本仓库 ZIP，解压到你有写入权限的普通文件夹。双击 **`setup.cmd`**，出现 `Setup complete` 后双击 **`start.cmd`**。保留启动窗口，用浏览器打开 [本机首页](http://127.0.0.1:8740/)。

也可以用 PowerShell 和 Git。

```powershell
git clone https://github.com/Dokiwei258/doki-research-desk.git
Set-Location doki-research-desk
.\setup.cmd
.\start.cmd
```

首次安装需要联网。安装器在项目下新建 `.venv`，安装 Python 依赖，编译 WPS 辅助程序并下载校验 Tectonic。仓库不分发编译器、用户文档、账号、数据库或模型密钥。更新源码后可重新运行安装脚本。需要停止时先等各页面显示已保存，再在启动窗口按 Ctrl+C。

### 按需要安装

| 想做什么 | 需要准备什么 |
| --- | --- |
| 记事、日历、项目管理、浏览工作台 | Windows x64、Python 3.11 x64、现代浏览器 |
| 编译 LaTeX | 安装脚本下载 Tectonic 0.17.0。首次编译可能还需要联网获取 TeX 资源 |
| 处理 Word | DOCX 结构编辑可单独使用。DOC 转换、导出排版预览和 WPS 批量替换依赖 Windows 桌面版 WPS、KWPS COM 组件与 .NET Framework 4.x |
| 从外部 AI 窗口送审 LaTeX | 安装 Node.js，建议 22 或更高版本，并让终端能运行 `node` |
| 使用 AI | 可直连兼容接口，或安装相应 CLI 和 SDK。先看下方配置 |
| 跨设备和备份 | 远程访问使用 Tailscale。云备份使用 Google 云端硬盘桌面版。两者各自独立 |

**改名和换背景**　首页打开「外观与同步」，输入终端名称，点「保存名称」。自定义名称会同步到页面标题、终端面板及部分导出文件。默认名称是「科研工作台」，可一键恢复。壁纸支持 JPEG、PNG、WebP，最大 12 MB。

## 第一篇论文

1. 在「我的论文」中新建空白 LaTeX，或点「导入 ZIP」。包含多个主文件时填写相对于压缩包的主文件路径。若希望保留绘图脚本，可勾选将包内的 `.py`、`.m`、`.R` 另存到数据区。导入前检查是否含凭据。
2. 第一次使用 Tectonic 时，在论文卡片的管理窗口勾选「允许 Tectonic 在编译时下载缺少的宏包」。默认只使用已有缓存。编译完成后可关闭下载。
3. 左侧选章节，中间在「分块编辑」输入内容，复杂宏和多文件工程可以切换「源码」。按 Ctrl+S 保存，Ctrl+Enter 编译，右侧查看 PDF。编译失败时会保留上次成功的 PDF，先看编译日志。
4. 大改前点「版本」命名存档。用「对照」选择旧版本，按章节查看正文、表格、公式和插图变化。恢复历史稿前会保存当前工作稿。
5. 「导出工程 ZIP」适合交付 LaTeX 文件。「云备份」里的完整恢复包另含数据、图件、版本和最近的预览。需要迁移时，在首页点「恢复备份」导入为独立副本。

### Word 与博士阶段文件

- 在首页点击 Word 按钮，拖入、粘贴或选择 DOCX/DOC，也能创建空白文档。主机可从 `workspace/Word待导入/` 选择文件。优先使用无宏 DOCX。
- 网页可按段落编辑、定位和对照。需要复杂版式时从主机用 WPS 打开工作稿，保存关闭后回到网页检查版本。避免在网页与 WPS 同时改同一份内容。
- 「博士文件台」按开题、中期、学位论文、答辩等阶段整理。模板与个人稿分开保存，可从模板创建副本、添加历史版本、下载，或把支持的文档转入写作项目。修改完成后将新版本收回文件台。

### 其他模块

| 在首页打开 | 可以做什么 |
| --- | --- |
| 论文库 | 按提示词或关键词检索 OpenAlex、Crossref 和 arXiv。去重、分类、收藏、记录阅读状态、写笔记、导出 BibTeX。可公开获取的全文存入主机文献库 |
| 资讯 | 输入想了解的话题，选择来源与整理模型，阅读带原文链接的摘要，导出网页、Markdown 或图片。检索需要 DeepSeek Harness 官方账号，可选配图来自 Openverse |
| 记事本、待办、日历 | 保存笔记、固定重点、安排截止时间、添加公历与农历日期。提醒在网页运行或重新连接时显示 |
| 每日总结 | 按北京时间汇总工作台记录的活动，默认零点用本机统计。可自行选 AI、调整时间或关闭，主机服务需要运行 |
| 北京时间 | 点击时钟看校准状态。主机尝试查询公开时间服务，失败时回退到本机时间 |

## AI 与绘图

### 配置模型

在**主机首页 → AI 设置**选择连接，登录或填写接口地址、模型名、密钥，点「测试」后设为默认。远程设备使用主机已配置的连接。以下功能均为可选项。

- **兼容 API**　Chat Completions 连接填写服务提供的基础地址，例如 `https://api.openai.com/v1`，程序会追加 `/chat/completions`。Gemini API 连接填写包含版本号的基础地址。中转服务需支持所选协议和结构化输出。
- **Codex SDK、DeepSeek Harness**　安装 Node.js 和 npm，在仓库根目录执行 `npm install`，重启后从「AI 设置」登录。Codex 还需有可用的 Codex CLI。中转连接需要支持 Responses。DeepSeek 资讯检索使用官方账号的联网搜索能力。
- **Antigravity**　安装 CLI，让 `agy.exe` 位于 PATH 中，或将其放入 `runtime/`。官方登录和接口模式取决于本机 CLI 的支持情况。

如果主机找不到 Node.js 或 Codex CLI，可自行新建 `app/runtime.json`。下面路径仅为示例，使用实际的可执行文件路径。

```json
{
  "node": "C:/Program Files/nodejs/node.exe",
  "cli": "C:/Tools/codex.exe"
}
```

模型连接保存在当前 Windows 用户的本机配置区。不要把密钥写进源码、示例文件或绘图脚本。选择 AI 前检查发送范围和服务提供方，调用可能产生费用。

### 改稿与改图

- 「AI 改稿」支持已选文字、区块或章节。先检查发给模型的内容，生成建议后逐条采纳。涉及数字、公式、引用时务必人工核对。
- 「数据」按论文分别存放文件。上传 CSV、TSV 或 XLSX，选列生成折线图、散点图、柱状图或表格。工作台自动保留 Python 绘图代码、数据来源和作图时的有效数据点。
- 在 LaTeX 图片卡片点 **「AI 改图内文字」**，选择 PDF 文字层的图例、标题、坐标轴等标签。例如输入“把 Reference 改为 Baseline，保留数字和单位”。核对原图与预览，确认后切换图片引用并编译。原图保留，可通过版本对照找回。
- 工作台生成的图可按原快照重绘。外部 Python、MATLAB、R 脚本仅静态识别部分文字，保存修改副本后在原绘图环境运行。位图和转曲文字需从绘图源码修改。多图环境建议先核对实际引用的文件名。
- 在其他 AI 窗口修改论文，请使用 [外部改稿规则](AGENTS.md) 中的 `paperctl.py`。领取独立副本，检查、编译并送审，最后由作者在网页采纳。

## 备份和远程访问

**保存、备份和跨设备访问是三个独立操作。** 页面显示已保存，说明主机已写入工作稿。跨设备访问同一主机，无需复制工作文件。备份则用于恢复。

### Google 云端硬盘

1. 在主机安装并登录桌面版，确认资源管理器能看到挂载的 Google 云盘和「我的云端硬盘」。
2. 云复制默认关闭。检查希望备份的资料后，在仓库根目录执行以下命令并重启服务。仅创建标记文件即可。

   ```powershell
   New-Item -ItemType Directory -Path workspace -Force
   New-Item -ItemType File -Path workspace\enable-drive.txt -Force
   ```
3. 在「外观与同步」和论文「云备份」中确认写入结果。目标为「我的云端硬盘 / 科研工作台备份」。云端上传是否完成请查看 Google 桌面客户端。移除标记并重启可关闭后续云复制，已存在的备份会保留。

| 内容 | 备份范围 |
| --- | --- |
| 写作项目 | 正文、数据、图件、代码、历史版本和可用预览随项目恢复包保存，可逐项暂停自动备份 |
| 个人终端 | 名称、壁纸、日历、任务、笔记、日报、资讯、论文库题录和笔记保存在个人恢复包 |
| 文献 PDF | 默认仅在主机的 `workspace/文献库/`，需要另行备份 |
| 博士文件台 | 目录和版本信息在个人恢复包，模板、个人文件和历史版本单独备份 |
| AI 登录和密钥 | 不进入项目或个人恢复包，换机需重新配置 |

完整迁移前请停服，复制整个 `workspace/` 到新主机，并保留原件供核对。个人恢复包和项目恢复包格式不同。首页「恢复备份」只处理写作项目。

### Tailscale

主机和其他个人设备登录同一 Tailscale 账号。在主机首页点右上角连接状态，选择「启用专网入口」。首次启用时读取本机设备名和账号，复制界面显示的地址到另一台设备。主机保持开机。停用时在同一窗口选择「停用专网入口」。

工作台针对单人使用。服务默认绑定本机回环地址，专网入口依赖 Tailscale Serve 和登录身份。请勿把服务直接暴露到公网。换设备前等待保存完成。若两端同时编辑同一稿件并提示冲突，先保留草稿，再对照合并。

## 常见问题

| 遇到的情况 | 排查方法 |
| --- | --- |
| 安装器找不到 Python | 在 PowerShell 运行 `py -3.11 --version`，确认安装了 Python 3.11 x64 及 Windows 启动器 |
| 下载 Tectonic 超时 | 用 `setup.cmd --no-tex` 先启用其他功能。也可按 [实现说明](docs/IMPLEMENTATION.md) 预放已校验的发布包 |
| 端口 8740 被占用 | 关闭重复实例，或在 PowerShell 设置 `$env:PAPER_PORT='8750'` 后运行 `.\start.cmd`。Tailscale 入口使用默认端口 |
| 中文编译报字体错误 | 确认 Windows 已安装模板使用的中文字体，或在导言区换成已安装字体 |
| WPS 预览失败 | 在桌面启动一次 WPS，处理首次运行提示，检查 COM 支持和受保护文档状态。安装 .NET Framework 后重新执行安装器 |
| 网盘仍未连接 | 检查启用标记、盘符和登录账号。原目录已绑定其他实例时，程序会暂停复制，先核实归属 |
| 找不到绘图原始数据 | PDF 只能提供部分可编辑文字。需要重新拟合曲线或更改数值时，请导入原数据和绘图代码 |

## 开发与测试

```powershell
.\.venv\Scripts\python.exe -X utf8 tools\test.py
.\.venv\Scripts\python.exe -X utf8 tools\smoke.py
.\.venv\Scripts\python.exe -X utf8 tools\smoke.py --compile --allow-download
```

测试使用临时工作区。最后一条还会编译一篇空白示例，允许获取缺少的 TeX 资源。模块边界、同步接口、安装细节见 [实现说明](docs/IMPLEMENTATION.md)。发布前阅读 [隐私与发布检查](SECURITY.md)。

本项目源码采用 [GNU AGPL v3.0](LICENSE)。第三方工具及依赖各自遵循其许可。
