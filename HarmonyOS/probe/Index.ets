// M0 探针壳：把 Common/probe/probe.html 放进 Web 组件里跑。
// 用法见同目录 README.md。真机运行，不要用模拟器（模拟器没有可用的 WebRTC/Wi-Fi）。
import { webview } from '@kit.ArkWeb';
import { hilog } from '@kit.PerformanceAnalysisKit';

@Entry
@Component
struct Index {
  controller: webview.WebviewController = new webview.WebviewController();

  build() {
    Column() {
      Web({ src: $rawfile('probe.html'), controller: this.controller })
        .javaScriptAccess(true)
        .domStorageAccess(true)
        // resource:// 页面连 ws:// 局域网时，部分版本会按「安全上下文加载明文」拦截
        .mixedMode(MixedMode.All)
        .onPageEnd(() => {
          hilog.info(0x0000, 'duck-probe', 'probe.html loaded');
        })
        .onConsole((event) => {
          hilog.info(0x0000, 'duck-probe', 'console: %{public}s', event.message.getMessage());
          return false;
        })
        .width('100%')
        .height('100%')
    }
    .width('100%')
    .height('100%')
  }
}
