# 构建 → 安装 → 启动 → 把 ArkWeb 的 DevTools 端口转发到本机 9222。
#
# 用法（在 HarmonyOS 目录下）：  powershell -File tools/build-install.ps1
# 之后可以用 tools/duck_cdp.py 直接驱动真实页面。
#
# 之所以要 fport：调试 socket 的名字带进程号（@webview_devtools_remote_<pid>），
# 每次重启应用都会变，所以这一步不能写死。

$ErrorActionPreference = 'Continue'

$here = Split-Path -Parent $PSScriptRoot
$devEco = 'D:\ProgramFiles\Huawei\DevEco Studio'
$hdc = "$devEco\sdk\default\openharmony\toolchains\hdc.exe"
$jbr = "$devEco\jbr"

$env:JAVA_HOME = $jbr
$env:DEVECO_SDK_HOME = "$devEco\sdk"
$env:PATH = "$jbr\bin;$devEco\tools\node;$devEco\tools\hvigor\bin;$env:PATH"

Push-Location $here
try {
    & "$devEco\tools\node\node.exe" "$devEco\tools\hvigor\bin\hvigorw.js" `
        --mode module -p product=default assembleHap --no-daemon 2>&1 |
        Select-String -Pattern 'BUILD SUCCESS|BUILD FAILED|Error Message' | Select-Object -First 6
}
finally {
    Pop-Location
}

$hap = "$here\entry\build\default\outputs\default\entry-default-signed.hap"
& $hdc install $hap 2>&1 | Select-String 'successfully|error' | Select-Object -First 2
& $hdc shell aa force-stop com.microduck.app | Out-Null
& $hdc shell 'power-shell timeout -o 6000000' | Out-Null
& $hdc shell aa start -a EntryAbility -b com.microduck.app | Out-Null
Start-Sleep -Seconds 5

$socketLine = (& $hdc shell 'cat /proc/net/unix | grep webview_devtools_remote') -join ''
if ($socketLine -match '@webview_devtools_remote_(\d+)') {
    $pidName = "webview_devtools_remote_$($Matches[1])"
    (& $hdc fport ls) | ForEach-Object { if ($_ -match 'tcp:9222\s+(\S+)') { & $hdc fport rm tcp:9222 $($Matches[1]) 2>&1 | Out-Null } }
    & $hdc fport tcp:9222 localabstract:$pidName 2>&1 | Out-Null
    "devtools: $pidName → tcp:9222"
}
else {
    'devtools: 没找到调试 socket（setWebDebuggingAccess 关了吗？）'
}
