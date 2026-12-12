// BLE 中央设备：扫描 → 配对 → 认证 → net.* 配网。
//
// 依据 `Common/docs/ble-provisioning.md`：
//   - 扫描**不按 service 过滤**（带过滤会漏掉已配对设备），结果里自己按 6f5d2a10-… 判别；
//   - RPC 是**同一个特征**既写又订阅（6f5d2a11-…），分帧是 NDJSON，换行即帧边界；
//   - btd 把该特征标成 encrypt_read，读它会触发系统配对 —— 所以「读成功」就是「链路已加密」。
//
// 与 Android 版的关键差别（`Android/.../BleClient.kt` 上吃过两次亏）：这里的写类型只有
// WRITE / WRITE_NO_RESPONSE 两种，SDK 用特征自身的 characteristicValue 承载数据，
// 写之前必须先赋值，否则会静默写空。

import { access, ble, connection } from '@kit.ConnectivityKit';import { BusinessError } from '@kit.BasicServicesKit';
import { util } from '@kit.ArkTS';
import { hilog } from '@kit.PerformanceAnalysisKit';

const DOMAIN: number = 0x0000;
const TAG: string = 'duck-ble';

export const DUCK_SERVICE: string = '6f5d2a10-3b47-4c8e-9a1f-2d7e8c4b6019';
export const DUCK_RPC: string = '6f5d2a11-3b47-4c8e-9a1f-2d7e8c4b6019';

const COMPANY_ID: number = 0xffff;
const EXTENDED_MARK: number = 0x01;
const STATE_CONNECTED: number = 2;
const STATE_DISCONNECTED: number = 0;

/** 桥接返回值：ok/error 是给 JS 看的判决，data 是一段 JSON 文本（字符串，不是对象）。 */
export class BridgeReply {
  ok: boolean = false;
  error: string = '';
  data: string = '';

  static fail(message: string): string {
    const reply = new BridgeReply();
    reply.ok = false;
    reply.error = message;
    return JSON.stringify(reply);
  }

  static pass(data: string): string {
    const reply = new BridgeReply();
    reply.ok = true;
    reply.data = data;
    return JSON.stringify(reply);
  }
}

interface PendingCall {
  resolve: (text: string) => void;
  reject: (err: Error) => void;
  timer: number;
}

class ScanHit {
  id: string = '';
  name: string = '';
  rssi: number = 0;
  ip: string = '';
  extended: boolean = false;
  duck: boolean = false;
  adv: string = '';
}

class ScanKey {
  id: string = '';
  name: string = '';
  ip: string = '';
  extended: boolean = false;
  rssi: number = 0;
}

/** AD 结构：[len][type][payload…]。找 type=0xFF（厂商自定义），按 company id 取 4 字节 IPv4。 */
function decodeAddress(data: ArrayBuffer): string {
  const bytes = new Uint8Array(data);
  let i = 0;
  while (i < bytes.length) {
    const len = bytes[i];
    if (len === 0) {
      break;
    }
    if (i + 1 >= bytes.length) {
      break;
    }
    const type = bytes[i + 1];
    if (type === 0xff && len >= 6 && i + 7 < bytes.length) {
      const company = bytes[i + 2] | (bytes[i + 3] << 8);
      if (company === COMPANY_ID) {
        const a = bytes[i + 4];
        const b = bytes[i + 5];
        const c = bytes[i + 6];
        const d = bytes[i + 7];
        const extended = len === 7 && i + 8 < bytes.length && bytes[i + 8] === EXTENDED_MARK;
        if (a === 0 && b === 0 && c === 0 && d === 0) {
          return '0.0.0.0';
        }
        return `${a}.${b}.${c}.${d}${extended ? '|ext' : ''}`;
      }
    }
    i += len + 1;
  }
  return '';
}

/** 128-bit service UUID 在空口上是小端。 */
function advertisesService(raw: Uint8Array): boolean {
  const wanted = DUCK_SERVICE.replace(/-/g, '').toLowerCase();
  let i = 0;
  while (i < raw.length) {
    const len = raw[i];
    if (len === 0 || i + 1 >= raw.length) {
      break;
    }
    if (raw[i + 1] === 0x07 && len >= 17 && i + 17 < raw.length) {
      let hex = '';
      for (let k = 0; k < 16; k++) {
        hex += raw[i + 2 + (15 - k)].toString(16).padStart(2, '0');
      }
      if (hex === wanted) {
        return true;
      }
    }
    i += len + 1;
  }
  return false;
}

function sleep(ms: number): Promise<void> {
  return new Promise<void>((resolve: () => void) => {
    setTimeout(resolve, ms);
  });
}

function describe(e: Object): string {
  const err = e as BusinessError;
  if (err !== undefined && err.code !== undefined) {
    return `${err.code} ${err.message}`;
  }
  // 普通 Error 的 message 是不可枚举属性，`JSON.stringify` 会给出 `{}` —— 之前真机上就出现过
  // 「第一次连接没成：{}」，等于什么都没说。
  const asError = e as Error;
  if (asError !== undefined && asError.message !== undefined && asError.message.length > 0) {
    return asError.message;
  }
  try {
    const text = JSON.stringify(e);
    return text === undefined ? String(e) : text;
  } catch (jsonError) {
    return String(e);
  }
}

export class BleCentral {
  private client: ble.GattClientDevice | null = null;
  private rpc: ble.BLECharacteristic | null = null;
  private deviceId: string = '';
  private rx: Uint8Array = new Uint8Array(0);
  private nextId: number = 1;
  private pending: Map<number, PendingCall> = new Map<number, PendingCall>();
  private mtu: number = 23;
  private connected: boolean = false;
  /** 这一次连接里 RPC 特征是否读通过。读通过 = 可以收发，和配对与否无关。 */
  private rpcReadable: boolean = false;
  private connectWaiter: PendingCall | null = null;
  private scanBound: boolean = false;
  private scanning: boolean = false;
  private hits: Map<string, ScanHit> = new Map<string, ScanHit>();
  private writeQueue: Promise<void> = Promise.resolve();
  private pairWaiter: ((value: string) => void) | null = null;
  private bondListenersBound: boolean = false;
  private lastBondState: number = -1;

  /** 蓝牙开关状态，给发现页显示「蓝牙未开启」而不是「扫不到设备」。 */
  state(): string {
    let on = false;
    let code = 0;
    try {
      const status = access.getState();
      on = status === access.BluetoothState.STATE_ON;
      code = status as number;
    } catch (e) {
      code = -1;
    }
    return `{"on":${on},"state":${code}}`;
  }

  /** 起一次扫描（不等待）。三种写法逐个降级，返回用了哪一种。 */
  private startScanRaw(): string {
    const empty: Array<ble.ScanFilter> = [];
    const options: ble.ScanOptions = {
      dutyMode: ble.ScanDuty.SCAN_MODE_LOW_LATENCY,
      matchMode: ble.MatchMode.MATCH_MODE_AGGRESSIVE
    };
    const filter: ble.ScanFilter = { serviceUuid: DUCK_SERVICE };
    const one: Array<ble.ScanFilter> = [filter];
    const attempts: Array<ScanAttempt> = [
      { name: 'no-filter+options', run: () => ble.startBLEScan(empty, options) },
      { name: 'no-filter', run: () => ble.startBLEScan(empty) },
      { name: 'service-filter', run: () => ble.startBLEScan(one, options) }
    ];
    let failure = '';
    for (let i = 0; i < attempts.length; i++) {
      try {
        attempts[i].run();
        return attempts[i].name;
      } catch (e) {
        failure = describe(e);
      }
    }
    throw new Error(failure);
  }

  private stopScanRaw(): void {
    try {
      ble.stopBLEScan();
    } catch (e) {
      hilog.warn(DOMAIN, TAG, 'stopBLEScan: %{public}s', describe(e));
    }
  }

  private endWarmScan(): void {
    this.scanning = false;
    this.stopScanRaw();
  }

  async scan(ms: number): Promise<string> {
    // **不能因为 `this.scanning` 为 true 就拒绝。** 这个标志和系统里真实的那次扫描一旦失步
    // （上一次 `connect()` 提前返回、或 `stopBLEScan` 没生效），拒绝就会永久持续：每次点扫描
    // 都回「扫描已在进行」，只能杀掉 App 才恢复。真机上就卡在这儿。
    // 所以这里强制接管：先停掉可能残留的那次扫描，再起自己的。
    this.scanning = false;
    this.stopScanRaw();
    await sleep(300);

    this.bindScanListener();
    this.hits.clear();
    this.scanning = true;
    let variant = '';
    try {
      variant = this.startScanRaw();
    } catch (e) {
      // 一次失败也可能只是上一次 stop 还没落到驱动里：停掉、等一下、再来一次。
      this.stopScanRaw();
      await sleep(400);
      try {
        variant = this.startScanRaw();
      } catch (e2) {
        this.scanning = false;
        return BridgeReply.fail(`扫描失败：${describe(e2)}`);
      }
    }

    await sleep(ms);
    this.scanning = false;
    this.stopScanRaw();

    const out: ScanHit[] = [];
    this.hits.forEach((hit: ScanHit) => {
      out.push(hit);
    });
    hilog.info(DOMAIN, TAG, 'scan %{public}s → %{public}d 台', variant, out.length);
    return BridgeReply.pass(JSON.stringify({ variant: variant, hits: out }));
  }

  private bindScanListener(): void {
    if (this.scanBound) {
      return;
    }
    ble.on('BLEDeviceFind', (results: Array<ble.ScanResult>) => {
      if (!this.scanning) {
        return;
      }
      results.forEach((result: ble.ScanResult) => {
        const raw = new Uint8Array(result.data);
        const hit = new ScanHit();
        hit.id = result.deviceId;
        hit.name = result.deviceName === undefined || result.deviceName.length === 0
          ? '' : result.deviceName;
        hit.rssi = result.rssi;
        const ip = decodeAddress(result.data);
        hit.extended = ip.endsWith('|ext');
        hit.ip = hit.extended ? ip.substring(0, ip.length - 4) : ip;
        hit.duck = advertisesService(raw) || hit.ip.length > 0;
        let hex = '';
        for (let i = 0; i < raw.length; i++) {
          hex += raw[i].toString(16).padStart(2, '0');
        }
        hit.adv = hex;
        const known = this.hits.get(hit.id);
        if (known === undefined || hit.rssi > known.rssi) {
          this.hits.set(hit.id, hit);
        }
      });
    });
    this.scanBound = true;
  }

  /**
   * 显式配对。
   *
   * **为什么不能指望 read 触发配对**：btd 把 RPC 特征标成 `encrypt_read`，BlueZ 那边的设计是
   * 「未配对的中端去读，会收到 insufficient authentication，于是当场开始配对」。Android 是这么
   * 走的。HarmonyOS 不这么走：它把失败原样抛回来（`2900007 Inner error` / `2900099`），配对
   * 根本不会开始；而 BlueZ 在 `device_attach_att` 里给 ATT socket 设安全等级会直接失败
   * （板子 journal：`setsockopt(BT_SECURITY): Invalid argument` + 内核
   * `hci0: security requested but not available`），随后 btd 那侧断开（HCI `0x13 PEER_USER`），
   * 表现就是「连上 4 秒后掉线，然后服务发现 0 个」。
   *
   * 所以配对必须自己发起，而且要在读特征**之前**。
   */
  private bindBondListeners(): void {
    if (this.bondListenersBound) {
      return;
    }
    this.bondListenersBound = true;
    try {
      connection.on('bondStateChange', (data: connection.BondStateParam) => {
        this.lastBondState = data.state as number;
        hilog.info(DOMAIN, TAG, 'bondStateChange %{public}d', data.state as number);
        if (data.state === connection.BondState.BOND_STATE_BONDED) {
          this.settleBond('bonded');
        } else if (data.state === connection.BondState.BOND_STATE_BONDING) {
          // 让上层知道「配对真的开始了」。有了这个信号，等配对就可以分成两段：
          // 先等 5 s 看配对会不会起来，起来了才等满 60 s 让人去点系统框。
          this.settleBond('bonding');
        } else if (data.state === connection.BondState.BOND_STATE_INVALID) {
          this.settleBond('none');
        }
      });
    } catch (e) {
      hilog.warn(DOMAIN, TAG, 'on(bondStateChange): %{public}s', describe(e));
    }
    try {
      // **`pinRequired` 只能记，不能答。**
      //
      // 这一条是这轮排查花掉最多时间的结论，值得写下来：
      //
      //   * `setDevicePairingConfirmation` 要 `ohos.permission.MANAGE_BLUETOOTH`（system_core
      //     级，普通应用拿不到）→ 真机回 `201 Permission denied`；
      //   * `setDevicePinCode(pin)` 会把这轮配对当成 **passkey entry**，而 btd 的 agent 是
      //     `NoInputNoOutput`（just-works），两边对不上 → `SMP: Pairing Failed`；
      //   * 正确的那条路是**系统自己弹的「蓝牙配对请求」框**，由人来点「配对」。btmon 里看到的是
      //     `Pairing Request → Public Key → Confirm → Random → MGMT User Confirmation`，
      //     点完之后 `bondStateChange 2`。所以这里唯一要做的是别插手，把 `pin` 打出来备查。
      connection.on('pinRequired', (data: connection.PinRequiredParam) => {
        hilog.info(DOMAIN, TAG, 'pinRequired %{public}s pin=%{public}d 位（等用户点系统配对框）',
          data.deviceId, data.pinCode.length);
      });
    } catch (e) {
      hilog.warn(DOMAIN, TAG, 'on(pinRequired): %{public}s', describe(e));
    }
  }

  private settleBond(outcome: string): void {
    const waiter = this.pairWaiter;
    if (waiter !== null) {
      this.pairWaiter = null;
      waiter(outcome);
    }
  }

  /** 这次扫描里记下的名字（btd 重建后地址会变，名字不变）。 */
  private nameOf(deviceId: string): string {
    const hit = this.hits.get(deviceId);
    return hit === undefined ? '' : hit.name;
  }

  /**
   * 重新扫一次，按**名字**找同一个机器人的新地址。
   *
   * 会变的只有地址：btd 每个会话结束（或重启）都注销并重建 GATT 应用，控制器给它一个新的
   * 随机地址。名字（`duck-4feb`）是广播里的，不变。
   */
  private async resolveFreshAddress(name: string, staleId: string, waitMs: number): Promise<string> {
    if (name.length === 0) {
      return staleId;
    }
    this.bindScanListener();
    this.scanning = true;
    try {
      this.startScanRaw();
    } catch (e) {
      hilog.warn(DOMAIN, TAG, '重扫没起来：%{public}s', describe(e));
    }
    await sleep(waitMs);
    let best = '';
    let bestRssi = -1000;
    this.hits.forEach((hit: ScanHit) => {
      if (hit.name === name && hit.rssi > bestRssi) {
        best = hit.id;
        bestRssi = hit.rssi;
      }
    });
    hilog.info(DOMAIN, TAG, '重扫 name=%{public}s → %{public}s rssi=%{public}d',
      name, best.length > 0 ? best : '(none)', bestRssi);
    return best.length > 0 ? best : staleId;
  }

  /**
   * 等配对完成。
   *
   * **这里不再自己调 `pairDevice`。** btd 一连接就发 SMP Security Request，HarmonyOS 收到后
   * 自己弹「蓝牙配对请求」。再调 `pairDevice` 会**再弹一次**（用户看到的就是两个框），而且
   * 先调的那次往往直接回 `2900099 Operation failed`。
   *
   * 所以这里只做两件事：读一次状态，然后等 `bondStateChange`。
   */
  private async waitBond(deviceId: string, timeoutMs: number): Promise<string> {
    try {
      if (connection.getPairState(deviceId) === connection.BondState.BOND_STATE_BONDED) {
        return 'bonded';
      }
    } catch (e) {
      hilog.warn(DOMAIN, TAG, 'getPairState: %{public}s', describe(e));
    }
    this.bindBondListeners();
    return await new Promise<string>((resolve: (v: string) => void) => {
      const timer = setTimeout(() => {
        this.pairWaiter = null;
        hilog.warn(DOMAIN, TAG, '等配对超时（%{public}d ms）', timeoutMs);
        resolve('timeout');
      }, timeoutMs);
      this.pairWaiter = (value: string) => {
        clearTimeout(timer);
        resolve(value);
      };
    });
  }

  /** 连接后如果链路被配对流程重建过，这里补一次。返回 '' 表示已连上。 */
  private async reopen(client: ble.GattClientDevice, ms: number): Promise<string> {
    if (this.connected) {
      return '';
    }
    try {
      client.connect();
    } catch (e) {
      return `重连失败：${describe(e)}`;
    }
    return await this.waitConnected(ms);
  }

  private waitConnected(ms: number): Promise<string> {
    return new Promise<string>((resolve: (t: string) => void, reject: (e: Error) => void) => {
      const timer = setTimeout(() => {
        this.connectWaiter = null;
        reject(new Error(`BLE 连接超时（${ms} ms）`));
      }, ms);
      this.connectWaiter = { resolve: resolve, reject: reject, timer: timer };
    });
  }

  async connect(deviceId: string, name: string): Promise<string> {
    await this.disconnect();
    this.deviceId = deviceId;
    this.rx = new Uint8Array(0);
    this.mtu = 23;
    hilog.info(DOMAIN, TAG, 'connect 开始 deviceId=%{public}s name=%{public}s', deviceId, name);

    // 连接期间必须**保持扫描**：HarmonyOS 把「这个地址是随机地址」这件事放在扫描缓存里，
    // 扫描一停，`createGattClientDevice` 就按 public 去连，CONNECT_IND 发给一个没人拥有的
    // 地址，表现是 state 永远停在 CONNECTING 直到超时（机器人侧连 HCI 事件都没有）。
    this.bindScanListener();
    this.scanning = true;
    this.rpcReadable = false;
    try {
      this.startScanRaw();
    } catch (e) {
      hilog.warn(DOMAIN, TAG, '连接前扫描没起来：%{public}s', describe(e));
    }
    await sleep(1500);

    // **一定用刚扫到的最新地址**，不管调用方给的是不是旧的。btd 重启或会话结束都会让 BLE
    // 地址换一个；拿上一条列表里的旧地址去连，轻则「state 停在 CONNECTING 十秒超时」，
    // 重则连上一份已经失效的句柄表，读特征回 `2900007 Inner error`（真机上都见过）。
    const fresh = await this.resolveFreshAddress(name, deviceId, 1500);
    if (fresh !== deviceId) {
      hilog.info(DOMAIN, TAG, '用新地址 %{public}s 代替 %{public}s', fresh, deviceId);
      deviceId = fresh;
      this.deviceId = fresh;
    }

    const attach = (id: string): ble.GattClientDevice => {
      const c = ble.createGattClientDevice(id);
      this.client = c;
      c.on('BLEConnectionStateChange', (state: ble.BLEConnectionChangeState) => {
        hilog.info(DOMAIN, TAG, 'state=%{public}d reason=%{public}d', state.state, state.reason);
        if (state.state === STATE_CONNECTED) {
          this.connected = true;
          if (this.connectWaiter !== null) {
            const waiter = this.connectWaiter;
            this.connectWaiter = null;
            clearTimeout(waiter.timer);
            waiter.resolve('');
          }
        } else if (state.state === STATE_DISCONNECTED) {
          this.connected = false;
          if (this.connectWaiter !== null) {
            const waiter = this.connectWaiter;
            this.connectWaiter = null;
            clearTimeout(waiter.timer);
            waiter.reject(new Error(`BLE 连接被拒绝（reason ${state.reason}）`));
          }
        }
      });
      c.on('BLEMtuChange', (mtu: number) => {
        hilog.info(DOMAIN, TAG, 'mtu=%{public}d', mtu);
        if (mtu > this.mtu) {
          this.mtu = mtu;
        }
      });
      c.on('BLECharacteristicChange', (changed: ble.BLECharacteristic) => {
        this.onNotify(changed);
      });
      return c;
    };

    let client = attach(deviceId);
    const waitConnected = (ms: number): Promise<string> => this.waitConnected(ms);

    try {
      client.connect();
      hilog.info(DOMAIN, TAG, 'connect() 已调用');
      await waitConnected(10000);
      hilog.info(DOMAIN, TAG, 'GATT 已连接');
      this.endWarmScan();
    } catch (e) {
      // **不要 `pairDevice`，要重新扫。** btd 每结束一次会话就注销并重建 GATT 应用，BLE 地址
      // 随之换一个；用刚失效的地址去 connect，表现就是 state 永远停在 CONNECTING（真机：
      // 10 s 超时，机器人侧连 HCI 事件都没有）。配对更不能在这里做 —— 那会弹第二个系统框。
      const name = this.nameOf(deviceId);
      hilog.warn(DOMAIN, TAG, '第一次连接没成：%{public}s（name=%{public}s）', describe(e), name);
      const freshLate = await this.resolveFreshAddress(name, deviceId, 2500);
      if (freshLate === deviceId) {
        this.endWarmScan();
        await this.disconnect();
        return BridgeReply.fail(`连接没成：${describe(e)}`);
      }
      hilog.info(DOMAIN, TAG, '地址变了：%{public}s → %{public}s', deviceId, freshLate);
      try {
        client.close();
      } catch (closeError) {
        hilog.warn(DOMAIN, TAG, '关旧 client: %{public}s', describe(closeError));
      }
      client = attach(freshLate);
      try {
        client.connect();
        await waitConnected(10000);
        deviceId = freshLate;
        this.deviceId = freshLate;
        hilog.info(DOMAIN, TAG, '新地址已连上 %{public}s', freshLate);
        this.endWarmScan();
      } catch (retryError) {
        this.endWarmScan();
        await this.disconnect();
        return BridgeReply.fail(`重新扫描后仍连不上：${describe(retryError)}`);
      }
    }

    try {
      client.setBLEMtuSize(517);
    } catch (e) {
      hilog.warn(DOMAIN, TAG, 'setBLEMtuSize: %{public}s', describe(e));
    }

    // `bond` 只在真的需要加密链路时才被填（见下面读特征那段）。btd 用 `--no-pairing` 跑时
    // 特征没有加密标志，整条路根本不涉及配对，这里就一直是 'not-needed'。
    let bond = 'not-needed';

    try {
      // **先等 2 秒再第一次调 `getServices()`。** 这是真机量出来的结论（`DuckDiag.bleProbe`
    // 的 t2s/t3s/t6s/t12s/t18s 五轮全都 4 个服务、6–16 ms，而 connect() 里连着调就是 0 个 + 2900099）：
      // HarmonyOS 在链路建立后自己会做一次发现，1~2 s 内完成并把结果放缓存；缓存还没填的时候调
      // `getServices()`，它**立刻返回空**并把发现重启，紧接着的第二次调用就撞上这次重启 →
      // `2900099 Operation failed`。以前「调一次等 6 s 再调第二次」正好踩在这个坑上。
      await sleep(2000);
      let services: Array<ble.GattService> = [];
      let service: ble.GattService | undefined = undefined;
      for (let round = 0; round < 4 && service === undefined; round++) {
        try {
          services = await client.getServices();
          hilog.info(DOMAIN, TAG, 'getServices 第 %{public}d 轮：%{public}d 个', round + 1, services.length);
          service = services.find((s: ble.GattService) => s.serviceUuid.toLowerCase() === DUCK_SERVICE);
        } catch (e) {
          hilog.warn(DOMAIN, TAG, 'getServices 第 %{public}d 轮抛错：%{public}s', round + 1, describe(e));
        }
        if (service === undefined) {
          // 2 s 是能过的最小间隔；比这更密就是在打断上一次发现。
          await sleep(2000);
        }
      }
      if (service === undefined) {
        const uuids: string[] = [];
        for (let i = 0; i < services.length; i++) {
          uuids.push(services[i].serviceUuid);
        }
        await this.disconnect();
        return BridgeReply.fail(`服务 ${DUCK_SERVICE} 不在（发现 ${services.length} 个：${uuids.join(',')}）`);
      }
      const characteristic = service.characteristics.find(
        (c: ble.BLECharacteristic) => c.characteristicUuid.toLowerCase() === DUCK_RPC);
      if (characteristic === undefined) {
        await this.disconnect();
        return BridgeReply.fail('RPC 特征不在');
      }
      this.rpc = characteristic;

      // 先读一次、不带副作用地重试几次：`2900007 Inner error` 在真机上既可能是「要加密」，
    // 也可能只是一次瞬时失败。真机上见过的瞬时失败重试一次就过。
      let readError = '';
      for (let attempt = 0; attempt < 3 && readError === '' && !this.rpcReadable; attempt++) {
        try {
          await client.readCharacteristicValue(characteristic);
          this.rpcReadable = true;
        } catch (e) {
          readError = describe(e);
          hilog.warn(DOMAIN, TAG, 'read 第 %{public}d 次没成：%{public}s', attempt + 1, readError);
          if (attempt < 2) {
            await sleep(1200);
          }
        }
      }

      if (!this.rpcReadable) {
        // 读不到有两种可能：链路要加密，或者只是一次瞬时失败。先给 5 s 看配对会不会起来
        // （btd 跑 `--insecure-no-pairing` 时永远不会起来，那就别干等 60 s）。
        let early = await this.waitBond(deviceId, 5000);
        hilog.info(DOMAIN, TAG, '读失败后的第一段等待：%{public}s', early);
        if (early === 'bonding') {
          // 真的开始配对了才值得等 —— 而且这时候用户要在**手机上**点系统框。
          early = await this.waitBond(deviceId, 30000);
          hilog.info(DOMAIN, TAG, '配对结果：%{public}s', early);
        }
        bond = early;
        if (bond !== 'bonded') {
          await this.disconnect();
          const why = bond === 'none'
            ? '手机上的「蓝牙配对请求」被取消或失败了。'
            : (bond === 'timeout' ? '这台机器人的蓝牙不需要配对，但特征读不到 —— 多半是手机里留着它的旧配对记录，去系统「设置 → 蓝牙」里删掉再试。' : '');
          return BridgeReply.fail(`读不到 RPC 特征：${readError}。${why}`);
        }
        // 配对会把链路断掉重建：需要时补一次连接，再读。
        if (!this.connected) {
          this.scanning = true;
          try {
            this.startScanRaw();
          } catch (e) {
            hilog.warn(DOMAIN, TAG, '重连前扫描没起来：%{public}s', describe(e));
          }
          await sleep(1200);
          const reopened = await this.reopen(client, 15000);
          this.endWarmScan();
          if (reopened !== '') {
            await this.disconnect();
            return BridgeReply.fail(`配对后重连失败：${reopened}`);
          }
        }
        readError = '';
        for (let attempt = 0; attempt < 3 && !this.rpcReadable; attempt++) {
          try {
            await client.readCharacteristicValue(characteristic);
            this.rpcReadable = true;
          } catch (e) {
            readError = describe(e);
            await sleep(800 + attempt * 700);
          }
        }
        if (!this.rpcReadable) {
          await this.disconnect();
          return BridgeReply.fail(`配对成功但仍读不到 RPC 特征：${readError}`);
        }
      }

      let notifyError = '';
      for (let attempt = 0; attempt < 3; attempt++) {
        try {
          await client.setCharacteristicChangeNotification(characteristic, true);
          notifyError = '';
          break;
        } catch (e) {
          notifyError = describe(e);
          hilog.warn(DOMAIN, TAG, '订阅第 %{public}d 次失败：%{public}s', attempt + 1, notifyError);
          await sleep(800 + attempt * 700);
        }
      }
      if (notifyError !== '') {
        await this.disconnect();
        return BridgeReply.fail(`订阅 RPC 特征失败：${notifyError}`);
      }
    } catch (e) {
      const message = describe(e);
      await this.disconnect();
      return BridgeReply.fail(`服务发现失败：${message}`);
    }

    // **按系统的真实配对状态报，而不是「这次有没有配对」。**
    // 之前这里只回 `bond === 'bonded'`，于是手机系统里明明有这台鸭子的配对记录，界面却一直写
    // 「已连接（未配对）」—— 因为 btd 现在跑 `--insecure-no-pairing`，链路不需要配对，
    // 我们根本没去读系统状态。
    let systemBonded = false;
    try {
      const state: connection.BondState = connection.getPairState(deviceId);
      systemBonded = state === connection.BondState.BOND_STATE_BONDED;
      hilog.info(DOMAIN, TAG, '系统配对状态=%{public}d（2=已配对）', state as number);
    } catch (e) {
      hilog.warn(DOMAIN, TAG, 'getPairState: %{public}s', describe(e));
    }
    const encrypted = this.rpcReadable && bond === 'bonded';
    hilog.info(DOMAIN, TAG, 'BLE 已就绪 mtu=%{public}d bond=%{public}s 系统已配对=%{public}s 加密=%{public}s',
      this.mtu, bond, String(systemBonded), String(encrypted));
    return BridgeReply.pass(
      `{"deviceId":${JSON.stringify(deviceId)},"bonded":${systemBonded},"encrypted":${encrypted},"mtu":${this.mtu}}`);
  }

  /**
   * 自测：`getServices()` 到底什么时候给表、什么时候报 2900099。
   *
   * 真机现象（btmon + hilog 对得上）：ATT 层 `Read By Group Type` 一路正常，duck 的服务在
   * 0x0023–0x0026 明确回了；而 `getServices()` 第一次 10 s 后回 0 个，第二次立刻 2900099。
   * 所以「调一次等 6 s 再调第二次」这个策略是错的 —— 第二次会把第一次的发现打断。
   * 这里把几种时序都试一遍，把结论拿回来再定策略。
   */
  async probeServices(deviceId: string): Promise<string> {
    if (deviceId.length === 0) {
      return BridgeReply.fail('probe 需要 deviceId');
    }
    this.bindScanListener();
    this.scanning = true;
    try {
      this.startScanRaw();
    } catch (e) {
      hilog.warn(DOMAIN, TAG, 'probe 扫描没起来：%{public}s', describe(e));
    }
    await sleep(1500);
    const client = ble.createGattClientDevice(deviceId);
    this.client = client;
    client.on('BLEConnectionStateChange', (state: ble.BLEConnectionChangeState) => {
      hilog.info(DOMAIN, TAG, 'probe state=%{public}d reason=%{public}d', state.state, state.reason);
      if (state.state === STATE_CONNECTED) {
        if (this.connectWaiter !== null) {
          const waiter = this.connectWaiter;
          this.connectWaiter = null;
          clearTimeout(waiter.timer);
          waiter.resolve('');
        }
      } else if (state.state === STATE_DISCONNECTED && this.connectWaiter !== null) {
        const waiter = this.connectWaiter;
        this.connectWaiter = null;
        clearTimeout(waiter.timer);
        waiter.reject(new Error(`probe 连接断开（${state.reason}）`));
      }
    });
    client.on('BLEMtuChange', (mtu: number) => {
      if (mtu > this.mtu) {
        this.mtu = mtu;
      }
    });

    const rows: string[] = [];
    const round = async (label: string): Promise<void> => {
      const started = Date.now();
      try {
        const services = await client.getServices();
        const names: string[] = [];
        for (let i = 0; i < services.length; i++) {
          names.push(services[i].serviceUuid.toLowerCase());
        }
        const hit = services.find((s: ble.GattService) => s.serviceUuid.toLowerCase() === DUCK_SERVICE);
        let chars = '';
        if (hit !== undefined) {
          const uuids: string[] = [];
          for (let i = 0; i < hit.characteristics.length; i++) {
            uuids.push(hit.characteristics[i].characteristicUuid.toLowerCase());
          }
          chars = `,chars:${hit.characteristics.length},cuuids:${uuids.join('|')}`;
        }
        rows.push(`{at:${label},ms:${Date.now() - started},n:${services.length},hit:${hit !== undefined},uuids:${names.join('|')}${chars}}`);
      } catch (e) {
        rows.push(`{at:${label},ms:${Date.now() - started},err:${JSON.stringify(describe(e))}}`);
      }
    };

    try {
      client.connect();
      await this.waitConnected(12000);
      this.endWarmScan();
      await sleep(2000);
      await round('t2s');
      await sleep(1000);
      await round('t3s');
      await sleep(3000);
      await round('t6s');
      await sleep(6000);
      await round('t12s');
      await sleep(6000);
      await round('t18s');
    } catch (e) {
      rows.push(`{connectErr:${JSON.stringify(describe(e))}}`);
    } finally {
      this.endWarmScan();
      try {
        client.close();
      } catch (e) {
        hilog.warn(DOMAIN, TAG, 'probe close: %{public}s', describe(e));
      }
      this.client = null;
    }
    const text = rows.join('\n');
    hilog.info(DOMAIN, TAG, 'probe 结果：%{public}s', text);
    return BridgeReply.pass(JSON.stringify(rows));
  }

  async call(method: string, paramsJson: string, timeoutMs: number): Promise<string> {    if (this.client === null || this.rpc === null || !this.connected) {
      return BridgeReply.fail('BLE 未连接');
    }
    const id = this.nextId++;
    const params = paramsJson.length === 0 ? '{}' : paramsJson;
    const line = `{"jsonrpc":"2.0","id":${id},"method":${JSON.stringify(method)},"params":${params}}\n`;

    const reply = new Promise<string>((resolve: (t: string) => void, reject: (e: Error) => void) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`${method} 无应答（${timeoutMs} ms）`));
      }, timeoutMs);
      this.pending.set(id, { resolve: resolve, reject: reject, timer: timer });
    });

    const ok = await this.write(line);
    if (!ok.ok) {
      const waiter = this.pending.get(id);
      if (waiter !== undefined) {
        clearTimeout(waiter.timer);
        this.pending.delete(id);
      }
      return ok.text;
    }

    try {
      const text = await reply;
      return BridgeReply.pass(text);
    } catch (e) {
      return BridgeReply.fail((e as Error).message);
    }
  }

  async disconnect(): Promise<string> {
    this.pending.forEach((waiter: PendingCall) => {
      clearTimeout(waiter.timer);
      waiter.reject(new Error('BLE 已断开'));
    });
    this.pending.clear();
    const client = this.client;
    this.client = null;
    this.rpc = null;
    this.connected = false;
    this.rx = new Uint8Array(0);
    // 扫描是独立于链路的资源，而 `connect()` 的每条提前返回路径都从这里出去 —— 不在这儿
    // 收回，`this.scanning` 就会永远留在 true 上，之后每次扫描都被 `scan()` 的守卫挡掉。
    this.scanning = false;
    this.stopScanRaw();
    if (client !== null) {
      try {
        client.close();
      } catch (e) {
        hilog.warn(DOMAIN, TAG, 'close: %{public}s', describe(e));
      }
    }
    return BridgeReply.pass('{}');
  }

  /** 按 clamp(mtu-3, 20, 512) 切块逐块写；任何一块失败就整体失败。 */
  private write(line: string): Promise<WriteOutcome> {
    const run = async (): Promise<WriteOutcome> => {
      const client = this.client;
      const rpc = this.rpc;
      if (client === null || rpc === null) {
        return { ok: false, text: BridgeReply.fail('BLE 未连接'), length: 0 };
      }
      const encoder = new util.TextEncoder();
      const all = encoder.encodeInto(line);
      let chunk = this.mtu - 3;
      if (chunk < 20) {
        chunk = 20;
      }
      if (chunk > 512) {
        chunk = 512;
      }
      let offset = 0;
      while (offset < all.length) {
        const end = offset + chunk < all.length ? offset + chunk : all.length;
        const piece = new Uint8Array(end - offset);
        piece.set(all.subarray(offset, end), 0);
        rpc.characteristicValue = piece.buffer as ArrayBuffer;
        try {
          await client.writeCharacteristicValue(rpc, ble.GattWriteType.WRITE);
        } catch (e) {
          return { ok: false, text: BridgeReply.fail(`写失败：${describe(e)}`), length: 0 };
        }
        offset = end;
      }
      return { ok: true, text: '', length: all.length };
    };

    const next = this.writeQueue.then(run, run);
    this.writeQueue = next.then(() => {}, () => {});
    return next;
  }

  private onNotify(changed: ble.BLECharacteristic): void {
    const chunk = new Uint8Array(changed.characteristicValue);
    const merged = new Uint8Array(this.rx.length + chunk.length);
    merged.set(this.rx, 0);
    merged.set(chunk, this.rx.length);
    this.rx = merged;

    let index = -1;
    for (let i = 0; i < this.rx.length; i++) {
      if (this.rx[i] === 0x0a) {
        index = i;
        break;
      }
    }
    while (index >= 0) {
      const lineBytes = new Uint8Array(index);
      lineBytes.set(this.rx.subarray(0, index), 0);
      const rest = new Uint8Array(this.rx.length - index - 1);
      rest.set(this.rx.subarray(index + 1), 0);
      this.rx = rest;

      const text = util.TextDecoder.create('utf-8').decodeWithStream(lineBytes, { stream: false });
      if (text.length > 0) {
        this.dispatch(text);
      }

      index = -1;
      for (let i = 0; i < this.rx.length; i++) {
        if (this.rx[i] === 0x0a) {
          index = i;
          break;
        }
      }
    }
  }

  private dispatch(text: string): void {
    let id = -1;
    try {
      const parsed = JSON.parse(text) as Record<string, Object>;
      const raw = parsed['id'];
      if (raw !== undefined && raw !== null) {
        id = raw as number;
      }
    } catch (e) {
      hilog.warn(DOMAIN, TAG, '非 JSON 回复：%{public}s', text.substring(0, 120));
      return;
    }
    if (id < 0) {
      hilog.info(DOMAIN, TAG, '通知：%{public}s', text.substring(0, 160));
      return;
    }
    const waiter = this.pending.get(id);
    if (waiter === undefined) {
      return;
    }
    this.pending.delete(id);
    clearTimeout(waiter.timer);
    waiter.resolve(text);
  }
}

interface WriteOutcome {
  ok: boolean;
  text: string;
  length: number;
}

interface ScanAttempt {
  name: string;
  run: () => void;
}
