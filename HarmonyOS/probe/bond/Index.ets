// BondProbe（鸿蒙）— 只回答一个问题：HarmonyOS 手机能不能和这台机器人配对（bond）。
//
// 与 ../../iOS/probe/bond/BondProbe.swift 一一对应：同样的常量、同样的顺序、同样的日志措辞，
// 这样两端的失败可以直接对比（`../../Common/docs/ui-spec.md` §1 的同一条原则）。
//
// 用法见同目录 README.md。真机运行，模拟器没有蓝牙。
//
// ⚠️ ArkTS 的蓝牙 API 在各 API 版本间有小幅差异；本文件按 API 12+ 的写法给出，
//    个别方法名/字段若报错，以 DevEco 的补全为准（错误会出现在调用点，不影响逻辑）。

import { ble } from '@kit.ConnectivityKit';
import { BusinessError } from '@kit.BasicServicesKit';
import { promptAction } from '@kit.ArkUI';

const DUCK_SERVICE: string = '6f5d2a10-3b47-4c8e-9a1f-2d7e8c4b6019';
const DUCK_RPC: string = '6f5d2a11-3b47-4c8e-9a1f-2d7e8c4b6019';
const COMPANY_ID: number = 0xffff;
const EXTENDED_MARK: number = 0x01;
const PIN: string = '123456';

interface LogLine {
  stamp: string;
  kind: 'info' | 'ok' | 'bad';
  text: string;
}

const STARTED: number = Date.now();

function logText(kind: 'info' | 'ok' | 'bad', text: string): LogLine {
  const ms = (Date.now() - STARTED).toFixed(0).padStart(5, ' ');
  return { stamp: `${ms}ms`, kind: kind, text: text } as LogLine;
}

/** AD 结构：[len][type][payload…]，找 type=0xFF（厂商自定义），再按 company id 取 4 字节 IPv4。 */
function decodeAddress(data: ArrayBuffer): string {
  const bytes = new Uint8Array(data);
  let i = 0;
  while (i < bytes.length) {
    const len = bytes[i];
    if (len === 0) {
      break;
    }
    const type = bytes[i + 1];
    if (type === 0xff && len >= 6) {
      const company = bytes[i + 2] | (bytes[i + 3] << 8);
      if (company === COMPANY_ID) {
        const a = bytes[i + 4];
        const b = bytes[i + 5];
        const c = bytes[i + 6];
        const d = bytes[i + 7];
        const extended = len === 7 && bytes[i + 8] === EXTENDED_MARK;
        if (a === 0 && b === 0 && c === 0 && d === 0) {
          return '0.0.0.0 (未联网)';
        }
        return `${a}.${b}.${c}.${d}${extended ? ' (extended)' : ''}`;
      }
    }
    i += len + 1;
  }
  return '（无字段）';
}

@Entry
@Component
struct Index {
  @State lines: LogLine[] = [];
  @State busy: boolean = false;
  @State bonded: boolean = false;
  @State json: string = '{}';

  private deviceId: string = '';
  private client: ble.GattClientDevice | null = null;
  private rpc: ble.BLECharacteristic | null = null;
  private buffer: string = '';
  private nextId: number = 1;

  private log(kind: 'info' | 'ok' | 'bad', text: string): void {
    this.lines = this.lines.concat([logText(kind, text)]);
    this.snapshot();
  }

  private snapshot(): void {
    const payload: Record<string, Object> = {
      'probe': 'microduck-bond/1',
      'platform': 'HarmonyOS',
      'bonded': this.bonded,
      'log': this.lines
    };
    this.json = JSON.stringify(payload, null, 2);
  }

  private startScan(): void {
    this.busy = true;
    this.lines = [];
    this.deviceId = '';
    this.log('info', '扫描中（不过滤 service —— 过滤会漏已配对设备）');
    // 不传 filters：过滤器会严格匹配，bond 过的设备时有时无
    ble.startBLEScan(null, {
      dutyMode: ble.ScanDuty.SCAN_MODE_LOW_LATENCY,
      matchMode: ble.MatchMode.MATCH_MODE_AGGRESSIVE
    });
    ble.on('BLEDeviceFind', (results: Array<ble.ScanResult>) => {
      results.forEach((result: ble.ScanResult) => {
        if (this.deviceId.length > 0) {
          return;
        }
        const raw = new Uint8Array(result.data);
        // 只看带 duck service 的广播；AD 里的 128-bit UUID 类型是 0x07
        if (!this.advertisesService(raw)) {
          return;
        }
        this.deviceId = result.deviceId;
        this.log('ok', `发现 ${result.deviceName ?? result.deviceId} · rssi ${result.rssi} · adv IP = ${decodeAddress(result.data)}`);
        ble.stopBLEScan();
        this.connect();
      });
    });
  }

  private advertisesService(raw: Uint8Array): boolean {
    const wanted = DUCK_SERVICE.replace(/-/g, '').toLowerCase();
    let i = 0;
    while (i < raw.length) {
      const len = raw[i];
      if (len === 0) {
        break;
      }
      const type = raw[i + 1];
      if (type === 0x07 && len >= 17) {
        let hex = '';
        for (let k = 0; k < 16; k++) {
          // 128-bit UUID 在空口上是小端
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

  private connect(): void {
    this.client = ble.createGattClientDevice(this.deviceId);
    this.client.on('BLEConnectionStateChange', (state: ble.BLEConnectionChangeState) => {
      if (state.state === 2) {  // 2 = STATE_CONNECTED
        this.log('ok', '已连接；发现服务');
        this.discover();
      } else if (state.state === 0) {  // 0 = STATE_DISCONNECTED
        this.log('bad', `断开（reason ${state.reason}）`);
        this.busy = false;
      }
    });
    this.log('info', '连接中（第一次读加密特征时系统会弹配对框）…');
    this.client.connect();
  }

  private async discover(): Promise<void> {
    if (this.client === null) {
      return;
    }
    try {
      const services: Array<ble.GattService> = await this.client.getServices();
      const service = services.find((s: ble.GattService) => s.serviceUuid.toLowerCase() === DUCK_SERVICE);
      if (service === undefined) {
        this.log('bad', `服务 ${DUCK_SERVICE} 不在`);
        return;
      }
      const characteristic = service.characteristics.find(
        (c: ble.BLECharacteristic) => c.characteristicUuid.toLowerCase() === DUCK_RPC);
      if (characteristic === undefined) {
        this.log('bad', 'RPC 特征不在');
        return;
      }
      this.rpc = characteristic;
      this.log('ok', 'RPC 特征已找到');

      // 关键一步：btd 把 RPC 特征标成 encrypt_read，读它会触发系统配对。
      this.log('info', '读加密特征（这一步触发配对，看系统是否弹框）…');
      const value: ArrayBuffer = await this.client.readCharacteristicValue(characteristic);
      this.bonded = true;
      this.log('ok', `读成功（${value.byteLength} 字节）→ 链路已加密（配对成功）`);

      this.client.on('BLECharacteristicChange', (changed: ble.BLECharacteristic) => {
        this.onNotify(changed);
      });
      await this.client.setCharacteristicChangeNotification(characteristic, true);
      this.log('ok', '已订阅通知');

      this.busy = false;
      await this.call('hello', { 'api_version': 0 });
      await this.call('system.authenticate', { 'pin': PIN });
    } catch (e) {
      const error = e as BusinessError;
      this.log('bad', `读失败：${error.code} ${error.message}`);
      this.busy = false;
    }
  }

  private onNotify(changed: ble.BLECharacteristic): void {
    const chunk = new Uint8Array(changed.characteristicValue);
    let text = '';
    for (let i = 0; i < chunk.length; i++) {
      text += String.fromCharCode(chunk[i]);
    }
    this.buffer += text;
    let index = this.buffer.indexOf('\n');
    while (index >= 0) {
      const line = this.buffer.substring(0, index);
      this.buffer = this.buffer.substring(index + 1);
      if (line.length > 0) {
        this.log('ok', `← ${line.length > 300 ? line.substring(0, 300) + '…' : line}`);
      }
      index = this.buffer.indexOf('\n');
    }
  }

  private async call(method: string, params: Record<string, Object>): Promise<void> {
    if (this.client === null || this.rpc === null) {
      return;
    }
    const id = this.nextId++;
    const payload = JSON.stringify({ 'jsonrpc': '2.0', 'id': id, 'method': method, 'params': params }) + '\n';
    const bytes = new Uint8Array(payload.length);
    for (let i = 0; i < payload.length; i++) {
      bytes[i] = payload.charCodeAt(i);
    }
    this.log('info', `→ ${method}`);
    try {
      // 写类型：带应答（与 btd 的属性一致；不带应答会丢错误）
      await this.client.writeCharacteristicValue(this.rpc, bytes.buffer, ble.GattWriteType.WRITE);
    } catch (e) {
      const error = e as BusinessError;
      this.log('bad', `写失败：${error.code} ${error.message}`);
    }
  }

  build() {
    Column({ space: 10 }) {
      Row({ space: 10 }) {
        Button(this.busy ? '运行中…' : '扫描 → 连接 → 读特征')
          .enabled(!this.busy)
          .onClick(() => this.startScan())
        Text(this.bonded ? '已加密' : '未加密')
          .fontSize(12)
          .fontColor(this.bonded ? '#3DDC84' : '#93A0AE')
      }

      List({ space: 4 }) {
        ForEach(this.lines, (line: LogLine) => {
          ListItem() {
            Row({ space: 8 }) {
              Text(line.stamp).fontSize(10).fontColor('#93A0AE').fontFamily('monospace')
              Text(line.text).fontSize(11).fontFamily('monospace')
                .fontColor(line.kind === 'ok' ? '#3DDC84' : (line.kind === 'bad' ? '#FF5F57' : '#EEF2F6'))
            }
          }
        }, (line: LogLine) => line.stamp + line.text)
      }
      .layoutWeight(1)
      .width('100%')

      Button('复制结果 JSON')
        .onClick(() => {
          promptAction.showToast({ message: '见控制台或下方文本' });
          console.info('[bond-probe] ' + this.json);
        })
    }
    .padding(16)
    .width('100%')
    .height('100%')
    .backgroundColor('#0B0F14')
  }
}
