---
name: setup
description: 打开星轨助手面板，查看本机任务、历史，暂停、恢复或终止任务，配置可选模型和刷取偏好。用于本机插件初始化、排错和离线测试。
---

从本文件所在目录向上两级找到插件根目录。命令中的 cli.mjs 一律用该目录下的绝对路径，不依赖对话的工作目录。

1. 核对 Node.js 24。运行 `node cli.mjs init` 创建独立的本机设置并验证示例与 JPEG 解码。再次初始化不会覆盖偏好。若没有系统 Node，可使用用户已有的 Node.js 24 绝对路径。代码与解码器已打包，无需 npm 安装。
2. 说明 `mode: offline` 仅代表样例通过。确认用户需要设置类别时执行 `node cli.mjs prefer relic ornament` 等。可选 relic、ornament、calyx，顺序不分优先级。保存偏好不会授权使用开拓力。
3. 需实机时，核对本机 Chrome 控制权限，按[连接说明](../../references/cloud.md)开始。首次检查默认只读，不自动领补给、进本或开计时实例。已经委托执行的任务按当次授权继续。未连接时指出缺少的浏览器扩展、网站授权或登录状态。绝不索取密码或 Cookie。
4. 从 `node cli.mjs where` 查看本机独立数据目录。不要把用户资料写进插件目录、公开文件或聊天示例。若当前项目已使用 `.local/plugin-state`，先查 `node cli.mjs --workspace status`。该目录的任务用同一前缀的 CLI 和 `node cli.mjs --workspace panel` 管理，详见[项目模式](../../references/jobs.md)。

## 面板与模型

要打开面板时调用 rail_panel。宿主只能显示文本就按用户需要在本机启动 `node cli.mjs panel`，将本次控制台中的完整本机链接只交给当前用户，保持该进程运行。不要把链接发到外部。仅查询用 rail_status、rail_history、rail_overview 或 `node cli.mjs overview`。[控制说明](../../references/jobs.md)介绍排队、暂停、恢复、终止及 CLI。排队后由 daily 技能绑定，面板自身无法操作游戏。

rail_preferences 保存关卡种类。rail_set_model 或 `node cli.mjs model ui on` 等只按用户指定改变本机开关。用 `node cli.mjs models` 检查文件。可选的 ui 和 du 采用公开的 AGPL-3.0 权重，只有用户希望安装时才用 `node cli.mjs install-model ui` 或 `du`，已有的本地视觉环境可以复用。需要匹配的 Python venv、PyTorch 以及 runtime/vision/requirements.txt。screen 只接收用户本地可信的界面分类器，按授权用 `node cli.mjs import-screen <本机文件绝对路径>`。绝不公开这些数据。云游戏不加载 Lumine 2。游戏中只在 prepare 返回 ready 后统计模型调用。
