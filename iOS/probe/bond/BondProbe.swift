// BondProbe — 单文件 iOS 探针：只回答一个问题，iPhone 能不能和这台机器人配对（bond）。
//
// 为什么需要它：`btd` 以 `--require-pairing` 运行，RPC 特征要求加密链路；Windows 配不上
// （三种保护级别都 FAILED，见 ../docs/m0.5-ble-report.md §3）。仓库文档记录的判断是
// 「CoreBluetooth 在手机上会主动发起 SMP，桌面上不会」，这一页就是去证伪/证实它。
//
// 用法：
//   1. Xcode → New Project → iOS App（SwiftUI，Swift 语言模式 **5**，不是 6）
//   2. 用本文件替换 `ContentView.swift` / `BondProbeApp.swift`（整份粘进去，含 @main）
//   3. Info.plist 加 NSBluetoothAlwaysUsageDescription（见 README.md）
//   4. 真机运行（模拟器没有蓝牙），点「扫描 → 连接 → 读特征」
//   5. 把屏幕上的日志与「结果 JSON」发回来
//
// 这一页只做四件事：扫、连、读（触发配对）、hello + authenticate。它不会改 Wi-Fi。

import SwiftUI
import UIKit
import CoreBluetooth

let DUCK_SERVICE = CBUUID(string: "6f5d2a10-3b47-4c8e-9a1f-2d7e8c4b6019")
let DUCK_RPC = CBUUID(string: "6f5d2a11-3b47-4c8e-9a1f-2d7e8c4b6019")
let COMPANY_ID: UInt16 = 0xFFFF
let EXTENDED_MARK: UInt8 = 0x01

@main
struct BondProbeApp: App {
    var body: some Scene {
        WindowGroup { ContentView() }
    }
}

struct LogLine: Identifiable {
    let id = UUID()
    let at: Date
    let kind: Kind
    let text: String
    enum Kind { case info, ok, bad }

    var stamp: String {
        String(format: "%7.2fs", at.timeIntervalSince(LogLine.startedAt))
    }
    static let startedAt = Date()
}

/// 广告里的 IPv4：`[0xFF,0xFF, a,b,c,d]`，扩展孪生多一个 `0x01`。
/// iOS 交给我们的 `CBAdvertisementDataManufacturerDataKey` **包含**两字节公司号。
func decodeAddress(_ data: Data?) -> (ip: String, extended: Bool)? {
    guard let data, data.count >= 6 else { return nil }
    let bytes = [UInt8](data)
    guard UInt16(bytes[0]) | (UInt16(bytes[1]) << 8) == COMPANY_ID else { return nil }
    let payload = Array(bytes[2...])
    guard payload.count == 4 || (payload.count == 5 && payload[4] == EXTENDED_MARK) else { return nil }
    let extended = payload.count == 5
    let octets = payload[0..<4]
    if octets.allSatisfy({ $0 == 0 }) { return ("0.0.0.0 (未联网)", extended) }
    return (octets.map(String.init).joined(separator: "."), extended)
}

final class BondProbe: NSObject, ObservableObject {
    @Published var lines: [LogLine] = []
    @Published var json: String = "{}"
    @Published var busy = false
    @Published var bonded = false

    private var central: CBCentralManager!
    private var peripheral: CBPeripheral?
    private var rpc: CBCharacteristic?
    private var buffer = Data()
    private var pending: [Int: (Result<Any, Error>) -> Void] = [:]
    private var nextId = 1
    private let pin: String

    init(pin: String) {
        self.pin = pin
        super.init()
        central = CBCentralManager(delegate: self, queue: .main)
    }

    // MARK: logging

    private func log(_ kind: LogLine.Kind, _ text: String) {
        lines.append(LogLine(at: Date(), kind: kind, text: text))
        if lines.count > 400 { lines.removeFirst(lines.count - 400) }
    }

    func start() {
        guard central.state == .poweredOn else {
            log(.bad, "蓝牙不可用：\(central.state.rawValue)")
            return
        }
        busy = true
        log(.info, "扫描中（不过滤 service —— `app-path-design.md` §3.3 实测过滤会漏已配对设备）")
        // nil filter on purpose: a service filter drops a bonded peripheral now and then.
        central.scanForPeripherals(withServices: nil, options: [CBCentralManagerScanOptionAllowDuplicatesKey: false])
        DispatchQueue.main.asyncAfter(deadline: .now() + 12) { [weak self] in
            guard let self, self.peripheral == nil else { return }
            self.central.stopScan()
            self.busy = false
            self.log(.bad, "12 s 内没找到带 duck service 的设备")
            self.snapshot()
        }
    }

    // MARK: JSON-RPC over ndjson

    private func call(_ method: String, _ params: [String: Any]) {
        guard let peripheral, let rpc else {
            log(.bad, "没有 RPC 特征")
            return
        }
        let id = nextId
        nextId += 1
        pending[id] = { [weak self] result in
            switch result {
            case .success(let value):
                self?.log(.ok, "← \(method): \(self?.short(value) ?? "")")
            case .failure(let error):
                self?.log(.bad, "← \(method) 失败: \(error.localizedDescription)")
            }
            self?.snapshot()
        }
        let payload: [String: Any] = ["jsonrpc": "2.0", "id": id, "method": method, "params": params]
        guard var data = try? JSONSerialization.data(withJSONObject: payload) else { return }
        data.append(0x0A)
        log(.info, "→ \(method)")
        peripheral.writeValue(data, for: rpc, type: .withResponse)
    }

    private func short(_ value: Any) -> String {
        guard let data = try? JSONSerialization.data(withJSONObject: value, options: [.sortedKeys]),
              let text = String(data: data, encoding: .utf8) else { return "\(value)" }
        return text.count > 300 ? String(text.prefix(300)) + "…" : text
    }

    private func handle(_ data: Data) {
        buffer.append(data)
        while let newline = buffer.firstIndex(of: 0x0A) {
            let line = buffer[buffer.startIndex..<newline]
            buffer = buffer[buffer.index(after: newline)...]
            guard !line.isEmpty,
                  let object = try? JSONSerialization.jsonObject(with: line) as? [String: Any] else { continue }
            guard let id = object["id"] as? Int, let waiter = pending.removeValue(forKey: id) else { continue }
            if let error = object["error"] {
                waiter(.failure(NSError(domain: "rpc", code: -1,
                                        userInfo: [NSLocalizedDescriptionKey: String(describing: error)])))
            } else {
                waiter(.success(object["result"] ?? NSNull()))
            }
        }
    }

    private func snapshot() {
        let payload: [String: Any] = [
            "probe": "microduck-bond/1",
            "platform": "iOS",
            "system": UIDevice.current.systemVersion,
            "central_state": central.state.rawValue,
            "bonded": bonded,
            "log": lines.map { ["t": $0.stamp.trimmingCharacters(in: .whitespaces), "kind": "\($0.kind)", "text": $0.text] }
        ]
        if let data = try? JSONSerialization.data(withJSONObject: payload, options: [.prettyPrinted, .sortedKeys]),
           let text = String(data: data, encoding: .utf8) {
            json = text
        }
    }
}

extension BondProbe: CBCentralManagerDelegate {
    func centralManagerDidUpdateState(_ central: CBCentralManager) {
        log(central.state == .poweredOn ? .ok : .bad, "central state = \(central.state.rawValue)")
        snapshot()
    }

    func centralManager(_ central: CBCentralManager,
                        didDiscover peripheral: CBPeripheral,
                        advertisementData: [String: Any],
                        rssi RSSI: NSNumber) {
        let services = (advertisementData[CBAdvertisementDataServiceUUIDsKey] as? [CBUUID]) ?? []
        guard services.contains(DUCK_SERVICE) else { return }
        let name = (advertisementData[CBAdvertisementDataLocalNameKey] as? String) ?? peripheral.name ?? "?"
        let address = decodeAddress(advertisementData[CBAdvertisementDataManufacturerDataKey] as? Data)
        log(.ok, "发现 \(name) · rssi \(RSSI) · adv IP = \(address?.ip ?? "（无字段）")\(address?.extended == true ? " (extended)" : "")")
        guard self.peripheral == nil else { return }
        central.stopScan()
        self.peripheral = peripheral
        peripheral.delegate = self
        log(.info, "连接中（第一次读加密特征时 iOS 会弹配对框）…")
        central.connect(peripheral, options: nil)
    }

    func centralManager(_ central: CBCentralManager, didConnect peripheral: CBPeripheral) {
        log(.ok, "已连接；发现服务")
        peripheral.discoverServices([DUCK_SERVICE])
    }

    func centralManager(_ central: CBCentralManager,
                        didFailToConnect peripheral: CBPeripheral,
                        error: Error?) {
        log(.bad, "连接失败：\(error?.localizedDescription ?? "未知")")
        self.peripheral = nil
        busy = false
        snapshot()
    }

    func centralManager(_ central: CBCentralManager,
                        didDisconnectPeripheral peripheral: CBPeripheral,
                        error: Error?) {
        log(.bad, "断开：\(error?.localizedDescription ?? "对端关闭")")
        busy = false
        snapshot()
    }
}

extension BondProbe: CBPeripheralDelegate {
    func peripheral(_ peripheral: CBPeripheral, didDiscoverServices error: Error?) {
        if let error { log(.bad, "发现服务失败：\(error.localizedDescription)"); return }
        guard let service = peripheral.services?.first(where: { $0.uuid == DUCK_SERVICE }) else {
            log(.bad, "服务 \(DUCK_SERVICE.uuidString) 不在")
            return
        }
        peripheral.discoverCharacteristics([DUCK_RPC], for: service)
    }

    func peripheral(_ peripheral: CBPeripheral,
                    didDiscoverCharacteristicsFor service: CBService,
                    error: Error?) {
        if let error { log(.bad, "发现特征失败：\(error.localizedDescription)"); return }
        guard let characteristic = service.characteristics?.first(where: { $0.uuid == DUCK_RPC }) else {
            log(.bad, "RPC 特征不在")
            return
        }
        rpc = characteristic
        log(.ok, "RPC 特征 \(characteristic.properties.contains(.notify) ? "notify " : "")\(characteristic.properties.contains(.write) ? "write" : "")")

        // 关键一步：btd 把 RPC 特征标成 encrypt_read，读它会触发系统配对。
        log(.info, "读加密特征（这一步触发配对，看系统是否弹框）…")
        peripheral.readValue(for: characteristic)

        peripheral.setNotifyValue(true, for: characteristic)
    }

    func peripheral(_ peripheral: CBPeripheral,
                    didUpdateValueFor characteristic: CBCharacteristic,
                    error: Error?) {
        if let error {
            log(.bad, "读失败：\(error.localizedDescription)")
            snapshot()
            return
        }
        if characteristic.uuid == DUCK_RPC, let value = characteristic.value {
            if value.isEmpty {
                // 首次 read 的返回值为空是正常的：它只是把链路升到加密。
                bonded = true
                log(.ok, "读成功 → 链路已加密（配对成功）")
                busy = false
                call("hello", ["api_version": 0])
                call("system.authenticate", ["pin": pin])
                return
            }
            handle(value)
        }
    }

    func peripheral(_ peripheral: CBPeripheral,
                    didWriteValueFor characteristic: CBCharacteristic,
                    error: Error?) {
        if let error { log(.bad, "写失败：\(error.localizedDescription)") }
    }

    func peripheral(_ peripheral: CBPeripheral,
                    didUpdateNotificationStateFor characteristic: CBCharacteristic,
                    error: Error?) {
        if let error {
            log(.bad, "订阅失败：\(error.localizedDescription)")
        } else {
            log(.ok, "已订阅通知")
        }
        snapshot()
    }
}

struct ContentView: View {
    @StateObject private var probe = BondProbe(pin: "123456")
    @State private var copied = false

    var body: some View {
        NavigationStack {
            VStack(spacing: 12) {
                HStack {
                    Button(probe.busy ? "运行中…" : "扫描 → 连接 → 读特征") { probe.start() }
                        .buttonStyle(.borderedProminent)
                        .disabled(probe.busy)
                    Spacer()
                    Text(probe.bonded ? "已加密" : "未加密")
                        .font(.caption.bold())
                        .foregroundStyle(probe.bonded ? .green : .secondary)
                }
                .padding(.horizontal)

                ScrollView {
                    LazyVStack(alignment: .leading, spacing: 4) {
                        ForEach(probe.lines) { line in
                            HStack(alignment: .top, spacing: 8) {
                                Text(line.stamp).font(.system(size: 11, design: .monospaced))
                                    .foregroundStyle(.secondary)
                                Text(line.text).font(.system(size: 12, design: .monospaced))
                                    .foregroundStyle(color(line.kind))
                            }
                        }
                    }
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .padding(.horizontal)
                }

                Button(copied ? "已复制" : "复制结果 JSON") {
                    UIPasteboard.general.string = probe.json
                    copied = true
                    DispatchQueue.main.asyncAfter(deadline: .now() + 1.2) { copied = false }
                }
                .buttonStyle(.bordered)
            }
            .navigationTitle("Bond 探针")
            .font(.footnote)
        }
    }

    private func color(_ kind: LogLine.Kind) -> Color {
        switch kind {
        case .info: return .primary
        case .ok: return .green
        case .bad: return .red
        }
    }
}
