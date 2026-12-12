// 给网页用的原生能力：BLE、屏幕方向、常亮、应用版本。
//
// 网页（`resources/rawfile/app/`）里没有蓝牙和转屏 API，ArkWeb 也不提供 Web Bluetooth，
// 所以这两类能力只能从原生侧开一个口子。
//
// **为什么是「请求号 + 回调」而不是 Promise**：`javaScriptProxy` 的 `asyncMethodList`
// 在这台机器的 ArkWeb（26.0.0）上并不会把返回值包成 Promise —— 实测
// `typeof DuckNative.bleScan(50)` 是 `number` 而不是 `object`。所以异步方法一律改成
// 「JS 递一个请求号 → 原生干完活 → runJavaScript 调 window.__duckResolve(id, json)」，
// 这条路不依赖任何版本特性。
//
// 所有回复都是 `{ok, error, data}` 三段，data 是一段 JSON 文本：协议形状由网页解析，
// 原生不重复实现一遍 proto。

import { abilityAccessCtrl, bundleManager, common, Permissions } from '@kit.AbilityKit';
import { BusinessError } from '@kit.BasicServicesKit';
import { hilog } from '@kit.PerformanceAnalysisKit';
import { window } from '@kit.ArkUI';
import { webview } from '@kit.ArkWeb';
import { BleCentral, BridgeReply } from './BleCentral';

const DOMAIN: number = 0x0000;
const TAG: string = 'duck-host';

export class HostApi {
  private ble: BleCentral = new BleCentral();
  private context: common.UIAbilityContext | null = null;
  private controller: webview.WebviewController | null = null;
  private infoCache: string = '';
  private permissionAsked: boolean = false;

  attach(context: common.UIAbilityContext, controller: webview.WebviewController): void {
    this.context = context;
    this.controller = controller;
  }

  private lastWindow(): Promise<window.Window> {
    const ctx = this.context;
    if (ctx === null) {
      return Promise.reject(new Error('没有窗口上下文'));
    }
    return window.getLastWindow(ctx);
  }

  /** 把结果送回网页。请求号由网页生成，这里只负责按号回填。 */
  private deliver(requestId: number, payload: string): void {
    const controller = this.controller;
    if (controller === null) {
      hilog.warn(DOMAIN, TAG, 'deliver: 没有 controller');
      return;
    }
    const script = `window.__duckResolve && window.__duckResolve(${requestId}, ${JSON.stringify(payload)})`;
    controller.runJavaScript(script).catch((e: BusinessError) => {
      hilog.warn(DOMAIN, TAG, 'runJavaScript: %{public}s', e.message);
    });
  }

  private fail(requestId: number, message: string): void {
    this.deliver(requestId, BridgeReply.fail(message));
  }

  /* ── 同步方法 ─────────────────────────────────────────── */

  appInfo(): string {
    if (this.infoCache.length > 0) {
      return this.infoCache;
    }
    let version = '—';
    let code = 0;
    try {
      const info = bundleManager.getBundleInfoForSelfSync(
        bundleManager.BundleFlag.GET_BUNDLE_INFO_WITH_APPLICATION);
      version = info.versionName;
      code = info.versionCode;
    } catch (e) {
      hilog.warn(DOMAIN, TAG, 'bundleInfo: %{public}s', JSON.stringify(e as BusinessError));
    }
    this.infoCache = `{"version":${JSON.stringify(version)},"code":${code},"bundle":"com.microduck.app"}`;
    return this.infoCache;
  }

  /** `landscape` 只在驾驶页用；其余页回 `portrait`（`ui-spec.md` §2.2）。 */
  setOrientation(mode: string): void {
    this.lastWindow().then((win: window.Window) => {
      const orientation = mode === 'landscape'
        ? window.Orientation.LANDSCAPE
        : window.Orientation.PORTRAIT;
      win.setPreferredOrientation(orientation).catch((e: BusinessError) => {
        hilog.warn(DOMAIN, TAG, 'orientation: %{public}s', e.message);
      });
      // 横屏驾驶时隐掉系统栏，视频才真的满屏；竖屏恢复。
      const bars: Array<'status' | 'navigation'> = mode === 'landscape' ? [] : ['status', 'navigation'];
      win.setWindowSystemBarEnable(bars).catch((e: BusinessError) => {
        hilog.warn(DOMAIN, TAG, 'systemBar: %{public}s', e.message);
      });
      win.setWindowLayoutFullScreen(mode === 'landscape').catch((e: BusinessError) => {
        hilog.warn(DOMAIN, TAG, 'fullScreen: %{public}s', e.message);
      });
    }).catch((e: BusinessError) => {
      hilog.warn(DOMAIN, TAG, 'getLastWindow: %{public}s', e.message);
    });
  }

  setKeepScreenOn(on: boolean): void {
    this.lastWindow().then((win: window.Window) => {
      win.setWindowKeepScreenOn(on).catch((e: BusinessError) => {
        hilog.warn(DOMAIN, TAG, 'keepScreenOn: %{public}s', e.message);
      });
    }).catch((e: BusinessError) => {
      hilog.warn(DOMAIN, TAG, 'keepScreenOn win: %{public}s', e.message);
    });
  }

  log(tag: string, message: string): void {
    hilog.info(DOMAIN, TAG, '[%{public}s] %{public}s', tag, message);
  }

  bleState(): string {
    return this.ble.state();
  }

  /* ── 异步方法（请求号 + 回调） ─────────────────────────── */

  bleScan(requestId: number, ms: number): void {
    this.ensureBlePermission()
      .then((): Promise<string> => this.ble.scan(ms))
      .then((result: string) => this.deliver(requestId, result))
      .catch((e: BusinessError) => this.fail(requestId, `扫描异常：${e.message}`));
  }

  /** `ACCESS_BLUETOOTH` 是 user_grant 权限：不申请，扫描会直接失败。第一次用到时问一次。 */
  private async ensureBlePermission(): Promise<void> {
    if (this.permissionAsked) {
      return;
    }
    this.permissionAsked = true;
    const ctx = this.context;
    if (ctx === null) {
      return;
    }
    try {
      const manager = abilityAccessCtrl.createAtManager();
      const permissions: Array<Permissions> = ['ohos.permission.ACCESS_BLUETOOTH'];
      const answer = await manager.requestPermissionsFromUser(ctx, permissions);
      hilog.info(DOMAIN, TAG, '蓝牙权限：%{public}s', JSON.stringify(answer.authResults));
    } catch (e) {
      hilog.warn(DOMAIN, TAG, 'requestPermissionsFromUser: %{public}s', JSON.stringify(e as BusinessError));
    }
  }

  bleConnect(requestId: number, deviceId: string, name: string): void {
    this.ble.connect(deviceId, name)
      .then((result: string) => this.deliver(requestId, result))
      .catch((e: BusinessError) => this.fail(requestId, `连接异常：${e.message}`));
  }

  /** 自测：`getServices()` 到底什么时候给表、什么时候报 2900099。自己连接、自己断开。 */
  bleProbe(requestId: number, deviceId: string): void {
    this.ble.probeServices(deviceId)
      .then((result: string) => this.deliver(requestId, result))
      .catch((e: BusinessError) => this.fail(requestId, `probe 异常：${e.message}`));
  }

  bleCall(requestId: number, method: string, paramsJson: string, timeoutMs: number): void {
    this.ble.call(method, paramsJson, timeoutMs)
      .then((result: string) => this.deliver(requestId, result))
      .catch((e: BusinessError) => this.fail(requestId, `${method} 异常：${e.message}`));
  }

  bleDisconnect(requestId: number): void {
    this.ble.disconnect()
      .then((result: string) => this.deliver(requestId, result))
      .catch((e: BusinessError) => this.fail(requestId, `断开异常：${e.message}`));
  }
}
