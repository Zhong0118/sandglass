# Windows x64 适配路线图

Windows 11 x64 和 **Windows 10 22H2 x64（19045，兼容测试中）** 共用同一个当前用户 NSIS 安装包、业务代码和更新通道。沿用 [桌面平台适配约定](../DESIGN.md#桌面平台适配)。Windows 10 实机验收待完成，范围不含旧版 Windows 10、32 位系统和 ARM64 模拟运行。

[Windows 10 22H2 常规支持](https://learn.microsoft.com/en-us/windows/release-health/release-information) 已于 2025 年 10 月 14 日结束。微软仍将为该版本提供 [Edge 和 WebView2 更新](https://learn.microsoft.com/en-us/deployedge/microsoft-edge-supported-operating-systems)，至少持续到 2028 年 10 月，接收这两项更新无需加入 ESU。操作系统的安全更新另有条件。

## 版本和进度

- **Windows 10 兼容预览**　2026-12-26，[基于 3.12.0 的 `abd6df2` 安装验收](https://github.com/Zhong0118/sandglass/actions/runs/51889228249)通过。前端 909 项、Windows Rust 84 项。两个 Windows Server 2025 x64 环境（构建 26100、WebView2 158）均通过 PowerShell 5.1 预检用例、安装和交互测试，分别使用 Node 22.24.0、24.15.0。两台均正确报告 `Win10Target=False`。仍需在 Windows 10 22H2 标准账户验证安装、旧运行时更新和实际交互。
- **Preview 2 已通过**　[`8e21d08` 的 Windows 验收](https://github.com/Zhong0118/sandglass/actions/runs/49535272559)覆盖 712 项前端、57 项 Rust 测试。Node 22 和 24.15 的安装版均通过设置页自测、授权与离线检查、从计时数字快慢拖和单击展开。已修复引导页换主题重复入场，调整 Windows 默认字体回退。
- **Preview 3 已通过**　[`c07b4a6` 构建与安装验收](https://github.com/Zhong0118/sandglass/actions/runs/49548951189)覆盖 741 项前端、69 项 Windows Rust、Node 22 和 24.15 双版本安装测试。复用设置与启动检查，只接受匹配的 Windows 包并验证签名。无对应包时明确说明渠道状态。未签名预览包不用于自动安装。
- **3.7 两端共用**　已合入文件和目录的绑定名称、重复目标与交付选择、本机字体设置和按助手登记与断开。测试 MCP 桥与客户端实际授权分开验收。已有手动配置继续可用。
- **3.8 本地资料与预览**　与 macOS 共用 Office 只读预览和「检查本地资料」。Windows 安装测试在 WebView2 中绑定带中文和空格的目录，验证 DOCX 表格、分页、重复页眉图片，以及分节 PPTX 的逐页绘图与切换纯文本。实机复测关注文件占用、共享盘离线、云盘权限、同名换绑、缩放、留存副本与切回窗口复查。
- **3.9 文件地图**　与 macOS 共用地图、项目绑定及预览。安装版自动验收从项目定位目录、三种排布、长 Markdown 排版、PDF 正文比例、选中文字及 Ctrl 滚轮缩放。实机重点核对系统目录选择、中文空格与跨盘路径、UNC 共享、目录联接与重解析点跳过、移走后换址、资源管理器定位、WebView2 拖动与缩放、只绑定文件时的访问范围。
- **3.9.3 复盘与月历**　Windows 安装验收增加日复盘图标与点击区域大小、月复盘返回当天、时间轴日程分布打开面板及关闭后的焦点检查。

## 正式版与预览版

3.7.0 起，macOS 和 Windows x64 共用 `main`，推送版本标签后分别打包，合并更新清单并生成一个 GitHub Release 草稿。Windows 在 [Releases](https://github.com/Zhong0118/sandglass/releases/latest) 下载 `Sandglass_<版本>_x64-setup.exe`。应用更新包使用流沙的更新密钥签名，Windows 发布者证书另行处理。

### 安装前检查

用准备运行流沙的标准账户检查系统和 **WebView2 Evergreen Runtime**。普通使用无需 Node、Rust 或开发工具。已有源码时，在仓库根目录用 Windows PowerShell 5.1 或 PowerShell 7 执行以下可选命令，安装或修复运行时后可再执行一次。

```powershell
.\scripts\check-windows-runtime.ps1 | Format-List
```

[预检脚本](../scripts/check-windows-runtime.ps1) 仅读取系统构建号、工作站类型、处理器架构和 [微软指定的两处 WebView2 版本值](https://learn.microsoft.com/en-us/microsoft-edge/webview2/concepts/distribution)。无需提权，不联网，不启动流沙，不访问工作台数据。若策略禁止运行脚本，可用 `winver`、系统“关于”和“应用和功能”手工核对。

- `Win10Target=True` 表示命中 19045 x64 工作站。Windows 11 和托管 Server 都应为 `False`。虚拟机与实体机需另外注明。
- `WebView2Machine` 和 `WebView2User` 分别报告机器与当前账户的注册版本。`WebView2Registered` 只说明至少一处有有效版本，`WebView2AtBaseline` 只说明至少一处达到 111。两处不一致时保留两项结果，实际加载情况以启动和交互为准。
- 两处都为 `missing` 时，首次正常安装会[联网下载引导程序](https://v2.tauri.app/distribute/windows-installer/#downloaded-bootstrapper)。离线、代理受限或运行时损坏时，先从[微软下载页](https://developer.microsoft.com/en-us/microsoft-edge/webview2/)取得 **Evergreen Standalone Installer x64** 并安装或修复。Edge 浏览器版本不能代替运行时版本。
- `invalid` 包括 `0.0.0.0` 和格式异常的值，`unreadable` 表示无法读取。非空残值可能让安装器跳过首次补装。若没有可用版本，先修复或联系管理员，不要手改注册表，也不要依赖应用内升级补装。

### WebView2 版本依据

[Windows 配置](../src-tauri/tauri.windows.conf.json) 使用 [Tauri 的 minimumWebview2Version](https://v2.tauri.app/reference/config/#minimumwebview2version-1) 请求更新低于 `111.0.0.0` 的运行时。该值依据 [Tailwind CSS 4 的 Chromium 基线](https://tailwindcss.com/docs/compatibility) 和命令面板使用的 [color-mix()](https://developer.chrome.com/docs/css-ui/css-color-mix)。实际部署建议使用最新 Evergreen。

仅重新构建的安装器包含这项变化。按 [Tauri CLI 2.12.6 的 NSIS 模板](https://github.com/tauri-apps/tauri/blob/tauri-cli-v2.12.6/crates/tauri-bundler/src/bundle/windows/nsis/installer.nsi#L591-L681)，旧版更新依赖 EdgeUpdate、网络和权限，可能提示提权、重试或忽略。缺少更新程序时可能跳过，应用内 `/UPDATE` 也会跳过缺失运行时的首次补装。安装结束后仍需复查，应用启动时没有增加版本拦截。

从 `v3.12.0` 标签构建前端，在隔离的 Chromium 中模拟 Windows 用户代理，视口 1280×840。98 忽略 [CSS 分层](https://developer.chrome.com/blog/new-in-chrome-99)，引导按钮顶部落在 1414 px，99 恢复到 673 px。110 下 Ctrl+K 遮罩仍全透明，159 下为 30% 不透明度。复测时从全新引导进入空白工作台，检查按钮可见、主题按网格排布、Ctrl+K 面板居中且背景变暗。这些结果仅覆盖浏览器渲染。

另对 [3.12.0 正式包](https://github.com/Zhong0118/sandglass/releases/tag/v3.12.0) 核对了发布 SHA-256 和 PE 导入表。NSIS 引导程序为 x86，包内 `sandglass.exe` 为 x64，含 MCP 桥。未发现必须使用 Windows 11 的直接导入。主窗口用原生标题栏，无框快捷面板和专注条不依赖 Mica。[托盘定位](https://learn.microsoft.com/en-us/windows/win32/api/shellapi/nf-shellapi-shell_notifyicongetrect)、[DirectWrite](https://learn.microsoft.com/en-us/windows/win32/api/dwrite/nf-dwrite-dwritecreatefactory) 和 [PDF 兼容预览](https://learn.microsoft.com/en-us/uwp/api/windows.data.pdf.pdfdocument) 所用接口在 Windows 10 已有。静态核对无法验证动态加载、窗口合成和系统策略。

### 如何拿到测试包

在 [Windows preview 构建记录](https://github.com/Zhong0118/sandglass/actions/workflows/windows-preview.yml?query=branch%3Awindows%2Fpreview) 选择 `windows/preview` 最新通过的提交，登录 GitHub，在 Artifacts 下载 `Sandglass-Windows-x64`，解压后运行 NSIS 安装器。下载前核对提交及全部步骤。产物在测试前上传，失败运行也可能有安装器。

测试包沿用项目版本号，按当前账户安装，未签名，Windows 可能提示未知发布者。Preview 2 需要手动安装。Preview 3 的应用内更新仅面向正式签名包，测试包不进入更新清单。验证使用全新测试账户和合成数据，不要覆盖已有工作台。数据库在 `%APPDATA%\com.sandglass.workbench\sandglass.db`。切换电脑时分别迁移 JSON 和 `Sandglass-Copies`，原件路径需要在目标机器重新指定。

## 构建与自动验收

- 构建机按 [Tauri Windows 前置要求](https://v2.tauri.app/start/prerequisites/) 安装 C++ Build Tools（使用 C++ 的桌面开发，含 MSVC x64 和 Windows SDK）与 WebView2。用 `node --version` 核对 CI 同系列的 Node 22.x，Office 预览依赖要求至少 22.18。用 `rustc -vV` 和 `rustup target list --installed` 确认 Rust stable MSVC 至少 1.90（Tauri 2.12.7）且已安装 [x86_64-pc-windows-msvc](https://doc.rust-lang.org/rustc/platform-support.html) 目标。构建机可用较新系统。
- 在仓库根目录依次运行 `npm ci`、`npm run dist:win`、`cargo test --release --locked --target x86_64-pc-windows-msvc --manifest-path src-tauri/Cargo.toml`、`npm test`。安装器位于 `src-tauri/target/x86_64-pc-windows-msvc/release/bundle/nsis/`。
- `.\scripts\check-windows-runtime.test.ps1` 用合成数据核对目标识别及注册版本边界。预检报告记录运行器实际环境。仅对对应提交的绿色运行认定自动化通过。托管 Server 的安装测试、模拟用户代理和真实 Windows 10 桌面分开记录。
- [测试工作流](../.github/workflows/windows-preview.yml) 仅由测试分支推送触发。安装检查脚本只在干净的 Windows CI 账户运行，拒绝已有数据目录。它安装到含中文和空格的路径，等待主窗口标题、数据库与授权标记，检查重复启动、默认拒绝和令牌文件权限。脚本只改临时账户的授权标记，通过安装包内置桥创建合成项目和任务，强制结束进程，重启后查询，再检查离线只读与撤销授权。同时检查字体枚举、字号切换、恢复主题字体及快慢拖动。日志不输出令牌、字体列表或快照。
- Preview 3 本地已通过 741 项前端及 65 项 macOS Rust 测试。退出前重新检查主窗与托盘草稿、暂停与运行中的计时、配置登记、交付副本和数据库写入。安装器交接期间冻结输入，启动失败可重试。正式签名升级和 Windows 真机交互仍需单独验收。
- macOS 回归使用 `npm run check`、`cargo test --locked --manifest-path src-tauri/Cargo.toml`。用独立临时构建目录执行 `CARGO_TARGET_DIR="$(mktemp -d)" npm run build:desktop -- --no-sign`，避免覆盖之前的构建包。不启动个人工作台。

## 适配进度与下一步

| 范围 | 首轮实现及自动化覆盖 | 待 Windows 10 和 11 分别核对 |
| --- | --- | --- |
| 托盘和专注条 | 复用 Rust 计时，Windows 用悬停提示。按工作区摆放快捷面板，测试 100%、125%、150%、200% 缩放与负坐标。专注条在本次运行中记住拖动位置，展开时先显示工作台 | 上下及侧边任务栏、隐藏图标区、混合 DPI 跨屏、拔掉显示器、置顶和右键操作、休眠恢复 |
| 材料和交付 | 保留绑定原文，支持盘符、共享路径、主目录和中文。检查目录下钻、越界、目录联接、大小写不同的文件与副本摘要。用默认程序打开、在资源管理器定位 | 网络盘断开、云占位符、超长路径、占用文件、真实跨机导入及副本恢复 |
| 文件预览 | 图片与文本共用读取逻辑。3.9.1 起 PDF 直接预览与选字共用 React-PDF 和 PDF.js，超过 24 MB 或直接渲染失败后才尝试 Windows.Data.Pdf 逐页兼容预览。视频用临时标识、WebView2 协议 URL 和按偏移量读取，测试并发 Range | 3.9.2 在 WebView2 中检查连续翻页、跨屏分辨率与选区，复测复杂及加密 PDF、视频编码支持、拖动进度条、默认应用和资源管理器选择行为 |
| 本地助手 | 仅本机回环监听，默认关闭。Windows 识别 node.exe，可逐个或批量登记七类助手，并断开未改写的自建项。OpenCode 和 WorkBuddy 保留手动配置。配置并发写入、跨实例目录与撤销登记已加入临时目录测试。离线读取使用 Node 内置只读 SQLite，建议使用 22.13 以上的 LTS 版本。在线写入由工作台确认保存 | 在设置里实际切换授权，接入真实客户端，核对商店安装路径、命令行包装器和受限账户 |
| 绑定资料 | 同一项目的文件、目录共用名称提示，重复目标保留原记录。同名目标展示来源，支持手填、改选、编辑及交付物选择 | 大量同名材料、长网址、网络共享路径、窄屏选择器 |
| 正式更新 | 启动或手动检查，只认可对应版本和平台的官方 NSIS 包。显式下载、原生验签，再次点击退出安装前检查编辑、计时、保存及助手请求 | 已模拟清单及交接保护，正式签名包跨版安装、系统拒绝启动和失败恢复待验 |
| 界面字体 | macOS 与 Windows 共用字体选择和四档字号。系统字族按需读取，偏好仅存本机。已补充安装版的字体枚举和还原检查 | 核对中文字体、跨屏缩放和缺少字体时的回退 |
| 窗口和输入 | Windows 原生标题栏，Ctrl+K、Ctrl+N、Ctrl+Enter 和 Ctrl+B。停用 Dock 角标 | 中文输入法、系统通知、开机启动、不同分辨率、标准用户卸载 |

## 真机与后续验收

1. 在 Windows 10 19045 x64 和 Windows 11 x64 分别用全新标准账户、同一安装包和合成数据验收。记录系统构建号、实体机或虚拟机、安装包版本与 SHA-256、WebView2 版本、缩放和每项结果。不要在个人账户运行 `smoke-windows.ps1`。
2. 已装 Evergreen 时断网安装并冷启动。缺失、旧版、更新被拒场景仅在可还原的隔离环境验证，记录联网补装、失败提示及手动修复后的复测结果。不要卸载日常系统共享的运行时。
3. 首次引导后创建中文任务，关窗进托盘、再次启动唤回同一主窗。验证快捷面板失焦收起、透明专注条数字拖动与单击展开、混合缩放及侧边任务栏。缺少 Segoe UI Variable 时核对 Segoe UI 和中文字体回退。再按上表检查跨盘路径、PDF、交付和可选 MCP。
4. 用合成数据验证异常退出、备份轮换和恢复。另用两个正式签名版本验收升级，核对编辑、计时、交付写入和 MCP 退出保护，升级后复查任务、附件和单实例。签名升级与 Windows 发布者证书分别验收。
