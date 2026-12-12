// Microduck 鸿蒙端：ArkWeb 承载网页（`resources/rawfile/app/`），原生只补 ArkWeb 没有的两件事 ——
// BLE 与转屏/常亮。选这条路的依据是 M0 探针：`entry/src/main/resources/rawfile/probe.html`
// 在这台机器（HarmonyOS 7.0.0.111 / ArkWeb）上 H.264 视频、datachannel、`hello`/`robot.health`
// 全部通过，而原生 ArkTS 没有可用的 WebRTC 库。

import { common } from '@kit.AbilityKit';
import { hilog } from '@kit.PerformanceAnalysisKit';
import { webview } from '@kit.ArkWeb';
import { HostApi } from '../common/HostApi';

@Entry
@Component
struct Index {
  controller: webview.WebviewController = new webview.WebviewController();
  private api: HostApi = new HostApi();

  aboutToAppear(): void {
    const context = this.getUIContext().getHostContext();
    if (context !== undefined) {
      this.api.attach(context as common.UIAbilityContext, this.controller);
    }
    this.api.setKeepScreenOn(true);
    // 调试期把 ArkWeb 的 DevTools 打开，便于用 CDP 在真机上驱动这一页做自测
    // （`hdc fport tcp:9222 localabstract:webview_devtools_remote_<pid>`）。
    // **发布前必须改成 false**：开着它，任何能执行 hdc 的人都能读到页面内容。
    webview.WebviewController.setWebDebuggingAccess(true);
  }

  build() {
    Column() {
      Web({ src: $rawfile('app/index.html'), controller: this.controller })
        .javaScriptAccess(true)
        .domStorageAccess(true)
        .fileAccess(true)
        .imageAccess(true)
        .onlineImageAccess(true)
        // resource:// 页面连 ws:// / http:// 局域网地址时会被当「安全上下文加载明文」拦掉
        .mixedMode(MixedMode.All)
        .javaScriptProxy({
          object: this.api,
          name: 'DuckNative',
          methodList: ['appInfo', 'setOrientation', 'setKeepScreenOn', 'log', 'bleState',
            'bleScan', 'bleConnect', 'bleCall', 'bleDisconnect', 'bleProbe'],
          controller: this.controller
        })
        .onPageEnd(() => {
          hilog.info(0x0000, 'duck-web', 'app/index.html loaded');
        })
        .onConsole((event) => {
          hilog.info(0x0000, 'duck-web', '%{public}s', event.message.getMessage());
          return false;
        })
        .width('100%')
        .height('100%')
    }
    .width('100%')
    .height('100%')
    .backgroundColor('#0B0F14')
  }
}
