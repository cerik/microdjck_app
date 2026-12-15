/* Microduck · 传输层
 *
 * 三种链路，与 Common/docs/design.md §2 一致：
 *   A  WebRTC 8443   —— 视频 + 全部 permits=true 的调用（驾驶只在这里）
 *   B  无（本版未做 HTTP-RPC）
 *   C  快照 8080/frame —— 只看得见，摇杆必须禁用
 *
 * BLE 不在这里：鸿蒙没有 Web Bluetooth，扫描/配对/认证/配网走原生桥，见 `Ble`。
 */

const API_VERSION = 74; // `duck-ipc-proto::API_VERSION`（74 = net.mode 起，直连网关）

/* ── 原生桥 ─────────────────────────────────────────────── */

function hasNative() {
  return typeof DuckNative !== 'undefined' && DuckNative !== null;
}

/** 走「请求号 + 原生回调」的方法：ArkWeb 的 asyncMethodList 在这里不返回 Promise。 */
const ASYNC_METHODS = { bleScan: 1, bleConnect: 1, bleCall: 1, bleDisconnect: 1, bleProbe: 1 };

const nativePending = new Map();
let nativeSeq = 1;

window.__duckResolve = (id, payload) => {
  const waiter = nativePending.get(id);
  if (!waiter) return;
  nativePending.delete(id);
  clearTimeout(waiter.timer);
  try {
    waiter.resolve(decodeBridge(payload));
  } catch (e) {
    waiter.reject(e);
  }
};

function decodeBridge(value) {
  if (typeof value !== 'string') {
    // 原生方法一律回 JSON 字符串。拿到别的类型说明桥没按预期工作（例如异步方法退化成同步），
    // 静默当成「没有结果」会比报错更难查 —— 直接说出来。
    throw new Error('原生桥返回了非字符串（' + typeof value + '）：' + String(value));
  }
  let parsed;
  try {
    parsed = JSON.parse(value);
  } catch (e) {
    return value;
  }
  if (parsed && typeof parsed === 'object' && 'ok' in parsed) {
    if (!parsed.ok) throw new Error(parsed.error || '原生调用失败');
    return parsed.data === '' || parsed.data === undefined ? null : JSON.parse(parsed.data);
  }
  return parsed;
}

function nativeCall(name, ...args) {
  return new Promise((resolve, reject) => {
    if (!hasNative()) {
      reject(new Error('没有原生桥（当前不是鸿蒙容器）'));
      return;
    }
    const fn = DuckNative[name];
    if (typeof fn !== 'function') {
      reject(new Error('原生桥没有方法 ' + name));
      return;
    }
    try {
      if (ASYNC_METHODS[name]) {
        const id = nativeSeq++;
        const timer = setTimeout(() => {
          if (nativePending.delete(id)) reject(new Error(name + ' 没有回音（45 s）'));
        }, 45000);
        nativePending.set(id, { resolve: resolve, reject: reject, timer: timer });
        // 必须带着 DuckNative 当 receiver 调用：把方法摘下来再调，ArkWeb 会报
        // 「bridge method can't be invoked on a non-injected object」。
        DuckNative[name](id, ...args);
        return;
      }
      const out = DuckNative[name](...args);
      resolve(out === undefined || out === null ? undefined : decodeBridge(out));
    } catch (e) {
      reject(e instanceof Error ? e : new Error(String(e)));
    }
  });
}

function nativeLog(tag, msg) {
  if (hasNative()) {
    try { DuckNative.log(tag, String(msg)); } catch (e) { /* 只是日志 */ }
    return;
  }
  console.log(`[${tag}] ${msg}`);
}

/* ── 存储 ───────────────────────────────────────────────── */

const Store = {
  read(key, fallback) {
    try {
      const raw = localStorage.getItem('microduck.' + key);
      return raw === null ? fallback : JSON.parse(raw);
    } catch (e) {
      return fallback;
    }
  },
  write(key, value) {
    try { localStorage.setItem('microduck.' + key, JSON.stringify(value)); } catch (e) { /* 隐私模式 */ }
  },
};

/* ── 小工具 ─────────────────────────────────────────────── */

function clamp(v, lo, hi) { return v < lo ? lo : (v > hi ? hi : v); }

function fixed(v, digits) {
  return (typeof v === 'number' && isFinite(v)) ? v.toFixed(digits) : '—';
}

function nowClock() {
  const d = new Date();
  return String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0');
}

function agoText(ms) {
  if (!ms) return '—';
  const s = Math.max(0, (Date.now() - ms) / 1000);
  if (s < 60) return Math.round(s) + ' 秒前';
  if (s < 3600) return Math.round(s / 60) + ' 分钟前';
  if (s < 86400) return Math.round(s / 3600) + ' 小时前';
  return Math.round(s / 86400) + ' 天前';
}

function errorText(e) {
  if (!e) return '未知错误';
  if (typeof e === 'string') return e;
  if (e.message) return e.message;
  if (e.code !== undefined) return `错误 ${e.code}${e.message ? ' · ' + e.message : ''}`;
  try { return JSON.stringify(e); } catch (x) { return String(e); }
}

/** 协议错误原样透出：`not home yet` 这句话本身就是诊断信息（ui-spec §3.1）。 */
function rpcErrorText(err) {
  if (!err) return '无错误信息';
  if (typeof err === 'string') return err;
  if (err.message) return err.message;
  if (err.data && err.data.message) return err.data.message;
  try { return JSON.stringify(err); } catch (e) { return '无法序列化的错误'; }
}

/* ── JSON-RPC over datachannel ──────────────────────────── */

class Rpc {
  constructor(channel) {
    this.dc = channel;
    this.nextId = 1;
    this.inflight = new Map();
    this.recent = [];
    /** 服务器推送（没有 `id` 的 JSON-RPC 通知）的接收者：`robot.state` 订阅流走这里。 */
    this.onNotify = null;
    this.dc.onmessage = (ev) => this.onMessage(ev);
  }

  onMessage(ev) {
    let msg;
    try { msg = JSON.parse(ev.data); } catch (e) { return; }
    // 没有 `id` 的不是回包，是推送：`robot.subscribe` 之后机器人每帧发的 `robot.state` 就是它。
    // 以前这里直接丢掉，界面只能拿 2 秒一次的 `robot.policies` 快照猜状态 —— 而「策略现在有
    // 没有在驱动」只在流里（`policy` 字段），快照里的 `enabled` 是配置 `[policy] enabled`。
    if (msg.id === undefined || msg.id === null) {
      if (this.onNotify) {
        try { this.onNotify(msg); } catch (e) { /* 一个处理器出错不该拖垮整条通道 */ }
      }
      return;
    }
    const waiter = this.inflight.get(msg.id);
    if (!waiter) return;
    this.inflight.delete(msg.id);
    clearTimeout(waiter.timer);
    waiter.done(msg);
  }

  note(line) {
    this.recent.push(line);
    if (this.recent.length > 40) this.recent.shift();
  }

  /** 每次都回 `{ok, ms, result, error}`，调用点不必写 try/catch。 */
  call(method, params, timeoutMs) {
    const limit = timeoutMs === undefined ? 8000 : timeoutMs;
    if (!this.dc || this.dc.readyState !== 'open') {
      return Promise.resolve({ ok: false, ms: 0, error: '控制通道未打开' });
    }
    const id = this.nextId++;
    const started = performance.now();
    const body = { jsonrpc: '2.0', id: id, method: method, params: params === undefined ? {} : params };
    this.dc.send(JSON.stringify(body));
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        this.inflight.delete(id);
        this.note(`${method} → 超时 ${limit} ms`);
        resolve({ ok: false, ms: limit, error: `${method} 超时（${limit} ms）` });
      }, limit);
      this.inflight.set(id, {
        timer: timer,
        done: (msg) => {
          const ms = performance.now() - started;
          if (msg.error) {
            this.note(`${method} → err ${rpcErrorText(msg.error)}`);
            resolve({ ok: false, ms: ms, error: msg.error });
          } else {
            this.note(`${method} → ok ${Math.round(ms)} ms`);
            resolve({ ok: true, ms: ms, result: msg.result });
          }
        },
      });
    });
  }

  /** 发出不等回复。`robot.move` 用这个语义：10 Hz 的控制流不该排队等回包。 */
  tell(method, params) {
    if (!this.dc || this.dc.readyState !== 'open') return false;
    this.dc.send(JSON.stringify({ jsonrpc: '2.0', method: method, params: params === undefined ? {} : params }));
    return true;
  }
}

/* ── WebRTC 链路 ────────────────────────────────────────── */

const STEP_TIMEOUT = 12000;

function withTimeout(promise, ms, label) {
  return Promise.race([
    promise,
    new Promise((_, reject) => setTimeout(() => reject(new Error(`${label} 超时（${ms} ms）`)), ms)),
  ]);
}

class Link {
  constructor(host, hooks) {
    this.host = host;
    this.hooks = hooks || {};
    this.ws = null;
    this.pc = null;
    this.dc = null;
    this.rpc = null;
    this.sessionId = null;
    this.inbox = [];
    this.seen = [];
    this.closed = false;
    this.videoEl = null;
  }

  state(name, detail) {
    if (this.hooks.onState) this.hooks.onState(name, detail);
  }

  log(msg) {
    if (this.hooks.onLog) this.hooks.onLog(msg);
    nativeLog('link', msg);
  }

  /** A: 信令 → welcome → list → startSession → offer/answer → ICE → datachannel。 */
  async open(videoEl) {
    this.videoEl = videoEl || null;
    this.state('signaling');
    const url = `ws://${this.host}:8443`;
    this.log('信令 ' + url);

    const ws = new WebSocket(url);
    this.ws = ws;
    ws.onmessage = (ev) => {
      let msg;
      try { msg = JSON.parse(ev.data); } catch (e) { return; }
      this.seen.push(msg.type);
      this.inbox.push(msg);
    };
    await withTimeout(new Promise((resolve, reject) => {
      ws.onopen = resolve;
      ws.onerror = () => reject(new Error('信令端口未响应（8443）'));
      ws.onclose = () => reject(new Error('信令连接被关闭（8443）'));
    }), STEP_TIMEOUT, 'ws open');
    this.state('signaling-ok');

    const next = async (type) => {
      const deadline = Date.now() + STEP_TIMEOUT;
      while (Date.now() < deadline) {
        const i = this.inbox.findIndex((m) => m.type === type);
        if (i >= 0) return this.inbox.splice(i, 1)[0];
        await new Promise((r) => setTimeout(r, 40));
      }
      throw new Error(`${type} 没有到；收到过：${this.seen.join(', ') || '（什么也没有）'}`);
    };

    await next('welcome');
    ws.send(JSON.stringify({ type: 'list' }));
    const list = await next('list');
    const producers = list.producers || [];
    if (!producers.length) {
      throw new Error('没有 producer：mediad 管线没到 PLAYING，或 8443 不是这台机器人的');
    }
    const producer = producers[0];
    this.meta = producer.meta || null;
    this.log('producer ' + String(producer.id).slice(0, 8));

    this.state('negotiating');
    ws.send(JSON.stringify({ type: 'startSession', peerId: producer.id }));
    const started = await next('sessionStarted');
    this.sessionId = started.sessionId;

    const pc = new RTCPeerConnection({ iceServers: [] });
    this.pc = pc;

    pc.ontrack = (ev) => {
      this.log('track ' + ev.track.kind);
      if (ev.track.kind === 'video') {
        const stream = ev.streams && ev.streams[0] ? ev.streams[0] : new MediaStream([ev.track]);
        if (this.videoEl) {
          this.videoEl.srcObject = stream;
          this.videoEl.play().catch(() => {});
        }
        if (this.hooks.onVideoTrack) this.hooks.onVideoTrack(ev.track);
      }
    };
    pc.onicecandidate = (ev) => {
      if (!ev.candidate) return;
      ws.send(JSON.stringify({
        type: 'peer',
        sessionId: this.sessionId,
        ice: { candidate: ev.candidate.candidate, sdpMLineIndex: ev.candidate.sdpMLineIndex },
      }));
    };
    // 通道由机器人创建，客户端只接收：自己开一条会得到第二条没人路由的通道。
    pc.ondatachannel = (ev) => {
      this.dc = ev.channel;
      this.log('datachannel ' + ev.channel.label);
      ev.channel.onopen = () => {
        this.rpc = new Rpc(ev.channel);
        this.state('channel-open');
      };
      ev.channel.onclose = () => {
        if (!this.closed) this.state('channel-closed');
      };
    };
    pc.onconnectionstatechange = () => {
      if (pc.connectionState === 'failed') this.state('failed', 'ICE/DTLS failed：候选对打不通');
      if (pc.connectionState === 'disconnected' && !this.closed) this.state('disconnected');
    };

    const peer = await next('peer');
    if (!peer.sdp || peer.sdp.type !== 'offer') throw new Error('peer 消息里没有 offer');
    await pc.setRemoteDescription(peer.sdp);
    const answer = await pc.createAnswer();
    await pc.setLocalDescription(answer);
    ws.send(JSON.stringify({ type: 'peer', sessionId: this.sessionId, sdp: { type: 'answer', sdp: answer.sdp } }));

    await withTimeout(new Promise((resolve, reject) => {
      const check = () => {
        if (pc.connectionState === 'connected') resolve();
        else if (pc.connectionState === 'failed') reject(new Error('ICE/DTLS failed：候选对打不通'));
      };
      pc.addEventListener('connectionstatechange', check);
      check();
    }), 15000, 'ICE 连接');
    this.state('transport-connected');

    await withTimeout(new Promise((resolve, reject) => {
      const timer = setInterval(() => {
        if (this.dc && this.dc.readyState === 'open') { clearInterval(timer); resolve(); }
      }, 50);
      setTimeout(() => { clearInterval(timer); reject(new Error('控制通道未建立（datachannel 未打开）')); }, STEP_TIMEOUT);
    }), STEP_TIMEOUT + 800, 'datachannel');

    this.state('connected');
    return this;
  }

  call(method, params, timeoutMs) {
    if (!this.rpc) return Promise.resolve({ ok: false, ms: 0, error: '控制通道未打开' });
    return this.rpc.call(method, params, timeoutMs);
  }

  tell(method, params) {
    return this.rpc ? this.rpc.tell(method, params) : false;
  }

  async videoStats() {
    if (!this.pc) return null;
    let report;
    try { report = await this.pc.getStats(); } catch (e) { return null; }
    const codecById = new Map();
    const out = { codec: null, width: null, height: null, fps: null, decoded: 0, rtt: null, bytes: null };
    report.forEach((r) => { if (r.type === 'codec') codecById.set(r.id, r); });
    report.forEach((r) => {
      if (r.type === 'inbound-rtp' && r.kind === 'video') {
        out.width = r.frameWidth || null;
        out.height = r.frameHeight || null;
        out.fps = r.framesPerSecond === undefined ? null : r.framesPerSecond;
        out.decoded = r.framesDecoded || 0;
        out.bytes = r.bytesReceived === undefined ? null : r.bytesReceived;
        const c = codecById.get(r.codecId);
        out.codec = c ? c.mimeType : null;
      }
      if (out.rtt === null && r.type === 'candidate-pair' && (r.state === 'succeeded' || r.nominated)) {
        out.rtt = r.currentRoundTripTime === undefined ? null : Math.round(r.currentRoundTripTime * 1000);
      }
      if (out.rtt === null && r.type === 'remote-inbound-rtp' && r.roundTripTime !== undefined) {
        out.rtt = Math.round(r.roundTripTime * 1000);
      }
    });
    return out;
  }

  close() {
    this.closed = true;
    try { if (this.dc) this.dc.close(); } catch (e) { /* 已关 */ }
    try { if (this.pc) this.pc.close(); } catch (e) { /* 已关 */ }
    try { if (this.ws) this.ws.close(); } catch (e) { /* 已关 */ }
    this.rpc = null;
  }
}

/* ── C: 快照 ────────────────────────────────────────────── */

class Snapshot {
  constructor(host, imgEl) {
    this.host = host;
    this.img = imgEl;
    this.timer = null;
    this.frames = 0;
    this.lastBytes = 0;
  }

  start() {
    this.stop();
    this.tick();
    this.timer = setInterval(() => this.tick(), 1000);
  }

  tick() {
    const url = `http://${this.host}:8080/frame?fmt=png&t=${Date.now()}`;
    const probe = new Image();
    probe.onload = () => {
      if (this.img) {
        this.img.src = probe.src;
        this.img.classList.add('on');
      }
      this.frames += 1;
    };
    probe.onerror = () => { /* 8080 也不通时保持上一帧 */ };
    probe.src = url;
  }

  stop() {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    if (this.img) this.img.classList.remove('on');
  }
}

/* ── BLE（经原生桥） ────────────────────────────────────── */

class Ble {
  constructor() {
    this.device = null;
    this.connected = false;
    this.bonded = false;
    this.encrypted = false;
    this.rpcSeq = 0;
    this.trail = [];
  }

  available() {
    return hasNative();
  }

  async state() {
    if (!hasNative()) return { on: false, state: -1 };
    try { return await nativeCall('bleState'); } catch (e) { return { on: false, state: -1 }; }
  }

  async scan(ms) {
    const reply = await nativeCall('bleScan', ms === undefined ? 6000 : ms);
    if (Array.isArray(reply)) return reply;
    this.variant = reply && reply.variant;
    return (reply && reply.hits) || [];
  }

  async connect(deviceId, name) {
    const info = await nativeCall('bleConnect', deviceId, name || '');
    this.device = deviceId;
    this.connected = true;
    // `bonded` 是**系统里有没有这条配对记录**（读 `getPairState`），不是「这次有没有配对」。
    this.bonded = !!(info && info.bonded);
    // `encrypted` 是这条 GATT 链路是否真的加密了。btd 跑 `--insecure-no-pairing` 时为 false，
    // 即使系统里已配对也一样 —— 两件事必须分开说，否则界面会自相矛盾。
    this.encrypted = !!(info && info.encrypted);
    this.trail.push('connected ' + deviceId + ' bonded=' + this.bonded + ' encrypted=' + this.encrypted);
    return info;
  }

  /** 自测：把 `getServices()` 的时序量出来（自己连接、自己断开）。 */
  async probe(deviceId) {
    return await nativeCall('bleProbe', deviceId || this.device || '');
  }

  async call(method, params, timeoutMs) {
    const reply = await nativeCall('bleCall', method, JSON.stringify(params || {}),
      timeoutMs === undefined ? 12000 : timeoutMs);
    this.rpcSeq += 1;
    if (!reply || typeof reply !== 'object') {
      this.trail.push(`${method} → 空回复`);
      return { ok: false, error: '空回复' };
    }
    if (reply.error) {
      this.trail.push(`${method} → err ${rpcErrorText(reply.error)}`);
      return { ok: false, error: reply.error };
    }
    this.trail.push(`${method} → ok`);
    return { ok: true, result: reply.result };
  }

  async disconnect() {
    this.connected = false;
    this.device = null;
    if (hasNative()) {
      try { await nativeCall('bleDisconnect'); } catch (e) { /* 已断 */ }
    }
  }
}

/* ── 健康结果解析（形状见 duck-ipc-proto HealthResult） ──── */

const JOINT_GROUPS = [
  { name: '右腿', suffix: 'ID 10–14', ids: [10, 11, 12, 13, 14] },
  { name: '左腿', suffix: 'ID 20–24', ids: [20, 21, 22, 23, 24] },
  { name: '颈 / 头 / 嘴', suffix: 'ID 30–34', ids: [30, 31, 32, 33, 34] },
];

const ALL_JOINT_IDS = [10, 11, 12, 13, 14, 20, 21, 22, 23, 24, 30, 31, 32, 33, 34];

function parseHealth(result) {
  const r = result || {};
  const battery = r.battery || {};
  const bus = r.bus || {};
  const loop = r.control_loop || {};
  const imu = r.imu || {};
  const motors = r.motors || {};
  const startupFailures = typeof bus.startup_failures === 'number' ? bus.startup_failures : 0;
  const busErrors = typeof bus.consecutive_errors === 'number' ? bus.consecutive_errors : 0;
  // `bus.missing` 为空时 serde 直接省略它（`skip_serializing_if = "Vec::is_empty"`）：
  // 缺席 ≠ 未知。总线没报错就是「没理由认为有缺席」，健康的总线正常运行时本来就不跑 ping 轮。
  const missingListed = Array.isArray(bus.missing);
  return {
    healthy: !!r.healthy,
    degraded: !!r.degraded,
    reason: r.reason || null,
    percent: typeof battery.percent === 'number' ? battery.percent : null,
    volts: typeof battery.volts === 'number' ? battery.volts : null,
    cpuTempC: typeof r.cpu_temp_c === 'number' ? r.cpu_temp_c : null,
    loopHz: typeof loop.achieved_hz === 'number' ? loop.achieved_hz : null,
    loopTarget: typeof loop.target_hz === 'number' ? loop.target_hz : null,
    missed: typeof loop.missed === 'number' ? loop.missed : 0,
    busErrors: busErrors,
    startupFailures: startupFailures,
    missing: missingListed ? bus.missing.slice() : [],
    missingKnown: missingListed || (startupFailures === 0 && busErrors === 0),
    imuReady: !!imu.ready,
    imuStale: typeof imu.consecutive_stale_blocks === 'number' ? imu.consecutive_stale_blocks : 0,
    motorMaxC: typeof motors.max_c === 'number' ? motors.max_c : null,
    motorMeanC: typeof motors.mean_c === 'number' ? motors.mean_c : null,
    hottest: motors.hottest || '',
  };
}

function jointsOnline(health) {
  if (!health || !health.missingKnown) return null;
  return ALL_JOINT_IDS.length - health.missing.length;
}
