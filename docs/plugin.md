# 星轨助手 · Codex 插件

适用于 Windows 和 macOS 的本地 Codex。云游戏需要能截图、点击、按键的 Chrome 工具和本机 Node.js 24。无需游戏密码、API 密钥、独立显卡或 npm 安装。浏览器授权与游戏登录由用户完成。插件使用本机已授权的浏览器工具，不能让云端 Codex 直接访问你的电脑。

## 安装

[下载安装包](https://github.com/Naihe0/star-rail-cloud-assistant/releases)后完整解压，保留隐藏目录 `.agents`。在解压目录运行 `codex plugin marketplace add .`。也可以跳过下载，在已配置 Codex CLI 和 Git 的电脑上使用以下命令从 GitHub 安装。

```sh
codex plugin marketplace add Naihe0/star-rail-cloud-assistant --ref main
codex plugin add star-rail@star-rail-tools
codex plugin list --marketplace star-rail-tools --json
```

本地解压安装时，将第一行换成 `codex plugin marketplace add .`，之后保留该目录。确认 installed 和 enabled 均为 true。首次打开插件运行设置，在新对话中用 @ 选择星轨助手。若插件列表尚未刷新，重新打开桌面应用。插件由本项目的 GitHub 市场分发。

## 开始

- 只读体验可以说「用星轨助手检查本机环境和离线示例」，然后说「核对我在 Chrome 里打开的云星穹铁道今日进度，不领奖，不消耗体力」。
- 执行示例可用「做每日实训到 500，领取免费五档和当日列车补给。用现有队伍刷一次遗器或位面饰品，只允许 40 点普通开拓力，结束后退出本次云游戏」。
- 派遣、补给或战斗必须按当次委托操作。个人偏好只影响排序。资源支付、补充与抽取不在游戏输入白名单内。中英文识别覆盖不同，过渡帧或新布局可交接给 Codex 复核。未确认的回执不计收入。
- 入口技能分别是 setup、daily、universe 和 quests。宇宙和任务的支持范围见仓库首页。Windows 子会话和 Lumine 2 仍由源码版独立管理，云端安装不会启动它们。

## 每日和普通开拓力

直接说“今天只核对进度”或“领每日并刷一轮遗器，最多用 40 普通开拓力”。插件会按本次要求区分查看、领取和刷本。每日实训的已领识别支持带黑边的高分屏，五勾兼容识别只确认已领。副本操作在设置页与队伍页分别核对，点击前再次比对文字和按钮。授权不会自动延续到下一批。网络断线恢复后先核实上一批是否已完成。

## 打开面板

在新对话选择星轨助手，说“打开控制面板”。支持 MCP Apps 的宿主会收到内嵌界面。若只看到文字，可在插件目录运行 `node cli.mjs panel`，在本机浏览器打开输出的网址。该地址带临时访问密钥，仅供当前用户使用。丢失链接或刷新后无法连接时，重新打开终端原链接。15 分钟没有认证请求后服务退出，按 Ctrl+C 也能关闭。

- **任务** 展示已确认的活跃度、已领档数、星琼、普通开拓力和未结算批次。先选“只看进度”“每日实训”或“只刷副本”。选择需要的普通开拓力上限与种类，加入队列。回到当前对话说“继续星轨助手当前任务”，或用支持的宿主将任务直接交给对话。加入队列本身不会启动云游戏。
- **运行记录** 显示本机最近 12 个任务。星琼只累计工作流自动核实的本次回执。需要对话额外核实的收入在执行总结里分列。未确认的数字显示为横线。
- **偏好与模型** 可设置默认勾选的类别，在本机开启或关闭已有的视觉辅助。选项只作用于之后的绑定。查看和日常工作流均可在没有模型时使用。

## 任务控制

在本机新对话里可以说“查询上一次用了多少体力”“暂停这台电脑上的日常”或“核对后接着做”。插件的本机 MCP 服务通过标准输入输出提供 rail_status、rail_history、rail_plan 和 rail_control。运行记录只保留最近 50 个任务。任务编号仅用于本机记录，Windows 和 Mac 不会互相同步。同一账号请逐台运行。

暂停会拦住该任务后续的插件输入，已发送到游戏的操作仍可能完成。恢复操作只会重新排队，需由当前对话核对同一账号与游戏周期再绑定。终止后不能恢复。尚未确认的副本消耗会单独列出。关掉对话不会自动退出正在计时的云游戏。

从 0.8.1 起，连接建立后可以立即查询 `job.status()`。首次核验前显示 `queued` 和 `verify-frame`。只有通过角色与周期核验且由本连接持有的任务会显示 `bound: true`。另一个对话运行中的任务会显示 `in-use`。

### 只能写入项目目录时

部分 macOS 环境允许本机 MCP 写入用户目录，同时将 Chrome 工具限制在当前项目内。插件的 daily 技能会先用 `rail.checkStorage()` 验证。若发现写入限制，可以告诉 Codex “用当前项目模式继续”。无需修改系统权限。此模式使用当前工作目录的 `.local/plugin-state`，初始化会添加该目录自己的 Git 忽略文件。执行时保持工作目录不变。

项目中的记录使用 `node <插件路径>/cli.mjs --workspace status`、`--workspace history`、`--workspace control` 和 `--workspace panel` 等命令查看或控制。浏览器绑定会使用 `--workspace entry` 返回的 home。默认面板与项目面板数据各自独立。每个目录同一时间只允许一个任务。切勿在两个目录同时操作同一账号或重复登记已执行的预算。

若对话里没有发现 MCP 工具，重开本地对话核对 Node.js 是否在 PATH 中。也能使用插件目录下的 `node cli.mjs status` 与 `node cli.mjs history` 检查同一份记录。

## 可选视觉辅助

`node cli.mjs models` 检查安装和校验状态。所有开关默认关闭。文件校验通过后，开启检测器会先试载一次。运行中仍以本次连接的实际状态为准。若宿主不支持本机子进程，检测器不可用时会继续使用规则识别。

- **界面分类** 使用已有的本机分类器。用 `node cli.mjs import-screen <绝对路径>` 导入自己导出的 screen-model.bin，再运行 `node cli.mjs model screen on`。分类器含训练特征，保留在个人数据目录。
- **通用界面与差分宇宙** 复用 [StarRailVision 视觉环境](https://github.com/Naihe0/star-rail-cloud-assistant/blob/main/vision/README.md#首次设置)。默认 Windows 目录是 `%LOCALAPPDATA%\StarRailVision`，macOS 目录是 `~/StarRailVision`。在其 venv 安装适合本机的 PyTorch 与插件 runtime/vision/requirements.txt 中的包。按需运行 `node cli.mjs install-model ui` 或 `node cli.mjs install-model du`。下载器仅接受指定发布包和固定 SHA-256。可在面板启用，或使用 `node cli.mjs model ui on`。关闭用 off。批量下载和自动启用均不属于默认安装步骤。
- **许可** 可选的 [YOLO 参数包](https://github.com/Naihe0/star-rail-cloud-assistant/releases/tag/v0.4.0) 采用 [AGPL-3.0](https://github.com/Naihe0/star-rail-cloud-assistant/blob/main/docs/AGPL-3.0.txt)。包含 Ultralytics 与模型的组合版本采用 AGPL-3.0。插件安装包不含权重、Python 运行时、游戏凭据或训练数据。

## 设置和更新

本机选项、运行历史与版本缓存分开。根目录下 `node cli.mjs where` 显示数据路径。初始化不覆盖已有配置。需要重定向时在本机所有相关进程中配置相同的绝对路径 STAR_RAIL_ASSISTANT_HOME。不同设备分别设置，不要同步 Cookie、二维码、授权或个人截图。

Git 市场更新用 `codex plugin marketplace upgrade star-rail-tools`，随后确认已安装的版本。若本机仍显示旧版，先结束本插件的任务，执行 `codex plugin add star-rail@star-rail-tools` 再打开新对话。若原来固定了 Git 标签，切换版本还需更换市场来源。下面的卸载命令不删除独立的个人数据。

```sh
codex plugin remove star-rail@star-rail-tools
codex plugin marketplace remove star-rail-tools
```

## 开发

原始工作流由源码版和插件共用。插件根目录是 `plugins/star-rail`。正式包只含市场清单、插件和使用说明。更新工作流后，从仓库根目录执行以下命令，更新可直接安装的运行文件，提交前核对 diff。用干净的 CODEX_HOME 试装，避免覆盖个人设置。

```sh
node setup.mjs
npm ci --prefix tools/plugin --ignore-scripts
npm run build --prefix tools/plugin
npm run check --prefix tools/plugin
node --test "automation/*.test.mjs" "vision/*.test.mjs" "tests/*.test.mjs"
```

插件保留原始 MIT 许可。JPEG 编解码器的版权和条款见插件目录下的 runtime/NOTICE.txt 与 Apache-2.0.txt。游戏相关权利归各自权利人所有。
