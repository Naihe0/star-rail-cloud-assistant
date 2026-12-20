---
name: setup
description: 首次设置或检查星轨助手、环境和刷取偏好。适用于 Codex 本机插件的初始化、排错和离线测试。
---

从本文件所在目录向上两级找到插件根目录。命令中的 cli.mjs 一律用该目录下的绝对路径，不依赖对话的工作目录。

1. 核对 Node.js 24。运行 `node cli.mjs init` 创建独立的本机设置并验证示例与 JPEG 解码。再次初始化不会覆盖偏好。若没有系统 Node，可使用用户已有的 Node.js 24 绝对路径。代码与解码器已打包，无需 npm 安装。
2. 说明 `mode: offline` 仅代表样例通过。确认用户需要设置类别时执行 `node cli.mjs prefer relic ornament` 等。可选 relic、ornament、calyx，顺序不分优先级。保存偏好不会授权使用开拓力。
3. 需实机时，核对本机 Chrome 控制权限，按[连接说明](../../references/cloud.md)开始。首次检查默认只读，不自动领补给、进本或开计时实例。已经委托执行的任务按当次授权继续。未连接时指出缺少的浏览器扩展、网站授权或登录状态。绝不索取密码或 Cookie。
4. 从 `node cli.mjs where` 查看本机独立数据目录。不要把用户资料写进插件目录、代码仓库或聊天示例。
