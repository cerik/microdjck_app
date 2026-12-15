/* 界面语言：中文原文 → 英文。
 *
 * 键是**渲染出来的中文片段**，不是源码里的字符串。所有界面文本都由 innerHTML 拼出来，
 * 逐条改成 `t('key')` 等于把 3500 行 app.js 重写成另一份代码；而翻译只做一件事：
 * 在文本落到 DOM 之后把它换成另一种语言。所以这里是一个「渲染后翻译层」：
 *
 *   - 长键优先，`已连接` 不会先吃掉 `已连接到`；
 *   - 一次 `String.replace` 扫完，替换进去的文本不再二次匹配；
 *   - 没写进表里的中文**原样留着** —— 半句中文好过一句翻错的话，而且
 *     `I18N.missing()` 会把漏掉的片段列出来，翻译是能一条条补的；
 *   - 机器人自己回的错误（RPC 原文、`system.logs`）不翻：那是诊断信息，翻了就查不动了。
 *     所以 `pre`、`.mono`、以及标了 `data-i18n-skip` 的节点整棵跳过。
 *
 * 语言存 `Store('lang')`：'zh' | 'en' | 'auto'，缺省 'zh'（和加这个功能之前一致）。
 */

const I18N_EN = {
  /* ── 导航 / 分区标题 ───────────────────────────────────── */
  '机器人': 'Robot',
  '技能': 'Skills',
  '驾驶': 'Drive',
  '健康': 'Health',
  '设置': 'Settings',
  '上次连接': 'Last connection',
  '附近': 'Nearby',
  '舵机总线': 'Servo bus',
  '子系统': 'Subsystems',
  '连接': 'Connection',
  '更多': 'More',
  '系统': 'System',
  '应用': 'App',
  '开发者信息': 'Developer',
  '附近的 Wi-Fi': 'Nearby Wi-Fi',
  '机器人': 'Robot',

  /* ── 语言行 ───────────────────────────────────────────── */
  '语言': 'Language',
  '界面显示语言': 'App language',
  '语言 / Language': 'Language',
  '界面文字与提示语': 'App text and messages',
  '跟随系统': 'Follow system',
  '语言已切换': 'Language switched',
  '当前': 'current',
  '· 当前会话': ' · current session',
  '当前会话': 'current session',
  '已连接过': ' connected before',
  '连接并驾驶': 'Connect and drive',
  '可能是测试图源': 'possibly a test source',

  /* ── 设置页：连接 ─────────────────────────────────────── */
  '配置 Wi-Fi': 'Configure Wi-Fi',
  '无 Wi-Fi 直连': "Duck's own hotspot",
  '蓝牙配网': 'Bluetooth setup',
  '让鸭子自己开热点，手机连它': 'Let the duck host a hotspot and join it',
  '扫描 → 连接 → 认证': 'scan → connect → authenticate',
  '鸭子不在线 —— 配置 Wi-Fi 只能走蓝牙': 'The duck is offline — configuring Wi-Fi needs Bluetooth',
  '直接配置': 'Configure now',
  '需要蓝牙': 'needs Bluetooth',
  '直连中': 'Direct',
  '已断开': 'Disconnected',

  /* ── 设置页：驾驶 / 系统 / 更多 ───────────────────────── */
  '单摇杆模式': 'Single-stick mode',
  '左摇杆斜推 = 边走边转（隐藏右摇杆）': 'Diagonal stick walks and turns (hides the right stick)',
  '显示视频统计': 'Show video stats',
  '分辨率 · fps · 编码 · rtt': 'resolution · fps · codec · rtt',
  '应用更新': 'App update',
  '机器人固件更新只走蓝牙': 'Firmware updates only go over Bluetooth',
  '固件更新只走蓝牙，需要先连上蓝牙': 'Firmware updates only go over Bluetooth — connect it first',
  '系统日志': 'System log',
  'system.logs · 最近 40 行': 'system.logs · last 40 lines',
  '重启机器人': 'Restart robot',
  'system.reboot · 约 20 秒': 'system.reboot · about 20 s',
  '连接诊断': 'Connection diagnostics',
  '四步连接链 · 原始错误': 'four-step link · raw errors',
  '关于 Microduck': 'About Microduck',
  '版本 —': 'Version —',
  '固件 —': 'Firmware —',
  '驱动 —': 'Drive —',
  '作者': 'Author',
  '邮箱': 'Email',
  '微信': 'WeChat',
  '地址': 'Address',
  '崔工（五音智能）': 'Cui (Wuyin Intelligence)',
  '上海浦东': 'Pudong, Shanghai',
  '复制': 'Copy',
  '已复制': 'copied',
  '复制失败': 'copy failed',

  /* ── 发现页 ───────────────────────────────────────────── */
  '正在读取蓝牙状态…': 'Reading Bluetooth state…',
  '正在扫描附近 · BLE 广播读取 IPv4': 'Scanning nearby · reading IPv4 from BLE adverts',
  '扫描完成 · 找到': 'Scan done · found',
  '台 Microduck（含未联网）': ' Microduck(s), including offline',
  '次': '',
  '还没有连接过机器人。': 'No robot connected yet.',
  '开机的机器人会用蓝牙广播自己的 IPv4，扫描到就能直接连。': 'A powered robot advertises its IPv4 over Bluetooth; scanning finds it.',
  '手动输入 IP（不依赖蓝牙与 mDNS）': 'Manual IP (no Bluetooth, no mDNS)',
  '填一个 IP': 'Enter an IP',
  '配网走蓝牙或局域网，固件更新只走蓝牙；驾驶只走 Wi-Fi 8443。机器人未站稳时 ': 'Provisioning goes over Bluetooth or the LAN, firmware updates only over Bluetooth; driving only over Wi-Fi 8443. While the robot is not homed ',
  '会被拒绝，界面会原样显示原因。': ' is refused; the reason is shown verbatim.',
  '正在扫描…': 'Scanning…',
  '扫描附近': 'Scan nearby',
  '还没有机器人的地址': 'no robot address yet',
  '上次失败': 'last attempt failed',
  '换个地址': 'use another address',
  '上次连接': 'Last connection',

  /* ── 配网页 ───────────────────────────────────────────── */
  '选择机器人': 'Pick a robot',
  '蓝牙': 'Bluetooth',
  '认证': 'Auth',
  '选网': 'Network',
  '未连接': 'Not connected',
  '扫描 BLE 广播': 'Scanning BLE adverts',
  '扫描 BLE（6 秒）…': 'Scanning BLE (6 s) …',
  '没扫到 Microduck 的广播，可重试': 'No Microduck advert found, try again',
  'BLE 广播': 'BLE adverts',
  '还没有扫到广播': 'no adverts yet',
  '附近还没有广播': 'nothing nearby yet',
  '没有扫到任何广播 · 机器人开机后每 5 秒广播一次，可再扫一次': 'No adverts at all · a robot advertises every 5 s after boot; scan again',
  '个广播，其中没有 Microduck · 机器人开机后每 5 秒广播一次': ' adverts, none from a Microduck · a robot advertises every 5 s after boot',
  '台 · 按信号排序': ' · sorted by signal',
  '配对 PIN（6 位数字）': 'Pairing PIN (6 digits)',
  '默认 000000': 'Default 000000',
  '认证并读取网络': 'Authenticate and list networks',
  '已认证 · 读取网络列表': 'Authenticated · listing networks',
  '个网络': ' networks',
  ' 个网络': ' networks',
  '没有网络：点上面「重新扫描」': 'No networks: tap Rescan above',
  '密码（': 'Password (',
  '（': ' (',
  '）': ')',
  '字符': 'chars',
  '显示': 'Show',
  '隐藏': 'Hide',
  '连接这个网络': 'Join this network',
  '没有合适的 Wi-Fi？让鸭子自己开热点': 'No suitable Wi-Fi? Let the duck host a hotspot',
  '预计 6–12 秒 · 失败会保留当前网络，不会把机器人踢下线。': 'About 6–12 s · a failure keeps the current network, it never leaves the robot offline.',
  '切到别的网络后，这条局域网连接会断开——那是正常的。切完在「发现」页重新找鸭子。': 'Switching networks drops this LAN connection — that is expected. Find the duck again on the Robot page.',
  '扫描走当前网络；真正下发要临时用蓝牙（手机就在旁边），密码不经过云端。配好回「发现」页重新连它。': 'Scanning uses the current network; sending the change needs Bluetooth for a moment (the phone is right there). The password never leaves your network. Reconnect from the Robot page afterwards.',
  '通过局域网扫描附近的 Wi-Fi': 'Scanning for Wi-Fi over the LAN',
  '局域网未连接': 'LAN not connected',
  '在线 · ': 'online · ',
  '鸭子不在线': 'the duck is offline',
  'Wi-Fi 密码只走蓝牙，不经过云端。配网成功后请断开蓝牙，改走 8443 驾驶。': 'Wi-Fi passwords only travel over Bluetooth, never through a cloud. Drop Bluetooth afterwards and drive over 8443.',
  '这条蓝牙链路已加密。认证还要下一步的 PIN。': 'This Bluetooth link is encrypted. Authentication still needs the PIN in the next step.',
  '这条蓝牙链路没有加密': 'This Bluetooth link is not encrypted',
  '（机器人当前不要求配对），所以 WiFi 密码在蓝牙上是明文': ' (the robot does not require pairing), so WiFi passwords travel in clear text over Bluetooth',
  '——只在家里配，别在公共场所用。认证还要下一步的 PIN。': ' — set it up at home, not on a public network. Authentication is the PIN in the next step.',
  '这个包里没有蓝牙桥': 'this build has no Bluetooth bridge',
  '这次运行的容器没有蓝牙原生桥。': 'This build has no Bluetooth native bridge.',
  '用「发现」页的手动 IP 连接，或用板子的热点 10.42.0.1。': "Use the manual IP on the Robot page, or the board's hotspot 10.42.0.1.",
  '当前不是鸿蒙容器：蓝牙不可用，请用下面的手动 IP': 'Not running inside HarmonyOS: no Bluetooth, use the manual IP below',
  '浏览器里没有蓝牙': 'no Bluetooth in this browser',
  '蓝牙未开启 · 到系统设置里打开蓝牙后重新扫描': 'Bluetooth is off · enable it in system settings and scan again',
  '蓝牙未开启': 'Bluetooth is off',
  '蓝牙已开启 · 扫描到': 'Bluetooth on · found',
  '蓝牙已开启 ·': 'Bluetooth on ·',
  '已连接': 'Connected',
  '已连上': 'Connected to ',
  '已配对': 'Paired',
  'BLE 已配对': 'BLE paired',
  'BLE 已连': 'BLE connected',
  '（系统里已配对）': ' (paired in the system)',
  '· 下一步认证': ' · next: authenticate',
  '· 链路未加密': ' · link unencrypted',
  '· 未加密': ' · unencrypted',
  '扫描并选中机器人': 'scan and pick a robot',
  '正在扫描附近': 'Scanning nearby',
  '准备连接': 'ready to connect',
  '正在读取蓝牙状态': 'Reading Bluetooth state',
  '台，先去「蓝牙配网」里选一台': ' found, pick one under Bluetooth setup first',
  '没扫到鸭子的蓝牙广播': 'No duck advertising over Bluetooth',
  '蓝牙这一步没走通': 'the Bluetooth step did not go through',
  '蓝牙链路断了：': 'Bluetooth link lost: ',
  '不依赖蓝牙与': 'no Bluetooth, no',
  '找一个': 'find a',
  '已连上。未站稳时摇杆会被拒绝，先按「站立」': 'Connected. The sticks are refused until it is homed — press Stand first.',
  '未就绪': 'not ready',
  '待配网': 'not provisioned',
  '未联网': 'offline',
  '已连网': 'on network',
  '· 已保存': ' · saved',
  '(隐藏网络)': '(hidden network)',
  '扫描失败：': 'scan failed: ',
  '认证失败：': 'authentication failed: ',
  '连接失败': 'connection failed',
  '未给出原因': 'no reason given',
  '未给原因': 'no reason given',
  '（重新点一次机器人那行）': ' (tap the robot row again)',
  '· 可以断开蓝牙去驾驶': ' · you can drop Bluetooth and drive',
  '配网成功': 'Provisioned',
  '配网成功 ·': 'provisioned · ',
  '· 等 DHCP': ' · waiting for DHCP',
  '0.0.0.0 · 未拿到地址': '0.0.0.0 · no address yet',
  '无地址': 'no address',
  '去发现页': 'Go to the Robot page',
  '知道了': 'Got it',
  '重试': 'retry',
  '重新扫描': 'Rescan',
  '刷新于': 'refreshed at',
  '已跳过': 'skipped',
  '跳过': 'skip',
  '扫到': 'found',
  '找到': 'found',

  /* ── 无 Wi-Fi 直连（热点） ─────────────────────────────── */
  '关掉热点': 'Turn the hotspot off',
  '鸭子回到它自己保存的那个 Wi-Fi': 'the duck returns to its saved Wi-Fi',
  '用蓝牙关掉': 'Turn off over Bluetooth',
  '鸭子不再开热点': 'the duck no longer hosts a hotspot',
  '鸭子已在开热点': 'the duck is hosting a hotspot',
  '没能切回去': 'could not switch back',
  '切回失败：': 'switching back failed: ',
  '开热点失败：': 'raising the hotspot failed: ',
  '开热点要在蓝牙配网页里做（那里才有 BLE 会话）': 'Raising the hotspot happens in Bluetooth setup (that is where the BLE session is)',
  '连蓝牙 …': 'Connecting Bluetooth …',
  '用蓝牙下发 net.connect …': 'Sending net.connect over Bluetooth …',
  '这一步要': 'This step needs ',
  '靠近鸭子、用蓝牙': 'the duck close by, over Bluetooth',
  '发指令 —— 换网络的指令不走这条视频连接。': ' — network changes do not travel over the video link.',
  '热点一关，手机和它的这条连接立刻断，回「发现」页重新找它。': 'Turning the hotspot off drops this connection at once; find it again on the Robot page.',
  '它回到自己保存的那个 Wi-Fi 了。这条连接会断，回「发现」页重新找它。': 'It is back on its saved Wi-Fi. This connection will drop — find it again on the Robot page.',
  '这一步要靠近鸭子、用蓝牙完成（PIN 就是「蓝牙配网」页里填的那个）：': 'This step needs the duck close by, over Bluetooth (the PIN is the one from Bluetooth setup): ',
  '。热点还在开着，手机这条连接没受影响。靠近鸭子再试，或者到「蓝牙配网」里手动连一次。': '. The hotspot is still up and this connection is unaffected. Get closer and retry, or connect manually under Bluetooth setup.',
  '接下来：① 打开手机「设置 → WLAN」连上面这个网络；② 提示「无法上网」时选': "Next: ① open the phone's Settings → WLAN and join the network above; ② when it warns about no internet choose ",
  '保持连接': 'Keep connection',
  '③ 回到 App →「发现」页 → 手动 IP 填 ': '; ③ back in the app → Robot page → manual IP ',
  '移动数据建议关掉：手机只把蜂窝地址报给 WebRTC，视频通道会建不起来。': 'Turn mobile data off: the phone only offers its cellular address to WebRTC and the video channel will not come up.',
  '鸭子重启就会停止开热点，回到它自己的 Wi-Fi —— 不会把自己关在没有网络的地方。': 'A reboot stops the hotspot and returns the duck to its own Wi-Fi — it never locks itself out of every network.',
  '这是': 'This is ',
  '鸭子自己开着的热点': "the duck's own hotspot",
  '。让它「加入」自己，热点会被顶掉、手机立刻掉线 ——': '. Telling it to join itself kills the hotspot and drops the phone instantly —',
  '想关热点请用「设置 → 无 Wi-Fi 直连」。': "To turn the hotspot off use Settings → Duck's own hotspot.",
  '· 鸭子自己的热点': " · the duck's own hotspot",

  /* ── 驾驶页 ───────────────────────────────────────────── */
  '站立': 'Stand',
  '驱动': 'Drive',
  '放松': 'Relax',
  // 主按钮上的状态（robot.init / robot.enable）：当前状态与下一步动作都写在字上
  '已站立 · 驱动': 'Standing · Drive',
  '已在坐姿 · 驱动': 'Seated · Drive',
  '驱动中 · 暂停': 'Driving · Pause',
  '站立中…': 'Standing up…',
  '正在回位 · robot.init': 'Homing · robot.init',
  '正在站立回位': 'Standing up',
  '正在站立回位 · 摇杆暂时锁住': 'Standing up · sticks locked for now',
  '正在站立回位：robot.do 会回「正在回位」': 'Standing up: robot.do answers "returning home"',
  'robot.init 已下发：约 2 秒回到站立姿态，站稳后才能按「驱动」': 'robot.init sent: about 2 s to reach the standing pose; press Drive once homed',
  'robot.init 已接受 · 正在回位（约 2 秒）…': 'robot.init accepted · homing (about 2 s)…',
  'robot.init 已接受，但机器人还没报告站稳': 'robot.init accepted, but the robot has not reported homed yet',
  'robot.init 完成 · 机器人在坐姿，按「驱动」继续': 'robot.init done · the robot is seated; press Drive to continue',
  '已下发使能 · 但策略还没在驱动（看横幅上的原因）': 'Enable sent · but the policy is not driving yet (see the banner)',
  '已加载': 'loaded',
  '未加载': 'not loaded',
  '等待视频': 'Waiting for video',
  '等待视频帧': 'Waiting for frames',
  '无摄像头 · 测试图': 'No camera · test pattern',
  '移动 · vx / vy': 'Move · vx / vy',
  '自转 · vyaw': 'Turn · vyaw',
  '控制通道 datachannel': 'control channel datachannel',
  '控制通道未建立': 'no control channel',
  '控制通道未建立 · 摇杆已禁用': 'No control channel · sticks disabled',
  '控制需要 8443 · 摇杆已禁用': 'Control needs 8443 · sticks disabled',
  '快照模式：只看得见，摇杆禁用': 'Snapshot mode: you can see, the sticks are disabled',
  '快照模式只有画面，摇杆禁用；8443 恢复后可立即切回驾驶。': 'Snapshot mode is picture-only with the sticks disabled; switch back to driving as soon as 8443 is back.',
  '以快照模式查看': 'View in snapshot mode',
  '继续驾驶': 'Resume driving',
  '退出驾驶': 'Leave driving',
  '驾驶状态未知': 'drive state unknown',
  '已站稳': 'Homed',
  '已站稳 · 未驱动': 'Homed · not driving',
  '已站稳，但策略没在驱动': 'Homed, but the policy is not driving',
  '机器人站稳了，但策略未启动：robot.move 会被接受却不会动 · 按「驱动」': 'The robot is standing, but the policy is not running: robot.move is accepted and does nothing · press Drive',
  '还没站稳': 'not homed',
  '未站稳': 'not homed',
  '还没站稳：robot.move 会被拒绝（not home yet）· 先按「站立」': 'Not homed: robot.move is refused (not home yet) · press Stand first',
  '还没站稳：robot.move 会被拒绝（not home yet）': 'Not homed: robot.move is refused (not home yet)',
  '还没站稳：robot.do 会回「正在回位」': 'Not homed: robot.do answers "returning home"',
  '策略未启动：robot.move 会被接受却不会动 · 按「驱动」': 'Policy not running: robot.move is accepted and does nothing · press Drive',
  '策略已启动 · 摇杆可以推了（机器人会动）': 'Policy is running · the sticks are live (the robot will move)',
  '策略未启动：robot.do 会回「press Start」': 'Policy not running: robot.do answers "press Start"',
  '策略已停止 · 机器人回到站立姿态': 'Policy stopped · the robot returns to standing',
  '先按「站立」': 'press Stand first',
  '已站立 · 接着按「驱动」': 'Standing · now press Drive',
  '开始驱动（robot.enable 开启）': 'Start driving (turns robot.enable on)',
  '暂停驱动（robot.enable 关闭）': 'Stop driving (turns robot.enable off)',
  'robot.enable 被拒绝': 'robot.enable refused',
  'robot.enable 失败：': 'robot.enable failed: ',
  'robot.init 失败：': 'robot.init failed: ',
  'robot.init 被拒绝：': 'robot.init refused: ',
  'robot.relax 失败：': 'robot.relax failed: ',
  'robot.relax 已下发 · 机器人会软倒': 'robot.relax sent · the robot will collapse',
  '站立 · robot.init': 'Stand · robot.init',
  '放松关节 · robot.relax': 'Relax joints · robot.relax',
  '放松关节 · robot.relax（机器人会软倒）': 'Relax joints · robot.relax (the robot collapses)',
  '机器人会通电并回到站立姿态': 'The robot powers its motors and stands up',
  '切断舵机力矩': 'cuts servo torque',
  '机器人会立刻软倒。': 'The robot goes limp immediately.',
  '要么有人在扶，要么它已经躺在地上。之后要先「站立」才能再驾驶。': 'Someone must be holding it, or it is already on the ground. Stand it up again before driving.',
  '确认支撑面平稳、周围没有人和线。': 'Check that the surface is level and nobody or cable is in the way.',
  '没站稳时不能驾驶': 'it cannot drive until it is homed',
  '确认机器人周围没有人和障碍物。': 'Make sure nobody and nothing is in the way.',
  '策略未启动': 'policy not running',
  '正在回位': 'returning home',
  '时会拒绝，原因原样显示。': ' will refuse; the reason is shown verbatim.',
  '执行中随时按 ': 'Press ',
  '；未站稳时': ' at any time; while not homed ',
  ' 会原样透出。': ' is passed through verbatim.',
  '会原样透出。': ' are passed through verbatim.',
  '协议拒绝原样透出': 'protocol refusals shown verbatim',
  '已发 robot.stop': 'robot.stop sent',
  '按了 STOP': 'STOP pressed',
  '退出驾驶': 'Leave driving',
  '链路断开：机器人已按 deadman 自停': 'Link lost: the robot stopped on deadman',
  '机器人已自行停止（deadman 500 ms）。': 'The robot stopped itself (deadman 500 ms).',
  '机器人已自行停止（deadman 500 ms）': 'The robot stopped itself (deadman 500 ms)',
  '链路断开时机器人会自行停止。': 'If the link drops the robot stops by itself.',
  '链路在建立之后断开': 'the link dropped after it came up',
  '链路失败': 'link failed',
  '还没有 health 应答': 'no health reply yet',
  '控制通道已建立但 robot.health 没回。': 'Control channel is up but robot.health answered nothing.',
  '正在执行技能 · 摇杆暂时锁住': 'Skill running · sticks locked',
  '正在执行 · ': 'Running · ',
  '机器人拒绝了这次技能': 'The robot refused that skill',
  '技能中止': 'skill aborted',
  '切换驱动前先清零': 'zero the sticks before switching drive state',
  '执行技能前先清零': 'zero the sticks before running a skill',
  '站立前先清零': 'zero the sticks before standing',
  '放松前先清零': 'zero the sticks before relaxing',
  '驾驶被拒绝': 'driving refused',
  '已接受': 'accepted',
  '正在执行': 'running',
  '执行技能': 'run skill',
  '技能': 'Skills',
  '个可用 · 点图标执行（会先确认）': ' available · tap an icon to run (it asks first)',
  '个可用': ' available',
  '点图标执行（会先确认）': 'tap an icon to run (it asks first)',
  '个可用 · 点图标执行': ' available · tap to run',
  '刷新技能': 'refresh skills',
  '已刷新技能': 'skills refreshed',
  '已刷新': 'refreshed',
  '还没有读取 · 点右上刷新': 'not read yet · refresh at the top right',
  '还没读到 robot.policies · 先看「连接诊断」里的原始回复': 'robot.policies not read yet · see the raw reply under Connection diagnostics',
  '还没读到 robot.policies': 'robot.policies not read yet',
  'robot.policies · 未读取': 'robot.policies · not read',
  'robot.policies · 只读': 'robot.policies · read only',
  'robot.skills · 0 个': 'robot.skills · 0',
  '正在读 ': 'Reading ',
  '没有加载策略': 'no policy loaded',
  '未连接控制通道：技能只能在 8443 上调（BLE 侧拒绝驾驶类调用）。': 'No control channel: skills need 8443 (BLE refuses drive calls).',
  '这台机器人': 'This robot',
  '没有技能': 'has no skills',
  '：策略集里没有技能网络，': ': the policy set carries no skill network, ',
  '这台机器人没有技能表：robot.skills 返回空。策略槽位在下面，仍然可以驾驶。': 'This robot has no skill table: robot.skills is empty. Policy slots are below; driving still works.',
  '`robot.skills` 返回空。行走、站立在顶栏，不在技能里。': 'robot.skills is empty. Walking and standing live in the top bar, not in skills.',
  '先连接机器人，再读取 robot.skills。': 'Connect to the robot before reading robot.skills.',
  '先连接机器人': 'connect to the robot first',
  '需要连接机器人': 'connect to the robot first',
  '模拟失败': 'dry-run failure',
  '确认执行': 'Run it',
  '确认放松': 'Relax',
  '确认站立': 'Stand up',
  '确认重启': 'Restart',
  '重启会让舵机断电，机器人会软倒。': 'Restarting cuts power to the servos and the robot will collapse.',
  '已下发重启': 'reboot sent',
  '这套动作只能由机器人执行': 'only the robot can run this',
  '机器人给了原因': 'the robot gave a reason',
  '这是机器人自己给的答案，没有翻译。': "This is the robot's own answer, untranslated.",
  '这是机器人自己的判断，没有翻译。': "This is the robot's own verdict, untranslated.",
  '还没有事件': 'No events yet',
  '还没有记录：连一次机器人，这里会按顺序列出四步链路里的每一步。': 'Nothing recorded yet: connect to a robot once and this lists every step of the four-step link.',
  '鸿蒙端由 ArkWeb 承载，视频与控制走 WebRTC 8443，配网走 BLE。': 'The HarmonyOS shell hosts ArkWeb; video and control use WebRTC 8443, provisioning uses BLE.',
  '个可用 · 点图标执行（会先确认）': ' available · tap an icon to run (it asks first)',
  ' 个': '',
  '等待首次应答': 'waiting for the first reply',
  '等待': 'waiting',
  '个缺席': ' missing',
  '3 组 · 无缺席': '3 groups · none missing',
  '全部': 'All',
  '正常': 'OK',
  '异常': 'error',
  '未知': 'unknown',
  '偏热': 'hot',
  '偏慢': 'slow',
  '最高': 'max',
  '板温': 'Board',
  '电池': 'Battery',
  '电量': 'Level',
  '电压': 'Voltage',
  '固件': 'Firmware',
  '电机温度': 'Motor temp',
  '°C · 均值': '°C · mean',
  '关节在线': 'joints online',
  '关节未应答：ID': 'joints not answering: ID',
  '· 查舵机线或供电': ' · check servo wiring or power',
  '· 环': ' · loop',
  '控制环': 'Control loop',
  '控制 RTT': 'Control RTT',
  '姿态正常': 'attitude OK',
  'IMU 未就绪': 'IMU not ready',
  'imu.ready = false · 姿态估计不可信': 'imu.ready = false · attitude estimate unreliable',
  '机器人自报不健康': 'the robot reports itself unhealthy',
  '— · 2 s 刷新': '— · refresh 2 s',
  '还没有读取': 'not read yet',
  '刷新': 'refresh',
  '全部': 'All',

  /* ── 技能名（daemon 内置的英文名旁边，界面显示的中文标签） ── */
  '招手': 'wave',
  '捡起': 'pick up',
  '握手': 'handshake',
  '坐/站': 'sit/stand',
  '翻滚': 'roll over',
  '站住': 'stand still',
  '左踢': 'kick left',
  '右踢': 'kick right',
  '自定义': 'custom',
  '内置': 'built-in',
  '内置 · daemon 驱动': 'built-in · run by the daemon',
  '策略库': 'policy library',
  '策略表': 'policy table',
  '没有槽位': 'no slot',
  '机器人 —': 'Robot —',
  '在线': 'online',
  '连接中': 'connecting',
  '驱动中': 'driving',
  '打开中': 'opening',
  '出帧': 'frames',
  '无画面': 'no picture',
  '未上报': 'not reported',
  '摄像头': 'Camera',
  '固件': 'Firmware',
  '版本': 'Version',
  '关闭': 'Close',
  '取消': 'Cancel',
  '空': 'Empty',
  '错误': 'Error',
  '失败：': 'failed: ',
  '未连接': 'Not connected',
  '尚未连接': 'not connected',

  /* ── 时间 / 错误文本（core.js 里生成，出现在列表和横幅里） ── */
  ' 秒前': 's ago',
  ' 分钟前': ' min ago',
  ' 小时前': ' h ago',
  ' 天前': ' d ago',
  '未知错误': 'unknown error',
  '错误 ': 'error ',
  '无错误信息': 'no error information',
  '无法序列化的错误': 'an unserialisable error',
  '空回复': 'empty reply',
  '原生调用失败': 'native call failed',
  '没有原生桥（当前不是鸿蒙容器）': 'no native bridge (not running in HarmonyOS)',
  '原生桥返回了非字符串（': 'the native bridge returned a non-string (',
  '原生桥没有方法 ': 'the native bridge has no method ',
  ' 没有回音（45 s）': ' got no reply (45 s)',
  ' 超时（': ' timed out (',
  '控制通道未打开': 'control channel is not open',
  '控制通道未建立（datachannel 未打开）': 'control channel not established (datachannel not open)',
  '信令端口未响应（8443）': 'signalling port did not answer (8443)',
  '信令连接被关闭（8443）': 'signalling connection closed (8443)',
  '信令 ': 'signalling ',
  'ICE/DTLS failed：候选对打不通': 'ICE/DTLS failed: no candidate pair works',
  'peer 消息里没有 offer': 'the peer message carries no offer',
  ' 没有到；收到过：': ' never arrived; received instead: ',
  '（什么也没有）': '(nothing)',
  '没有 producer：mediad 管线没到 PLAYING，或 8443 不是这台机器人的': 'no producer: the mediad pipeline is not PLAYING, or 8443 is not this robot',
  '右腿': 'right leg',
  '左腿': 'left leg',
  '颈 / 头 / 嘴': 'neck / head / mouth',
  '信令端口 8443': 'signalling port 8443',
  '握手': 'handshake',
  '协商': 'negotiation',
  '（含': ' (incl. ',
  ' 台 · 按信号排序': ' · sorted by signal',
  '没有解码出帧': 'no frames decoded',
  '覆盖过': 'overridden',
  '会话': 'session',
  ' 台': '',
  '台': ''
};

/* 摇杆圆盘上的四个方向：单独一张小表，按 `.cap` 元素的**整段文字**精确匹配。
   它们是一个字，走片段替换会误伤别的词（`左摇杆…`），而且这么小的位置放不下 "left"。 */
const I18N_CAPS = { '前': 'FWD', '后': 'BACK', '左': 'L', '右': 'R', '左转': '↺', '右转': '↻' };

/* 按钮上的短标签：同一个词在标题里当名词、在按钮上当动词（`连接` 是「连接」分区，
   也是那颗按钮），按元素类型分开翻，比给按钮改中文文案干净。 */
const I18N_ACTIONS = { '连接': 'Connect', '重试': 'Retry' };

const I18N = {
  KEY: 'lang',
  ATTRS: ['placeholder', 'title', 'aria-label'],
  SKIP: { SCRIPT: true, STYLE: true, PRE: true, TEXTAREA: true },
  labels: { zh: '简体中文', en: 'English', auto: '跟随系统' },

  lang: 'zh',
  re: null,
  observer: null,
  missingSet: null,

  /* ── 构建 ───────────────────────────────────────────── */

  cjk(s) { return /[\u4e00-\u9fff]/.test(s); },

  build() {
    const keys = Object.keys(I18N_EN).sort((a, b) => b.length - a.length);
    const alt = keys.map((k) => k.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|');
    this.re = new RegExp(alt, 'g');
    this.missingSet = new Set();
  },

  tr(s) {
    if (!this.cjk(s)) return s;
    if (!this.re) this.build();
    const out = s.replace(this.re, (m) => I18N_EN[m]);
    if (this.lang === 'en' && this.cjk(out)) {
      // 漏翻的片段连同前后文一起收集：`I18N.missing()` 在控制台能直接看，
      // 只给片段会在「到底哪句话没翻」上浪费一轮猜测。
      const re = /[\u4e00-\u9fff][\u4e00-\u9fff\w\s·%（）()]*/g;
      let m;
      while ((m = re.exec(out))) {
        const from = Math.max(0, m.index - 12);
        const ctx = out.slice(from, Math.min(out.length, m.index + m[0].length + 12));
        this.missingSet.add(m[0].trim() + '   ⟵ ' + ctx.replace(/\s+/g, ' '));
      }
    }
    return out;
  },

  /* ── 节点 ───────────────────────────────────────────── */

  isCap(el) { return el.classList && el.classList.contains('cap'); },

  textNode(n) {
    const cur = n.nodeValue;
    if (!cur) return;
    const parent = n.parentNode;
    if (this.lang === 'en') {
      if (!this.cjk(cur)) return;
      if (n.__out === cur) return;
      n.__zh = cur;
      const t = cur.trim();
      let out;
      if (this.isCap(parent)) out = I18N_CAPS[t] || cur;
      else if (parent && parent.tagName === 'BUTTON' && I18N_ACTIONS[t]) out = I18N_ACTIONS[t];
      else out = this.tr(cur);
      n.__out = out;
      if (out !== cur) n.nodeValue = out;
    } else {
      // 切回中文：这里**不能**用「有没有汉字」当门槛 —— 要还原的正是那些已经变成英文的节点。
      if (n.__zh !== undefined && cur === n.__out) n.nodeValue = n.__zh;
      n.__zh = undefined;
      n.__out = undefined;
    }
  },

  attr(el) {
    for (const a of this.ATTRS) {
      const v = el.getAttribute(a);
      if (v === null) continue;
      el.__zha = el.__zha || {};
      el.__outa = el.__outa || {};
      if (this.lang === 'en') {
        if (!this.cjk(v)) continue;
        if (el.__outa[a] === v) continue;
        el.__zha[a] = v;
        const out = this.tr(v);
        el.__outa[a] = out;
        if (out !== v) el.setAttribute(a, out);
      } else if (el.__zha[a] !== undefined && el.__outa[a] === v) {
        el.setAttribute(a, el.__zha[a]);
        delete el.__zha[a];
        delete el.__outa[a];
      }
    }
  },

  walk(node) {
    if (!node) return;
    if (node.nodeType === 3) { this.textNode(node); return; }
    if (node.nodeType !== 1 && node.nodeType !== 9) return;
    const el = node.nodeType === 9 ? node.documentElement : node;
    if (!el) return;
    if (el.nodeType === 1) {
      if (this.SKIP[el.tagName] || el.hasAttribute('data-i18n-skip')) return;
      if (el.classList && el.classList.contains('mono')) return;   // 机器人/用户给的原文
      this.attr(el);
    }
    for (let c = el.firstChild; c; c = c.nextSibling) this.walk(c);
  },

  observe() {
    if (this.observer) return;
    this.observer = new MutationObserver((records) => {
      for (const r of records) {
        if (r.type === 'characterData') this.textNode(r.target);
        else for (const n of r.addedNodes) this.walk(n);
      }
    });
    this.observer.observe(document.body, { subtree: true, childList: true, characterData: true });
  },

  /* ── 对外 ───────────────────────────────────────────── */

  systemLang() { return /^zh/i.test(navigator.language || '') ? 'zh' : 'en'; },

  current() {
    const saved = Store.read(this.KEY, 'zh');
    return saved === 'en' || saved === 'auto' ? saved : 'zh';
  },

  label() {
    const mode = this.current();
    return mode === 'auto' ? '跟随系统 · ' + this.labels[this.systemLang()] : this.labels[mode];
  },

  set(mode) {
    Store.write(this.KEY, mode);
    this.lang = mode === 'auto' ? this.systemLang() : (mode === 'en' ? 'en' : 'zh');
    document.documentElement.lang = this.lang === 'zh' ? 'zh-Hans' : 'en';
    this.walk(document.body);
    const left = this.missing();
    if (left.length) console.log('[i18n] untranslated:', left);
  },

  missing() { return this.missingSet ? Array.from(this.missingSet).sort() : []; },

  init() {
    if (!this.re) this.build();
    const mode = this.current();
    this.lang = mode === 'auto' ? this.systemLang() : (mode === 'en' ? 'en' : 'zh');
    document.documentElement.lang = this.lang === 'zh' ? 'zh-Hans' : 'en';
    this.walk(document.body);
    this.observe();
  }
};
