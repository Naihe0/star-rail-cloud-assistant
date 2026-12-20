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

## 任务控制

在本机新对话里可以说“查询上一次用了多少体力”“暂停这台电脑上的日常”或“核对后接着做”。插件的本机 MCP 服务通过标准输入输出提供 rail_status、rail_history、rail_plan 和 rail_control。运行记录只保留最近 50 个任务。任务编号仅用于本机记录，Windows 和 Mac 不会互相同步。同一账号请逐台运行。

暂停会拦住该任务后续的插件输入，已发送到游戏的操作仍可能完成。恢复操作只会重新排队，需由当前对话核对同一账号与游戏周期再绑定。终止后不能恢复。尚未确认的副本消耗会单独列出。关掉对话不会手动替你退出正在计时的云游戏。

若对话里没有发现 MCP 工具，重开本地对话核对 Node.js 是否在 PATH 中。也能使用插件目录下的 `node cli.mjs status` 与 `node cli.mjs history` 检查同一份记录。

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
