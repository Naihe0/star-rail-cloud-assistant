# 主桌面后台诊断

在游戏窗口失焦时检查压缩画面是否更新，并用被遮挡的测试窗口验证窗口消息。

诊断程序保持普通用户权限。它不会启动游戏或分身，不会请求提权、改登录项、安装驱动、移动鼠标、设置前台窗口或向游戏发送键鼠事件。它不产生实机输入票据。原有分身的账号保护和输入限制继续生效。

## 使用

在 Windows 11 x64 的项目根目录执行。需要 Node.js 24、已安装的项目依赖和系统自带的 .NET Framework 4.8。首次调用会把本地编译产物写入当前用户的 LocalAppData。

```powershell
node native/background/probe.mjs state
$game = Get-Process -Name StarRail
node native/background/probe.mjs capture $game.Id 12
node native/background/probe.mjs ping $game.Id
node native/background/probe.mjs fixture $game.Id
```

- `state` 返回游戏与分身数量、Steam 进程和六项默认音频端点的摘要。按播放、录音两个方向分别记录控制台、多媒体、通信三个角色。进程没变只能证明采样时未发生进程替换。音频摘要不含实际设备名称。
- `capture` 用 [Windows.Graphics.Capture](https://learn.microsoft.com/en-us/windows/win32/api/windows.graphics.capture.interop/nf-windows-graphics-capture-interop-igraphicscaptureiteminterop-createforwindow) 绑定唯一的游戏窗口。保持窗口未最小化，切换到其他应用即可观察失焦表现。系统可能显示捕获边框。每次采样 1 到 12 帧，先压缩为最宽 1280 像素的 JPEG，再检查尺寸、黑帧和帧时间。窗口、位置、所属进程或桌面发生变化时会终止本批采样。没有整屏回退。
- `ping` 只发空消息 `WM_NULL`，检查窗口线程是否响应。即使成功，键鼠消息仍可能被 Windows 的[进程权限规则](https://learn.microsoft.com/zh-cn/windows/win32/api/winuser/nf-winuser-postmessagew)拒绝。
- `fixture` 在游戏窗口后方创建一个不激活的测试窗，检查窗口中心 320×180 区域是否被游戏覆盖。按键和点击消息只发给本进程的测试窗。通过颜色变化核验收到消息后的截图。真实游戏不参与消息测试。光标位于测试区、遮挡条件不满足时退出。

## 验收

压缩首尾帧和本机回执在 `.local/background/` 的独立目录。测试不写训练集。每次比较 `background`、`focusStable`、`clipStable`、`cursorUnchanged`、`steamProcessUnchanged` 和 `defaultAudioUnchanged`。光标位置变化也可能来自用户本人。所有值都反映离散采样。

`visibleOf25` 记录 5×5 个位置上最上层窗口为游戏的次数。失焦和遮挡应分别判断。`meanIntervalMs` 记录首帧之后的采样平均间隔，`elapsedMs` 包含本次捕获初始化。两项均不包含外层进程启动、校验或模型推理时间。静止界面可以有相同的 JPEG，重复时间戳会被拒绝。

公共回归用 `node --test tests/background.test.mjs`。它只验证代码与合成数据，不要求游戏运行。
