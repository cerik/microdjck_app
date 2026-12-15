/* Microduck · 界面与状态
 *
 * 七块屏与 `mockups/README.md` 的编号一一对应：01 发现 / 02 配网 / 03 驾驶(横屏) /
 * 04 健康 / 05 技能 / 06 设置 / 07 连接失败。状态名沿用 `Common/docs/design.md` §4。
 *
 * 驾驶相关只做三件事：按住摇杆 10 Hz 发 `robot.move`、抬手立刻发零速、STOP 发零速 +
 * `robot.stop`。机器人自己还有 500 ms deadman，这里是第一道。
 */

(() => {
  'use strict';

  const $ = (sel) => document.querySelector(sel);
  const $$ = (sel) => Array.from(document.querySelectorAll(sel));

  const MAX_V = 0.25; // m/s，与 Android 版一致
  const MAX_W = 1.2; // rad/s
  const INTENT_MS = 100;

  const waitMs = (ms) => new Promise((r) => setTimeout(r, ms));

  // 「关于」里的联系方式。邮箱和微信号带复制按钮 —— 它们是拿去用的，不是拿来读的。
  const AUTHOR = {
    name: '崔工（五音智能）',
    email: 'china_cczy@163.com',
    wechat: 'CHINA-CZY',
    city: '上海浦东'
  };

  const State = {
    view: 'discover',
    robot: null,
    conn: 'idle',
    hello: null,
    info: null,
    mode: null,
    // 机器人推送的最后一帧 `robot.state`（`robot.subscribe`，4 Hz）。驾驶页的「驱动中 / 已停」
    // 只能从这里看出来 —— `robot.policies.enabled` 是配置 `[policy] enabled`，不是使能开关。
    robotState: null,
    robotStateAt: 0,
    // 使能开关（`robot.enable`）最近一次确定的答案：true / false / null（还不知道）。
    // 来源：`robot.enable` 回执里的 reason、`robot.relax`、以及 `robot.state` 的 `policy` 字段。
    enabledHint: null,
    enabledHintAt: 0,
    // 最近一次从流里看到 `policy = "homing"` 的时刻：斜坡走完到下一次 robot.policies 轮询回来之间
    // 还有 ≤0.4 s，靠它把这段缝住，按钮不会从「站立中…」闪回一下「站立」。
    homingSeenAt: 0,
    stream: null,
    health: null,
    healthAt: 0,
    net: null,
    video: null,
    skills: null,
    ble: { phase: 'idle', mode: 'ble', pskVisible: false, device: null, authed: false, networks: [], selected: null, message: '', error: '' },
    settings: Store.read('settings', { single: false, stats: true }),
    last: Store.read('last', null),
    trail: [],
    linkSteps: [],
    twist: { vx: 0, vy: 0, vyaw: 0 },
    skillPal: false,
    skillRun: null,
  };

  let link = null;
  let snapshot = null;
  let healthTimer = null;
  let statsTimer = null;
  let intentTimer = null;
  const ble = new Ble();

  /* ── 视图切换 ─────────────────────────────────────────── */

  const TAB_OF = { discover: 'discover', health: 'health', skills: 'skills', settings: 'settings' };
  const TABBED = { discover: 1, health: 1, skills: 1, settings: 1 };

  function show(view) {
    State.view = view;
    document.body.dataset.view = view;
    document.body.classList.toggle('has-tab', !!TABBED[view]);
    $$('.page').forEach((p) => p.classList.toggle('on', p.id === 'page-' + view));
    $$('.tab').forEach((t) => t.classList.toggle('active', t.dataset.tab === TAB_OF[view]));

    const landscape = view === 'drive';
    if (hasNative()) {
      nativeCall('setOrientation', landscape ? 'landscape' : 'portrait').catch(() => {});
      nativeCall('setKeepScreenOn', true).catch(() => {});
    }
    if (view === 'drive') startIntentLoop();
    else { stopIntentLoop(); closeSkillPalette(); }

    if (view === 'drive') applyDriveLayout();
    if (view === 'health') renderHealth();
    if (view === 'skills') renderSkills();
    if (view === 'settings') renderSettings();
    if (view === 'discover') renderDiscover();
  }

  /* ── toast ────────────────────────────────────────────── */

  let toastTimer = null;
  function toast(text) {
    const el = $('#toast');
    el.textContent = text;
    el.classList.add('on');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.remove('on'), 2200);
  }

  /* ── 弹层 ─────────────────────────────────────────────── */

  function openSheet(id) { $('#' + id).classList.add('on'); }
  function closeSheet(id) { $('#' + id).classList.remove('on'); }

  /** 复制到剪贴板：ArkWeb 有 navigator.clipboard，不行就退回「选中 + execCommand」。 */
  async function copyText(text) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch (e) {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.style.cssText = 'position:fixed;top:-100px;opacity:0';
      document.body.appendChild(ta);
      ta.select();
      let ok = false;
      try {
        ok = !!(document.execCommand && document.execCommand('copy'));
      } catch (e2) {
        ok = false;
      }
      document.body.removeChild(ta);
      return ok;
    }
  }

  /** 「关于」里的作者块：值用等宽字体，邮箱和微信各带一个复制按钮。 */
  function authorRows() {
    const rows = [
      { label: '作者', value: AUTHOR.name },
      { label: '邮箱', value: AUTHOR.email, copy: true },
      { label: '微信', value: AUTHOR.wechat, copy: true },
      { label: '地址', value: AUTHOR.city }
    ];
    let html = '<div class="aboutrows">';
    rows.forEach((r) => {
      html += '<div class="arow"><span class="alabel">' + r.label + '</span>' +
        '<span class="avalue' + (r.copy ? ' mono' : '') + '">' + escapeHtml(r.value) + '</span>' +
        (r.copy ? '<button class="copybtn" data-copy="' + escapeHtml(r.value) + '">复制</button>' : '') +
        '</div>';
    });
    return html + '</div>';
  }

  function infoSheet(title, sub, bodyHtml, buttons) {
    $('#infoTitle').textContent = title;
    $('#infoSub').textContent = sub || '';
    $('#infoBody').innerHTML = bodyHtml;
    const box = $('#infoBtns');
    box.innerHTML = '';
    (buttons || []).forEach((b) => {
      const el = document.createElement('button');
      el.className = 'btn ' + (b.kind || 'ghost');
      el.textContent = b.label;
      el.onclick = () => { closeSheet('infoSheet'); if (b.run) b.run(); };
      box.appendChild(el);
    });
    openSheet('infoSheet');
  }

  /* ── 01 发现 ──────────────────────────────────────────── */

  function robotName() {
    if (State.info && State.info.name) return State.info.name;
    if (State.robot && State.robot.name) return State.robot.name;
    return 'Microduck';
  }

  function renderDiscover() {
    const last = State.last;
    const card = $('#lastCard');
    if (!last) {
      card.innerHTML = '<div class="card empty">还没有连接过机器人。<br>开机的机器人会用蓝牙广播自己的 IPv4，扫描到就能直接连。</div>';
      $('#lastSeen').textContent = '—';
    } else {
      const health = State.health;
      const bat = health && health.percent !== null ? Math.round(health.percent) + '%' : '—';
      const volts = health && health.volts !== null ? fixed(health.volts, 2) + ' V' : '—';
      const api = State.hello ? State.hello.api_version : (last.api || null);
      const fw = State.hello ? (State.hello.daemon_version || '—') : (last.fw || '—');
      const online = State.conn === 'connected';
      card.innerHTML =
        '<div class="card hero-card">' +
          '<div class="hero-top">' +
            '<div class="avatar"><svg><use href="#i-duck"/></svg></div>' +
            '<div class="hero-meta">' +
              '<div class="nm">' + escapeHtml(last.name || 'Microduck') +
                (online ? '<span class="tag green">已连接</span>' : '<span class="tag grey">' + (State.conn === 'failed' ? '上次失败' : '未连接') + '</span>') +
              '</div>' +
              '<div class="ad mono">' + escapeHtml(last.host) + '</div>' +
            '</div>' +
          '</div>' +
          '<div class="hero-stats">' +
            '<div><span>电量</span><b>' + bat + '</b><div class="bar"><i style="width:' + (health && health.percent !== null ? clamp(health.percent, 0, 100) : 0) + '%"></i></div></div>' +
            '<div><span>电压</span><b>' + volts + '</b><small>' + (State.mode || '—') + '</small></div>' +
            '<div><span>固件</span><b>' + escapeHtml(String(fw)) + '</b><small>API ' + (api === null || api === undefined ? '—' : api) + '</small></div>' +
          '</div>' +
          '<button class="btn primary hero-btn" id="btnConnect">' +
            '<svg class="ic"><use href="#i-joy"/></svg>' + (online ? '继续驾驶' : '连接并驾驶') +
            '<svg class="ic" style="margin-left:auto"><use href="#i-arrow"/></svg>' +
          '</button>' +
        '</div>';
      $('#lastSeen').textContent = agoText(last.seenAt);
      const btn = $('#btnConnect');
      if (btn) {
        btn.onclick = () => {
          if (State.conn === 'connected') { show('drive'); }
          else connectTo(last.host, last.name);
        };
      }
    }
    $('#footApp').textContent = appVersionText();
    $('#footRobot').textContent = State.hello
      ? '机器人 ' + (State.hello.daemon_version || '?') + ' · API ' + State.hello.api_version
      : '机器人 —';
    renderNear();
  }

  function escapeHtml(s) {
    return String(s === undefined || s === null ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }

  let nearHits = [];
  let allHits = [];
  let nearBusy = false;

  function duckOnly(hits) {
    const byKey = new Map();
    (hits || []).forEach((hit) => {
      if (!hit.duck) return;
      const key = (hit.name || '') + '|' + (hit.ip || '') || hit.id;
      const known = byKey.get(key);
      if (!known || hit.rssi > known.rssi || (hit.extended && !known.extended)) byKey.set(key, hit);
    });
    return Array.from(byKey.values());
  }

  async function scanNear(silent) {
    if (nearBusy) return;
    nearBusy = true;
    const line = $('#scanLine');
    const text = $('#scanText');
    $('#btnRescan').disabled = true;

    if (!hasNative()) {
      line.classList.add('off');
      text.textContent = '当前不是鸿蒙容器：蓝牙不可用，请用下面的手动 IP';
      nearBusy = false;
      $('#btnRescan').disabled = false;
      renderNear();
      return;
    }
    const st = await ble.state();
    $('#brandSub').textContent = st.on ? '蓝牙已开启 · ' + (State.last ? '1 台已连接过' : '尚未连接') : '蓝牙未开启';
    if (!st.on) {
      line.classList.add('off');
      text.textContent = '蓝牙未开启 · 到系统设置里打开蓝牙后重新扫描';
      nearBusy = false;
      $('#btnRescan').disabled = false;
      renderNear();
      return;
    }
    line.classList.remove('off');
    text.textContent = '正在扫描附近 · BLE 广播读取 IPv4';
    try {
      allHits = await ble.scan(6000);
      nearHits = duckOnly(allHits);
    } catch (e) {
      allHits = [];
      nearHits = [];
      text.textContent = '扫描失败：' + errorText(e);
    }
    nearBusy = false;
    $('#btnRescan').disabled = false;
    if (nearHits.length === 0) {
      text.textContent = allHits.length
        ? '扫到 ' + allHits.length + ' 台广播，其中没有 Microduck · 机器人开机后每 5 秒广播一次'
        : '没有扫到任何广播 · 机器人开机后每 5 秒广播一次，可再扫一次';
    } else {
      text.textContent = '扫描完成 · 找到 ' + nearHits.length + ' 台 Microduck（含未联网）';
    }
    renderNear();
    $('#brandSub').textContent = '蓝牙已开启 · 扫描到 ' + nearHits.length + ' 台';
  }

  function renderNear() {
    const list = $('#nearList');
    $('#nearCount').textContent = nearHits.length ? nearHits.length + ' 台 · 按信号排序' : '—';
    if (!nearHits.length) {
      list.innerHTML = '<div class="card empty">' + (hasNative() ? '附近还没有广播' : '浏览器里没有蓝牙') + '</div>';
      return;
    }
    const sorted = nearHits.slice().sort((a, b) => b.rssi - a.rssi);
    list.innerHTML = sorted.map((hit, i) => {
      const ip = hit.ip || '';
      const online = ip && ip !== '0.0.0.0';
      return '<button class="ritem" data-near="' + i + '">' +
        '<div class="avatar sm"><svg><use href="#i-duck"/></svg></div>' +
        '<div class="rmeta2">' +
          '<div class="rn">' + escapeHtml(hit.name || 'Microduck') +
            '<span class="tag ' + (online ? 'green' : 'grey') + '">' + (online ? 'Wi-Fi' : '未联网') + '</span></div>' +
          '<div class="rs mono">' + escapeHtml(online ? ip : (ip === '0.0.0.0' ? '0.0.0.0 · 未拿到地址' : '广播里没有 IP 字段')) +
            ' · ' + hit.rssi + ' dBm</div>' +
        '</div>' +
        '<span class="rstate ' + (online ? 'ok' : '') + '"><i></i>' + (online ? '在线' : '待配网') + '</span>' +
        '<span class="rchev"><svg class="ic"><use href="#i-chev"/></svg></span>' +
      '</button>';
    }).join('');
    Array.from(list.querySelectorAll('.ritem')).forEach((el) => {
      el.onclick = () => {
        const hit = sorted[Number(el.dataset.near)];
        if (!hit) return;
        if (hit.ip && hit.ip !== '0.0.0.0') {
          const name = hit.name || 'Microduck';
          connectTo(hit.ip, name);
        } else {
          openProvision(hit);
        }
      };
    });
  }

  /* ── 连接 ─────────────────────────────────────────────── */

  async function connectTo(host, name) {
    if (!host) return;
    if (link) { link.close(); link = null; }
    stopPolling();
    State.conn = 'signaling';
    State.policies = null;
    State.robotState = null;
    State.robotStateAt = 0;
    State.enabledHint = null;
    State.enabledHintAt = 0;
    State.homingSeenAt = 0;
    State.stream = null;
    State.trail = [];
    note('target ' + host + ':8443');
    showFailSteps([{ state: 'done', label: '扫描并选中机器人', note: host },
      { state: 'active', label: '信令端口 8443', note: '连接中' },
      { state: 'idle', label: 'SDP / ICE 协商', note: '等待' },
      { state: 'idle', label: '控制通道 datachannel', note: '等待' }]);

    const next = new Link(host, {
      onLog: (m) => note(m),
      onState: (state, detail) => onLinkState(host, name, state, detail),
    });
    link = next;
    try {
      await next.open($('#cam'));
      await handshake(host, name);
    } catch (e) {
      onLinkFailed(host, e);
    }
  }

  function note(line) {
    State.trail.push(nowClock() + ' ' + line);
    if (State.trail.length > 60) State.trail.shift();
  }

  function onLinkState(host, name, state, detail) {
    note('state ' + state + (detail ? ' · ' + detail : ''));
    if (state === 'signaling') {
      showFailSteps([{ state: 'done', label: '扫描并选中机器人', note: host },
        { state: 'active', label: '信令端口 8443', note: '握手' },
        { state: 'idle', label: 'SDP / ICE 协商', note: '等待' },
        { state: 'idle', label: '控制通道 datachannel', note: '等待' }]);
    } else if (state === 'negotiating') {
      showFailSteps([{ state: 'done', label: '扫描并选中机器人', note: host },
        { state: 'done', label: '信令端口 8443', note: 'ok' },
        { state: 'active', label: 'SDP / ICE 协商', note: 'offer/answer' },
        { state: 'idle', label: '控制通道 datachannel', note: '等待' }]);
    } else if (state === 'transport-connected') {
      showFailSteps([{ state: 'done', label: '扫描并选中机器人', note: host },
        { state: 'done', label: '信令端口 8443', note: 'ok' },
        { state: 'done', label: 'SDP / ICE 协商', note: 'connected' },
        { state: 'active', label: '控制通道 datachannel', note: '打开中' }]);
    } else if (state === 'connected') {
      State.conn = 'connected';
      showFailSteps([{ state: 'done', label: '扫描并选中机器人', note: host },
        { state: 'done', label: '信令端口 8443', note: 'ok' },
        { state: 'done', label: 'SDP / ICE 协商', note: 'connected' },
        { state: 'done', label: '控制通道 datachannel', note: 'ok' }]);
    } else if (state === 'disconnected' || state === 'channel-closed') {
      State.conn = 'degraded';
      note('链路断开：机器人已按 deadman 自停');
      showDriveBanner('link down', '机器人已自行停止（deadman 500 ms）');
      updateChannelPill();
    } else if (state === 'failed') {
      onLinkFailed(host, new Error(detail || '链路失败'));
    }
  }

  async function handshake(host, name) {
    const hello = await link.call('hello', { api_version: API_VERSION }, 6000);
    if (hello.ok && hello.result) {
      State.hello = hello.result;
      note('hello api ' + hello.result.api_version + ' · ' + (hello.result.daemon_version || '?'));
    } else {
      State.hello = null;
      note('hello 失败：' + rpcErrorText(hello.error));
    }
    const info = await link.call('system.info', {}, 6000);
    if (info.ok) State.info = info.result;
    else State.info = null;
    const net = await link.call('net.status', {}, 6000);
    if (net.ok) State.net = net.result;

    State.robot = { host: host, name: (State.info && State.info.name) || name || 'Microduck' };
    State.last = {
      host: host,
      name: State.robot.name,
      serial: (State.info && State.info.serial) || null,
      api: State.hello ? State.hello.api_version : null,
      fw: State.hello ? State.hello.daemon_version : null,
      seenAt: Date.now(),
    };
    Store.write('last', State.last);

    closeSheet('failSheet');
    updateChannelPill();
    await startRobotStream();
    await pollOnce();
    startPolling();
    renderDiscover();
    const firstRun = !State.last || !Store.read('seenDrive', false);
    Store.write('seenDrive', true);
    show('drive');
    if (firstRun) toast('已连上。未站稳时摇杆会被拒绝，先按「站立」');
    else toast('已连接 ' + State.robot.name);
  }

  function onLinkFailed(host, err) {
    const reason = errorText(err);
    note('failed ' + reason);
    State.conn = 'failed';
    closeSkillPalette();
    clearSkillRun();
    const refused = /8443/.test(reason) || /信令/.test(reason) || /WebSocket/.test(reason);
    $('#failTitle').textContent = refused ? '控制通道未建立' : '连接失败';
    $('#failWhere').textContent = (State.robot ? State.robot.name : 'Microduck') + ' · ' + host;
    $('#failReason').textContent = reason;
    $('#failExplain').innerHTML = refused
      ? '8080 通只说明网页端口通；视频与控制通道在 8443。<span>机器人已自行停止（deadman 500 ms）。</span>'
      : '机器人没能在规定时间内完成这一步。<span>链路断开时机器人会自行停止。</span>';
    // 按**实际进度**画，而不是靠 DOM class 猜：
    // 如果链路已经建立过（四步全 ✓）之后才失败，早先的兜底分支会把四步一起打叉，
    // 连「信令 8443 ok」都标成失败 —— 那等于把已经证明通过的事说成坏的。
    const known = State.linkSteps || [];
    const pending = known.findIndex((s) => s.state !== 'done');
    const short = reason.length > 22 ? reason.slice(0, 22) + '…' : reason;
    const steps = known.map((s, i) => {
      if (i < (pending < 0 ? known.length : pending)) return s;          // 之前就通过了
      if (i === pending) return { state: 'fail', label: s.label, note: short };
      return { state: 'idle', label: s.label, note: '已跳过' };
    });
    if (pending < 0) {
      // 全通了之后才断的：不要说「某一步失败」，另起一行说清是链路断了
      steps.push({ state: 'fail', label: '链路在建立之后断开', note: short });
    }
    showFailSteps(steps);
    openSheet('failSheet');
    updateChannelPill();
  }

  function updateChannelPill() {
    const pill = $('#channelPill');
    const text = { connected: 'channel ok', degraded: 'link down', failed: 'link down' }[State.conn] || 'connecting';
    pill.innerHTML = '<i class="dot"></i>' + text;
    pill.className = 'pill ' + (State.conn === 'connected' ? 'ok' : (State.conn === 'failed' ? 'bad' : 'warn'));
    $('#driveName').textContent = State.robot ? State.robot.name : '—';
    $('#driveAddr').textContent = State.robot ? State.robot.host + ' · WebRTC 8443' : '—';
  }

  function showFailSteps(steps) {
    State.linkSteps = steps;
    $('#failSteps').innerHTML = steps.map((s) => {
      const mark = s.state === 'done' ? '✓' : (s.state === 'fail' ? '!' : (s.state === 'active' ? '·' : '—'));
      return '<div class="cstep ' + (s.state === 'idle' ? '' : s.state) + '"><i>' + mark + '</i><b>' +
        escapeHtml(s.label) + '</b><small>' + escapeHtml(s.note || '') + '</small></div>';
    }).join('');
  }

  /* ── 轮询 ─────────────────────────────────────────────── */

  function startPolling() {
    stopPolling();
    healthTimer = setInterval(pollOnce, 2000);
    statsTimer = setInterval(pollVideo, 1200);
  }

  function stopPolling() {
    if (healthTimer) clearInterval(healthTimer);
    if (statsTimer) clearInterval(statsTimer);
    healthTimer = null;
    statsTimer = null;
  }

  /* ── `robot.state` 流：谁在驱动、使能开没开 ─────────────────────────────────────
   *
   * `robot.policies` 的两半常被读错：
   *   - `enabled` 是**配置** `[policy] enabled`（策略有没有加载），开机后一直是 true，
   *     `robot.enable` 从来不碰它 —— 以前驾驶页拿它当「驱动中」，按钮于是一直显示「暂停」，
   *     按下去也没变化；
   *   - `homed` 才是真的「站稳了没有」（`robot.init` 的斜坡走完才变 true）。
   *
   * 「策略在不在驱动」只在 `robot.state` 流里：`policy` 是这一帧谁在驱动 —— `walk` / `stand` /
   * `ground_pick` … 是驱动；`held`（没使能）、`homing`（robot.init 回位中）、`rest`、
   * `limp_fall` / `limp_pose` 不是。所以连接后 `robot.subscribe` 订一份 4 Hz 的流，
   * 每来一帧就重画按钮和摇杆锁（`core.js` 的 `Rpc.onNotify` 把没有 id 的通知送进来）。
   */
  const POLICY_NOT_DRIVING = { held: 1, homing: 1, rest: 1, limp_fall: 1, limp_pose: 1 };

  function onRpcNotify(msg) {
    if (msg && msg.method === 'robot.state') onRobotState(msg.params);
  }

  function onRobotState(st) {
    if (!st) return;
    State.robotState = st;
    State.robotStateAt = Date.now();
    if (st.policy === 'homing') State.homingSeenAt = Date.now();
    // 回执窗口之外让流来记账：订阅若中途断掉，`enabledHint` 还留着最近的答案。
    if (Date.now() - State.enabledHintAt > 1200 && typeof st.policy === 'string' && st.policy) {
      if (!POLICY_NOT_DRIVING[st.policy]) State.enabledHint = true;
      else if (st.policy === 'held' && !(st.safety && st.safety.picked_up)) State.enabledHint = false;
    }
    if (State.view === 'drive') applyDriveLayout();
  }

  async function startRobotStream() {
    if (!link) return;
    if (link.rpc) link.rpc.onNotify = onRpcNotify;
    const out = await link.call('robot.subscribe', { hz: 4 }, 5000);
    if (out.ok) {
      State.stream = out.result || null;
      note('robot.subscribe ok · ' + ((out.result && out.result.walk) || 'state'));
    } else {
      State.stream = null;
      note('robot.subscribe 失败：' + rpcErrorText(out.error));
    }
  }

  async function pollOnce() {
    if (!link || State.conn !== 'connected') return;
    const health = await link.call('robot.health', {}, 5000);
    if (health.ok && health.result) {
      State.health = parseHealth(health.result);
      State.healthAt = Date.now();
      State.lastError = null;
    } else if (!health.ok) {
      State.lastError = 'robot.health: ' + rpcErrorText(health.error);
    }
    // `robot.policies`：`homed`（站稳没有）与 `mode`；注意它的 `enabled` 是配置，不是使能。
    const policies = await link.call('robot.policies', {}, 5000);
    if (policies.ok && policies.result) State.policies = policies.result;
    const mode = await link.call('robot.mode', {}, 5000);
    if (mode.ok && mode.result) State.mode = mode.result.mode || State.mode;
    updateDrivePills();
    applyDriveLayout();
    if (State.view === 'health') renderHealth();
    if (State.view === 'discover') renderDiscover();
    if (State.view === 'settings') renderSettings();
  }

  async function pollVideo() {
    if (!link || State.conn !== 'connected') return;
    const stats = await link.videoStats();
    if (!stats) return;
    State.video = stats;
    const el = $('#vbadge');
    if (stats.decoded > 0) {
      el.classList.remove('off');
      el.innerHTML = '<i></i>' + (stats.width || '?') + '×' + (stats.height || '?') +
        ' · ' + (stats.fps === null ? '—' : Math.round(stats.fps)) + ' fps · ' +
        (stats.codec ? String(stats.codec).replace('video/', '') : '—') +
        (stats.rtt === null ? '' : ' · ' + stats.rtt + ' ms');
      $('#testPat').classList.remove('on');
      $('#cam').style.opacity = '1';
      if (!Store.read('statsShown', false) && State.settings.stats) Store.write('statsShown', true);
      if (!State.settings.stats) { el.style.display = 'none'; } else { el.style.display = 'flex'; }
    } else {
      el.classList.add('off');
      el.innerHTML = '<i></i>等待视频帧';
      $('#testPat').classList.add('on');
      $('#cam').style.opacity = '0';
    }
  }

  function updateDrivePills() {
    const h = State.health;
    const busPill = $('#pillBus');
    if (h && h.missingKnown) {
      const online = jointsOnline(h);
      busPill.innerHTML = '<svg class="ic"><use href="#i-pulse"/></svg>bus ' + online + '/15';
      busPill.className = 'pill ' + (online === 15 ? 'ok' : 'warn');
    } else {
      busPill.innerHTML = '<svg class="ic"><use href="#i-pulse"/></svg>bus —';
      busPill.className = 'pill';
    }
    $('#pillVolt').innerHTML = '<svg class="ic"><use href="#i-battery"/></svg>' +
      (h && h.volts !== null ? fixed(h.volts, 2) + ' V' : '— V');
    $('#pillTemp').innerHTML = '<svg class="ic"><use href="#i-temp"/></svg>' +
      (h && h.cpuTempC !== null ? Math.round(h.cpuTempC) + '°C' : '—°C');
    $('#pillRtt').innerHTML = '<i class="dot"></i>rtt ' +
      (State.video && State.video.rtt !== null ? State.video.rtt + ' ms' : '—');
    $('#pillRtt').className = 'pill';
  }

  /* ── 03 驾驶 ──────────────────────────────────────────── */

  class Pad {
    constructor(el, knob, onChange) {
      this.el = el;
      this.knob = knob;
      this.onChange = onChange;
      this.radius = 0;
      this.active = false;
      this.x = 0;
      this.y = 0;
      this.pointerId = null;
      el.addEventListener('pointerdown', (ev) => this.down(ev));
      el.addEventListener('pointermove', (ev) => this.move(ev));
      el.addEventListener('pointerup', (ev) => this.up(ev));
      el.addEventListener('pointercancel', (ev) => this.up(ev));
      el.addEventListener('pointerleave', (ev) => this.up(ev));
    }

    measure() {
      const rect = this.el.getBoundingClientRect();
      this.radius = Math.min(rect.width, rect.height) * 0.3;
      this.center = { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
    }

    down(ev) {
      if (this.el.classList.contains('disabled')) return;
      this.measure();
      this.active = true;
      this.pointerId = ev.pointerId;
      try { this.el.setPointerCapture(ev.pointerId); } catch (e) { /* 老引擎 */ }
      this.track(ev);
      ev.preventDefault();
    }

    move(ev) {
      if (!this.active) return;
      this.track(ev);
      ev.preventDefault();
    }

    up(ev) {
      if (!this.active) return;
      this.active = false;
      this.x = 0;
      this.y = 0;
      this.knob.style.transform = 'translate(0px, 0px)';
      this.onChange(0, 0);
      ev.preventDefault();
    }

    track(ev) {
      const dx = ev.clientX - this.center.x;
      const dy = ev.clientY - this.center.y;
      const len = Math.sqrt(dx * dx + dy * dy) || 1;
      const scale = len > this.radius ? this.radius / len : 1;
      this.knob.style.transform = `translate(${dx * scale}px, ${dy * scale}px)`;
      this.x = clamp((dx * scale) / this.radius, -1, 1);
      this.y = clamp((dy * scale) / this.radius, -1, 1);
      this.onChange(this.x, this.y);
    }
  }

  /**
   * 摇杆位移 → twist。proto 的正方向是「左」和「逆时针」，屏幕坐标相反，所以横向两处取负。
   * 单独抽出来是为了能在不动机器人的前提下验证符号：`DuckDiag.twist(1, 0, 0).vy` 必须为负。
   */
  function twistOf(mx, my, turnX) {
    const single = State.settings.single;
    return {
      vx: -my * MAX_V,
      vy: single ? 0 : -mx * MAX_V,
      vyaw: -(single ? mx : turnX) * MAX_W,
    };
  }

  function computeTwist() {
    const mx = padMove ? padMove.x : 0;
    const my = padMove ? padMove.y : 0;
    const turnX = padTurn ? padTurn.x : 0;
    State.twist = twistOf(mx, my, turnX);
    $('#roVx').textContent = 'vx ' + fixed(State.twist.vx, 2);
    $('#roVy').textContent = 'vy ' + fixed(State.twist.vy, 2);
    $('#roVyaw').textContent = 'vyaw ' + fixed(State.twist.vyaw, 2);
    return State.twist;
  }

  function driveBlocked() {
    if (State.conn !== 'connected') return '控制通道未建立 · 摇杆已禁用';
    // 技能执行期间摇杆让位：robot.move 与技能会抢同一个策略
    if (State.skillRun) return '正在执行技能 · 摇杆暂时锁住';
    const state = driveState();
    if (state === 'unhomed') return '还没站稳：robot.move 会被拒绝（not home yet）';
    if (state === 'homing') return '正在站立回位 · 摇杆暂时锁住';
    if (state === 'idle') return '策略未启动：robot.move 会被接受却不会动 · 按「驱动」';
    if (State.modeError) return State.modeError;
    return null;
  }

  /**
   * 策略是不是正在驱动（也就是「使能」开着）。
   *
   * `robot.move` 是**无条件接受**的 intent —— 「能推」和「会动」是两件事：站稳了但没使能时
   * `robot.move` 照样回 accepted:true，机器人却纹丝不动。所以按钮必须说真话。
   * 真假来自三处，按优先级：
   *   1. `robot.state` 流这一帧在驱动（`policy` 不是 held/homing/rest/limp_*）→ 一定开着；
   *   2. `robot.enable` 的回执（reason: `enabled — driving` / `disabled — returning to the home
   *      pose`）刚改了开关，1.2 s 内先按它显示，免得上一帧（还没刷新）把按钮翻回去；
   *   3. 流是新的：`held` 就是没开（被拿起来时 `held` 但使能仍开着 —— `safety.picked_up`）；
   *   4. 流没有或断了：只认回执最近告诉过我们的（`enabledHint`，没说过就是没开）。
   */
  function policyDriving() {
    const rs = State.robotState;
    const fresh = !!(rs && typeof rs.policy === 'string' && rs.policy && (Date.now() - State.robotStateAt) <= 4000);
    if (fresh && !POLICY_NOT_DRIVING[rs.policy]) return true;
    if (State.enabledHint !== null && State.enabledHintAt > 0 && (Date.now() - State.enabledHintAt) <= 1200) {
      return State.enabledHint;
    }
    if (fresh) {
      if (rs.policy === 'held' && rs.safety && rs.safety.picked_up && State.enabledHint === true) return true;
      return false;
    }
    return State.enabledHint === true;
  }

  /**
   * 驾驶页的机器人状态，全部来自机器人自己的回答：
   *   'unknown'  未连接 / 没读到 robot.policies
   *   'unhomed'  没站稳（还没 init，或 relax 过）
   *   'homing'   `robot.init` / `robot.enable` 正在把关节送回站立姿态（流的 policy = homing）
   *   'idle'     站稳了，但策略没在驱动（使能关着）
   *   'driving'  站稳且策略在驱动 —— 只有这一态摇杆才可用
   */
  function driveState() {
    const pol = State.policies;
    if (!pol || State.conn !== 'connected') return 'unknown';
    const rs = State.robotState;
    const fresh = !!(rs && (Date.now() - State.robotStateAt) <= 4000);
    if (fresh && rs.policy === 'homing') return 'homing';
    // 斜坡走完 robotd 立刻把 homed 置真，可我们的 robot.policies 是轮询来的（≤0.4 s 之后才到）：
    // 刚从流里看到过 homing、homed 却还是旧值的这一小段，继续算「回位中」，按钮别闪回「站立」。
    if (!pol.homed && (Date.now() - State.homingSeenAt) <= 1500) return 'homing';
    if (!pol.homed) return 'unhomed';
    return policyDriving() ? 'driving' : 'idle';
  }

  // 上一次画出来的按钮状态：流 4 Hz 地来，状态没变就不动 DOM。
  let driveActionsKey = '';

  function renderDriveActions() {
    const state = driveState();
    const start = $('#btnStart');
    const relax = $('#btnRelax');
    if (!start || !relax) return;

    const connected = State.conn === 'connected';
    // 坐姿是 robot.policies.sitting：init 时若机器人被判定为「坐着」，它会保持坐姿而不是硬拉直。
    const sitting = !!(State.policies && State.policies.sitting);
    const key = (connected ? 'c' : '-') + '|' + state + (state === 'idle' && sitting ? '|sit' : '');
    if (key === driveActionsKey) return;
    driveActionsKey = key;

    // 顶栏保持三颗按钮：一颗「主按钮」（手柄 Start 的两半都在它身上）+ 技能 + 放松。
    // 主按钮本身就是状态机，状态与动作都写在字上，颜色只分「没在驱动 / 在驱动」：
    //   未站稳       电源  「站立」              按 → robot.init（先确认）
    //   回位中（2 s） 电源  「站立中…」           琥珀底，不可按
    //   站稳、未使能  播放  「已站立 · 驱动」      按 → robot.enable 开（坐姿时写「已在坐姿 · 驱动」）
    //   策略在驱动中  暂停  「驱动中 · 暂停」      绿色底，按 → robot.enable 关
    // 以前站稳后「站立」直接消失、主按钮换成「驱动」，而「驱动」又错拿配置 `[policy] enabled`
    // 当使能（一直是 true）→ 一出现就是绿色的「暂停」，按了也不变，看不出 init / enable 到哪一步。
    let icon = 'i-power';
    let label = '站立';
    if (state === 'driving') { icon = 'i-pause'; label = '驱动中 · 暂停'; }
    else if (state === 'idle') { icon = 'i-play'; label = sitting ? '已在坐姿 · 驱动' : '已站立 · 驱动'; }
    else if (state === 'homing') { icon = 'i-power'; label = '站立中…'; }

    start.hidden = false;
    start.disabled = !connected || state === 'homing' || state === 'unknown';
    start.classList.toggle('on', state === 'driving');
    start.classList.toggle('busy', state === 'homing');
    start.innerHTML = '<svg class="ic"><use href="#' + icon + '"/></svg>' + label;
    start.title = state === 'driving' ? '暂停驱动（robot.enable 关闭）'
      : (state === 'idle' ? '开始驱动（robot.enable 开启）'
        : (state === 'homing' ? '正在回位 · robot.init' : '站立 · robot.init'));

    relax.disabled = !connected;
    relax.title = '放松关节 · robot.relax（机器人会软倒）';
  }

  /** 主按钮在「未站稳」时按下：先确认，再 `robot.init`。 */
  function askStandUp() {
    infoSheet('站立 · robot.init', '机器人会通电并回到站立姿态',
      '<div class="banner" style="margin-top:0"><svg class="ic"><use href="#i-alert"/></svg><div>' +
      '确认支撑面平稳、周围没有人和线。<b>没站稳时不能驾驶</b>。</div></div>',
      [{ label: '确认站立', kind: 'primary', run: () => standUp() }, { label: '取消' }]);
  }

  function startIntentLoop() {
    if (intentTimer) return;
    intentTimer = setInterval(() => {
      if (State.view !== 'drive') return;
      // 被挡住时什么都不发：横幅由 applyDriveLayout 统一维护，这里不重复画，免得两处文案打架
      if (driveBlocked()) return;
      const active = (padMove && padMove.active) || (!State.settings.single && padTurn && padTurn.active);
      if (!active) return; // 松手后由 up() 发一次零速，这里不再重复
      const t = computeTwist();
      link.tell('robot.move', { vx: t.vx, vy: t.vy, vyaw: t.vyaw });
    }, INTENT_MS);
  }

  function stopIntentLoop() {
    if (intentTimer) clearInterval(intentTimer);
    intentTimer = null;
    if (link) { link.tell('robot.move', { vx: 0, vy: 0, vyaw: 0 }); }
  }

  function stopNow(why, quiet) {
    State.twist = { vx: 0, vy: 0, vyaw: 0 };
    clearSkillRun();
    if (padMove) { padMove.x = 0; padMove.y = 0; padMove.knob.style.transform = 'translate(0px,0px)'; }
    if (padTurn) { padTurn.x = 0; padTurn.y = 0; padTurn.knob.style.transform = 'translate(0px,0px)'; }
    $('#roVx').textContent = 'vx 0.00';
    $('#roVy').textContent = 'vy 0.00';
    $('#roVyaw').textContent = 'vyaw 0.00';
    if (!link) return;
    link.tell('robot.move', { vx: 0, vy: 0, vyaw: 0 });
    link.tell('robot.stop', {});
    note('STOP ' + (why || ''));
    if (!quiet) toast('已发 robot.stop');
  }

  function showDriveBanner(title, detail) {
    const el = $('#driveBanner');
    const html = '<b>' + escapeHtml(title) + '</b>' + (detail ? '<br>' + escapeHtml(detail) : '');
    // 一帧 `robot.state` 4 次地来，文案没变就别重画（重画会换掉文本节点，翻译层也得跟着重走）
    if (el.classList.contains('on') && el.__html === html) return;
    el.__html = html;
    el.classList.add('on');
    $('#driveBannerText').innerHTML = html;
  }

  function hideDriveBanner() {
    $('#driveBanner').classList.remove('on');
    $('#driveBanner').__html = '';
    window.__blockedShown = false;
  }

  /** `robot.init`：通电并回到站立姿态。之后策略仍未驱动，要走还得 `robot.enable`。 */
  async function standUp() {
    if (!link || State.conn !== 'connected') { toast('未连接'); return; }
    stopNow('站立前先清零');
    const out = await link.call('robot.init', {}, 25000);
    if (!out.ok) {
      toast('robot.init 失败：' + rpcErrorText(out.error));
      return;
    }
    if (out.result && out.result.accepted === false) {
      toast('robot.init 被拒绝：' + (out.result.reason || '未给原因'));
      return;
    }
    // 回位是 2 秒的斜坡（HOME_RAMP）：期间 `robot.state` 的 policy = "homing"、`homed` 还是
    // false，主按钮显示「站立中…」。这里每 ~0.37 s 问一次 robot.policies，站稳的那一刻主按钮就
    // 从「站立中…」变「已站立 · 驱动」（坐姿则是「已在坐姿 · 驱动」），不用等 2 秒一次的轮询节拍。
    toast('robot.init 已接受 · 正在回位（约 2 秒）…');
    const deadline = Date.now() + 15000;
    await waitMs(370);
    await pollOnce();
    while (State.conn === 'connected' && !(State.policies && State.policies.homed) && Date.now() < deadline) {
      await waitMs(370);
      await pollOnce();
    }
    renderDriveActions();
    toast(State.policies && State.policies.homed
      ? (State.policies.sitting ? 'robot.init 完成 · 机器人在坐姿，按「驱动」继续' : '已站立 · 接着按「驱动」')
      : 'robot.init 已接受，但机器人还没报告站稳');
  }

  /**
   * `robot.enable {toggle: true}` —— 手柄的 Start 键。
   *
   * 用 toggle 而不是自己算 `on: !enabled`：机器人拥有这个状态，客户端自己记一份会在
   * `robot.relax`、关机流程、任一端重启之后漂移，于是这一按就变成「按了没反应的那一次」。
   * 回执的 `reason` 会直说结果（`enabled — driving` / `disabled — returning to the home pose`），
   * 按下之后先把按钮翻到那一面，再用下一帧 `robot.state` 确认。
   */
  async function toggleEnable() {
    if (!link || State.conn !== 'connected') { toast('未连接'); return; }
    if (driveState() === 'unhomed' || driveState() === 'homing') { toast('先按「站立」'); return; }
    stopNow('切换驱动前先清零');
    // `on` 是必填字段（`EnableParams` 没有 `#[serde(default)]`，且 `deny_unknown_fields`）：
    // 只发 `{toggle:true}` 会被判 `missing field on`。开着 toggle 时 `on` 被忽略，
    // 但必须带上，所以这里填「取反后的期望值」，读起来也是对的。
    const wantOn = !policyDriving();
    const out = await link.call('robot.enable', { on: wantOn, toggle: true }, 15000);
    if (!out.ok) {
      toast('robot.enable 失败：' + rpcErrorText(out.error));
      return;
    }
    const result = out.result || {};
    if (result.accepted === false) {
      // 拒绝是正常结果而不是错误：安全逻辑可能拒绝在倒下的机器人上启动策略
      infoSheet('robot.enable 被拒绝', '机器人给了原因',
        '<div class="errbox"><b>' + escapeHtml(result.reason || '未给原因') + '</b>' +
        '<p>这是机器人自己的判断，没有翻译。</p></div>',
        [{ label: '知道了', kind: 'primary' }]);
      await pollOnce();
      return;
    }
    const reason = String(result.reason || '');
    const turnedOn = /^enabled\b/.test(reason) ? true : (/^disabled\b/.test(reason) ? false : wantOn);
    State.enabledHint = turnedOn;
    State.enabledHintAt = Date.now();
    renderDriveActions();
    // 状态流 4 Hz：等一帧（~250 ms）落地，再轮询 homed/mode，然后按机器人的实时回答给结论。
    await waitMs(350);
    await pollOnce();
    renderDriveActions();
    const now = driveState();
    toast(now === 'driving'
      ? '策略已启动 · 摇杆可以推了（机器人会动）'
      : (turnedOn ? '已下发使能 · 但策略还没在驱动（看横幅上的原因）' : '策略已停止 · 机器人回到站立姿态'));
  }

  /** `robot.relax`：切断力矩。机器人会软倒，所以调用点必须先确认。 */
  async function relaxNow() {
    if (!link || State.conn !== 'connected') { toast('未连接'); return; }
    stopNow('放松前先清零');
    const out = await link.call('robot.relax', {}, 15000);
    if (out.ok) {
      // robotd 的 request_relax 同时清掉使能（enabled = false）
      State.enabledHint = false;
      State.enabledHintAt = Date.now();
    }
    toast(out.ok ? 'robot.relax 已下发 · 机器人会软倒' : 'robot.relax 失败：' + rpcErrorText(out.error));
    await pollOnce();
    renderDriveActions();
  }

  /* ── 04 健康 ──────────────────────────────────────────── */

  function renderHealth() {
    const h = State.health;
    const name = robotName();
    $('#healthSub').textContent = name + ' · ' + (State.healthAt ? nowClock() : '等待首次应答');
    const online = jointsOnline(h);
    $('#healthBusPill').innerHTML = '<i class="dot"></i>' + (online === null ? '—' : online + '/15');
    $('#healthBusPill').className = 'pill ' + (online === 15 ? 'ok' : (online === null ? '' : 'bad'));

    const ring = $('#healthRing');
    const ratio = online === null ? 0 : clamp(online / 15, 0, 1);
    const color = online === 15 ? '#3DDC84' : (online === null ? '#232B34' : '#FFB020');
    ring.style.background = `conic-gradient(${color} 0 ${ratio * 100}%, #232B34 0)`;
    $('#ringValue').textContent = online === null ? '—' : online + '/15';

    $('#sBattery').innerHTML = h && h.percent !== null
      ? Math.round(h.percent) + '%<small>' + fixed(h.volts, 2) + ' V</small>' : '—';
    $('#sTemp').innerHTML = h && h.cpuTempC !== null ? Math.round(h.cpuTempC) + '°C' : '—';
    $('#sLoop').innerHTML = h && h.loopHz !== null
      ? fixed(h.loopHz, 1) + '<small>Hz</small>' : '—';
    $('#sRtt').innerHTML = State.video && State.video.rtt !== null
      ? State.video.rtt + '<small>ms</small>' : '—';

    const banners = [];
    if (!h) {
      banners.push(banner('warn', '还没有 health 应答', '控制通道已建立但 robot.health 没回。' + (State.lastError || '')));
    } else {
      if (!h.healthy) banners.push(banner('warn', '机器人自报不健康', (h.reason || '未给出原因') + (h.degraded ? '（板级问题，不是本版本引入）' : '')));
      if (h.missingKnown && h.missing.length > 0) {
        banners.push(banner('warn', 'bus ' + (15 - h.missing.length) + '/15', '关节未应答：ID ' + h.missing.join(' / ') + ' · 查舵机线或供电'));
      }
      if (!h.imuReady) banners.push(banner('warn', 'IMU 未就绪', 'imu.ready = false · 姿态估计不可信'));
      if (State.modeError) banners.push(banner('bad', '驾驶被拒绝', State.modeError));
    }
    $('#healthBanner').innerHTML = banners.join('');

    const rows = JOINT_GROUPS.map((g) => {
      const chips = g.ids.map((id) => {
        if (!h || !h.missingKnown) return '<span class="unknown">' + id + '</span>';
        return h.missing.indexOf(id) >= 0 ? '<span class="miss">' + id + '</span>' : '<span>' + id + '</span>';
      }).join('');
      const miss = h && h.missingKnown ? g.ids.filter((id) => h.missing.indexOf(id) >= 0).length : -1;
      const count = miss < 0 ? '—' : (5 - miss) + '/5';
      return '<div class="srow"><div class="sname">' + g.name + '<small>' + g.suffix + '</small></div>' +
        '<div class="chips">' + chips + '</div>' +
        '<span class="scount' + (miss > 0 ? ' bad' : '') + '">' + count + '</span></div>';
    }).join('');
    $('#servoRows').innerHTML = rows;
    $('#servoMore').textContent = h && h.missingKnown
      ? (h.missing.length ? h.missing.length + ' 个缺席' : '3 组 · 无缺席') : '未知';

    const imuNote = h
      ? (h.imuReady ? (h.imuStale > 0 ? 'stale ' + h.imuStale + ' 次' : '姿态正常') : '未就绪')
      : '—';
    $('#sysRows').innerHTML = [
      sysRow('pulse', 'IMU', imuNote + (h && h.loopTarget ? ' · 环 ' + fixed(h.loopTarget, 0) + ' Hz' : ''), h && h.imuReady ? ['ok', '正常'] : ['warn', '异常']),
      sysRow('cam', '摄像头', State.video && State.video.decoded > 0
        ? 'H.264 ' + (State.video.width || '?') + '×' + (State.video.height || '?')
        : '没有解码出帧 · 可能是测试图源', State.video && State.video.decoded > 0 ? ['ok', '出帧'] : ['warn', '无画面']),
      sysRow('temp', '电机温度', h && h.motorMaxC !== null ? '最高 ' + fixed(h.motorMaxC, 1) + '°C · 均值 ' + fixed(h.motorMeanC, 1) + '°C' : '未上报',
        h && h.motorMaxC !== null && h.motorMaxC > 70 ? ['warn', '偏热'] : ['ok', '正常']),
      sysRow('pulse', '控制环', h && h.loopHz !== null ? fixed(h.loopHz, 1) + ' Hz · missed ' + h.missed : '未上报',
        h && h.loopHz !== null && h.loopHz < (h.loopTarget || 45) * 0.9 ? ['warn', '偏慢'] : ['ok', '正常']),
    ].join('');
    $('#healthWhen').textContent = State.healthAt ? '刷新于 ' + nowClock() : '—';

    const events = [];
    if (State.hello) events.push(ev('', 'hello', 'API ' + State.hello.api_version + ' · ' + (State.hello.daemon_version || '?')));
    if (State.info) events.push(ev('', 'system.info', (State.info.name || '') + ' · uptime ' + Math.round((State.info.uptime_seconds || 0) / 60) + ' min'));
    if (State.mode) events.push(ev('', 'robot.mode', State.mode));
    if (h) events.push(ev('', 'robot.health', (h.healthy ? 'healthy' : 'unhealthy') + (h.reason ? ' · ' + h.reason : '')));
    $('#evCard').innerHTML = events.join('') || '<div class="ev"><time>—</time><b>还没有事件</b></div>';
  }

  function banner(kind, title, detail) {
    return '<div class="banner' + (kind === 'bad' ? ' bad' : '') + '"><svg class="ic"><use href="#i-alert"/></svg>' +
      '<div><b>' + escapeHtml(title) + '</b>　' + escapeHtml(detail) + '</div></div>';
  }

  function sysRow(icon, title, detail, badge) {
    return '<div class="sysrow"><span class="sico"><svg class="ic"><use href="#i-' + icon + '"/></svg></span>' +
      '<div class="sysmeta"><b>' + escapeHtml(title) + '</b><small>' + escapeHtml(detail) + '</small></div>' +
      '<span class="pill ' + badge[0] + '">' + escapeHtml(badge[1]) + '</span></div>';
  }

  function ev(time, title, detail) {
    return '<div class="ev"><time>' + escapeHtml(time || nowClock()) + '</time><b>' + escapeHtml(title) +
      '</b><span class="evcode">' + escapeHtml(detail) + '</span>' +
      '<svg class="ic"><use href="#i-check"/></svg></div>';
  }

  /* ── 05 技能 ──────────────────────────────────────────── */

  let skillFilter = 'all';

  /* ── 驾驶页技能浮层 ───────────────────────────────────────
     技能的「列出」和「执行」都在驾驶页内完成：不旋转、不换页。
     名字是配置给的任意字符串（`pub type Skill = String`），所以图标只能
     「已知名/关键字匹配 + 兜底」，不能假设技能只有五个。 */
  const SKILL_LOOK = [
    { re: /^kick_left$/i, icon: 'i-kick', label: '左踢' },
    { re: /^kick_right$/i, icon: 'i-kick', label: '右踢' },
    { re: /kick|step|chass/i, icon: 'i-kick', label: '踢' },
    { re: /pick|grab|grasp/i, icon: 'i-pick', label: '捡起' },
    { re: /sit|seat|down|rest/i, icon: 'i-sit', label: '坐/站' },
    { re: /roll|flip|tumble|somersault|roulade/i, icon: 'i-roll', label: '翻滚' },
    { re: /wave|wag|nod|shake|hello|hand|^(hi|hey)$/i, icon: 'i-wave', label: '招手' },
    { re: /dance|sing|sound|quack|^(yes|no)$|sad|happy|angry|love|cute/i, icon: 'i-note', label: '' },
    { re: /stand|hold/i, icon: 'i-power', label: '站住' },
  ];

  function skillLook(name) {
    const key = String(name);
    for (const k of SKILL_LOOK) {
      if (k.re.test(key)) return { icon: k.icon, label: k.label || key };
    }
    return { icon: 'i-spark', label: key };
  }

  /** `robot.skills` 的两张表合并成一行：表里的技能带时长，daemon 自带的不带。 */
  function skillRows() {
    const data = State.skills || {};
    const rows = [];
    (data.skills || []).forEach((s) => rows.push({ name: s.name, dur: s.duration, kind: 'table' }));
    (data.built_in || []).forEach((n) => {
      if (!rows.some((r) => r.name === n)) rows.push({ name: n, dur: null, kind: 'builtin' });
    });
    return rows;
  }

  function toggleSkillPalette() {
    if (State.skillPal) { closeSkillPalette(); return; }
    State.skillPal = true;
    const pal = $('#skillPal');
    if (pal) { pal.classList.add('on'); pal.setAttribute('aria-hidden', 'false'); }
    $('#btnSkills').classList.add('on');
    renderSkillPalette();
    loadSkills();
  }

  function closeSkillPalette() {
    State.skillPal = false;
    const pal = $('#skillPal');
    if (pal) { pal.classList.remove('on'); pal.setAttribute('aria-hidden', 'true'); }
    const btn = $('#btnSkills');
    if (btn) btn.classList.remove('on');
  }

  function clearSkillRun() {
    if (!State.skillRun) return;
    if (State.skillRun.timer) clearInterval(State.skillRun.timer);
    State.skillRun = null;
    if (State.view === 'drive') applyDriveLayout();
    if (State.skillPal) renderSkillPalette();
  }

  function startSkillRun(name, seconds) {
    clearSkillRun();
    // 自带技能没有时长（daemon 自己驱动，表里不写），给一个上限让进度条与锁有一个尽头
    const ms = Math.max(800, Math.round((seconds || 4) * 1000));
    State.skillRun = { name: name, ms: ms, start: Date.now(), timer: null };
    State.skillRun.timer = setInterval(() => {
      const run = State.skillRun;
      if (!run) return;
      const done = Date.now() - run.start;
      const bar = document.querySelector('#skGrid .skrun .pbar i');
      if (bar) bar.style.width = Math.min(100, (done / run.ms) * 100).toFixed(1) + '%';
      if (done >= run.ms) clearSkillRun();
    }, 100);
    renderSkillPalette();
    applyDriveLayout();
  }

  function renderSkillPalette() {
    const grid = $('#skGrid');
    const foot = $('#skFoot');
    const note = $('#skNote');
    if (!grid || !foot || !note) return;

    if (State.skillRun) {
      const look = skillLook(State.skillRun.name);
      grid.innerHTML = '<div class="skrun"><svg class="ic"><use href="#' + look.icon + '"/></svg>' +
        '<div class="skrmeta"><b>正在执行 · ' + escapeHtml(look.label) + '</b>' +
        '<div class="pbar"><i style="width:0"></i></div></div>' +
        '<button class="ministopper" id="skRunStop">STOP</button></div>';
      const stop = $('#skRunStop');
      if (stop) stop.onclick = () => { stopNow('技能中止'); toast('已发 robot.stop'); };
      foot.classList.remove('on');
      return;
    }

    const rows = skillRows();
    if (State.conn !== 'connected' && !State.__palStub) {
      grid.innerHTML = '<div class="skmsg">未连接控制通道：技能只能在 <b>8443</b> 上调（BLE 侧拒绝驾驶类调用）。</div>';
      foot.classList.remove('on');
      return;
    }
    if (!State.skills) {
      grid.innerHTML = '<div class="skmsg">正在读 <b>robot.skills</b>…</div>';
      foot.classList.remove('on');
      return;
    }
    if (!rows.length) {
      grid.innerHTML = '<div class="skmsg">这台机器人<b>没有技能</b>：策略集里没有技能网络，' +
        '`robot.skills` 返回空。行走、站立在顶栏，不在技能里。</div>';
      foot.classList.add('on');
      note.textContent = State.skillsError || 'robot.skills · 0 个';
      return;
    }

    grid.innerHTML = rows.map((r) => {
      const look = skillLook(r.name);
      const dur = (r.dur === null || r.dur === undefined) ? '' : Math.round(r.dur) + 's';
      return '<button class="sk" data-skill="' + escapeHtml(r.name) + '" title="' + escapeHtml(r.name) + '">' +
        (dur ? '<span class="sdur">' + dur + '</span>' : '') +
        '<svg class="ic"><use href="#' + look.icon + '"/></svg>' +
        '<b>' + escapeHtml(look.label) + '</b></button>';
    }).join('');
    Array.from(grid.querySelectorAll('.sk')).forEach((el) => { el.onclick = () => confirmSkill(el.dataset.skill); });

    const state = driveState();
    foot.classList.add('on');
    note.textContent = skillFootNote(state, rows.length);
  }

  function skillFootNote(state, count) {
    return state === 'driving'
      ? count + ' 个可用 · 点图标执行（会先确认）'
      : (state === 'unhomed' ? '还没站稳：robot.do 会回「正在回位」'
        : (state === 'homing' ? '正在站立回位：robot.do 会回「正在回位」'
          : (state === 'idle' ? '策略未启动：robot.do 会回「press Start」' : '还没读到 robot.policies')));
  }

  /** 只更新浮层底部那行说明，不重画瓦片 —— 瓦片每 2 s 重画一次会吃掉滚动位置和正在按下的手指。 */
  function updateSkillFoot() {
    const note = $('#skNote');
    const foot = $('#skFoot');
    if (!note || !foot || !State.skillPal || State.skillRun) return;
    const rows = skillRows();
    if (!rows.length) return;
    foot.classList.add('on');
    note.textContent = skillFootNote(driveState(), rows.length);
  }

  async function loadSkills() {
    if (!link || State.conn !== 'connected') { renderSkills(); return; }
    if (State.conn === 'connected') State.__palStub = false;
    const out = await link.call('robot.skills', {}, 8000);
    if (out.ok) {
      State.skills = out.result || { skills: [], built_in: [] };
      State.skillsError = null;
    } else {
      State.skillsError = rpcErrorText(out.error);
    }
    const policies = await link.call('robot.policies', {}, 8000);
    if (policies.ok && policies.result) State.policies = policies.result;
    renderSkills();
    renderSettings();
    if (State.skillPal) renderSkillPalette();
  }

  function renderSkills() {
    const data = State.skills;
    const table = (data && data.skills) || [];
    const builtin = (data && data.built_in) || [];
    const total = table.length + builtin.length;
    $('#skillsSub').textContent = data
      ? 'robot.skills · ' + total + ' 个可用'
      : (State.conn === 'connected' ? '还没有读取 · 点右上刷新' : '需要连接机器人');

    const items = [];
    table.forEach((s) => items.push({ name: s.name, kind: 'table', duration: s.duration, note: '策略表' + (s.overridden ? ' · 覆盖过' : '') }));
    builtin.forEach((n) => items.push({ name: n, kind: 'builtin', duration: null, note: '内置 · daemon 驱动' }));

    const shown = items.filter((i) => skillFilter === 'all' || i.kind === skillFilter);
    $('#catRow').style.display = items.length ? 'flex' : 'none';
    if (!shown.length) {
      const why = State.skillsError
        ? State.skillsError
        : (State.conn === 'connected'
          ? '这台机器人没有技能表：robot.skills 返回空。策略槽位在下面，仍然可以驾驶。'
          : '先连接机器人，再读取 robot.skills。');
      $('#skillGrid').innerHTML = '<div class="card empty wide">' + escapeHtml(why) + '</div>';
    } else {
      $('#skillGrid').innerHTML = shown.map((i) =>
        '<button class="skill" data-skill="' + escapeHtml(i.name) + '">' +
          '<span class="sdur">' + (i.duration === null || i.duration === undefined ? '—' : Math.round(i.duration) + 's') + '</span>' +
          '<div class="semo">' + (i.kind === 'builtin' ? '⚙️' : '🦆') + '</div>' +
          '<div class="smeta"><b>' + escapeHtml(i.name) + '</b><small>' + escapeHtml(i.note) + '</small></div>' +
        '</button>').join('');
      Array.from($('#skillGrid').querySelectorAll('.skill')).forEach((el) => {
        el.onclick = () => confirmSkill(el.dataset.skill);
      });
    }
    $('#runningCard').innerHTML = '';
    renderPolicySlots();
    $('#skillsNote').innerHTML = '执行中随时按 <b>STOP</b>；未站稳时 <b>robot.do — not home yet</b> 会原样透出。';
  }

  /** 策略槽位（只读）：这里才看得出「哪几个策略被覆盖成空」和是否 enabled/homed。 */
  function renderPolicySlots() {
    const pol = State.policies;
    if (!pol) {
      $('#policyNote').textContent = 'robot.policies · 未读取';
      const host = $('#policySlots');
      if (host) host.remove();
      return;
    }
    // `pol.enabled` 是配置 `[policy] enabled`（策略有没有加载），不是「正在驱动」——
    // 后者只写在驾驶页的按钮上，来自 `robot.state` 流。这里照实写「已加载 / 未加载」。
    $('#policyNote').textContent = (pol.enabled ? '已加载' : '未加载') + ' · ' +
      (pol.homed ? '已站稳' : '未站稳') + ' · ' + pol.mode + (pol.sitting ? ' · 坐着' : '');
    let host = $('#policySlots');
    if (!host) {
      host = document.createElement('div');
      host.className = 'setlist';
      host.id = 'policySlots';
      host.style.marginTop = '9px';
      $('.policy').insertAdjacentElement('afterend', host);
    }
    const slots = (pol.slots || []).map((s) => {
      const state = s.error
        ? '<span class="pill bad">错误</span>'
        : (s.path ? '<span class="pill ok">' + escapeHtml(s.origin || '自定义') + '</span>' : '<span class="pill warn">空</span>');
      // 路径和错误原文走 `mono`（不参与界面翻译）；没有路径时那半句是界面文案，不能进 `mono`，
      // 否则切到英文之后整行只剩它还是中文。
      const sub = s.error || s.path;
      return '<div class="setrow"><span class="setico"><svg class="ic"><use href="#i-spark"/></svg></span>' +
        '<div class="setmeta"><b>' + escapeHtml(s.slot) + '</b>' +
        '<small' + (sub ? ' class="mono"' : '') + '>' + escapeHtml(sub || '没有加载策略') + '</small></div>' +
        state + '</div>';
    }).join('');
    host.innerHTML = slots || '<div class="setrow"><div class="setmeta"><b>没有槽位</b></div></div>';
  }

  function confirmSkill(name) {
    const look = skillLook(name);
    infoSheet('执行技能 ' + look.label, 'robot.do · 机器人会动',
      '<div class="banner" style="margin-top:0"><svg class="ic"><use href="#i-alert"/></svg><div>' +
      '确认机器人周围没有人和障碍物。<b>策略未启动</b>或<b>正在回位</b>时会拒绝，原因原样显示。</div></div>',
      [{ label: '确认执行', kind: 'primary', run: () => runSkill(name) }, { label: '取消' }]);
  }

  /**
   * `robot.do {skill: name}`。
   *
   * 两处曾经都错了：参数键是 `skill`（`DoParams` 是 `deny_unknown_fields` 的，发 `name` 直接
   * 解析失败），而拒绝是**正常结果**（`IntentResult{accepted:false,reason}`，`ok` 仍为 true），
   * 所以拒绝也会被当成「已接受」。两者都只会在真机上暴露，静态看不出来。
   */
  async function runSkill(name) {
    if (!link || State.conn !== 'connected') { toast('未连接'); return; }
    const look = skillLook(name);
    stopNow('执行技能前先清零', true);
    const out = await link.call('robot.do', { skill: name }, 12000);
    const refused = out.ok && out.result && out.result.accepted === false;
    if (out.ok && !refused) {
      toast('robot.do ' + look.label + ' 已接受');
      const row = skillRows().find((r) => r.name === name);
      startSkillRun(name, row ? row.dur : null);
      $('#runningCard').innerHTML = '<div class="card running-card"><div class="ricon2">🦆</div>' +
        '<div class="rmeta3"><div class="rtop"><b>正在执行 · ' + escapeHtml(look.label) + '</b><span class="pill accent">robot.do</span></div>' +
        '<div class="pbar"><i style="width:62%"></i></div><small class="mono">' + escapeHtml(JSON.stringify(out.result || {}).slice(0, 80)) + '</small></div>' +
        '<button class="ministopper" id="miniStop">STOP</button></div>';
      const stop = $('#miniStop');
      if (stop) stop.onclick = () => stopNow('技能中止');
      return;
    }
    const text = refused ? (out.result.reason || '未给原因') : rpcErrorText(out.error);
    infoSheet('robot.do — ' + text, refused ? '机器人拒绝了这次技能' : '协议拒绝原样透出',
      '<div class="errbox"><b>' + escapeHtml(text) + '</b><p>这是机器人自己给的答案，没有翻译。</p></div>',
      [{ label: '知道了', kind: 'primary' }]);
  }

  /* ── 06 设置 ──────────────────────────────────────────── */

  function appVersionText() {
    const info = State.appInfo;
    if (!info) return '—';
    return info.version + ' (' + info.code + ')';
  }

  function renderSettings() {
    const h = State.health;
    $('#settingsSub').textContent = (State.robot ? State.robot.name : '未连接') + ' · 当前会话';
    $('#pairPill').innerHTML = '<svg class="ic"><use href="#i-shield"/></svg>' +
      (ble.connected
        ? ((ble.bonded ? 'BLE 已配对' : 'BLE 已连') + (ble.encrypted ? '' : ' · 未加密'))
        : (State.conn === 'connected' ? 'WebRTC' : '未连接'));
    $('#setName').textContent = robotName();
    $('#setAddr').textContent = State.robot
      ? State.robot.host + ' · ' + (State.hello && State.hello.daemon_version ? '固件 ' + State.hello.daemon_version : '固件 —')
      : '—';
    $('#setNet').textContent = State.conn === 'connected' ? 'Wi-Fi 已连接' : (State.conn === 'failed' ? '连接失败' : '未连接');
    $('#setNet').className = 'pill ' + (State.conn === 'connected' ? 'ok' : '');
    $('#setApi').textContent = 'API ' + (State.hello ? State.hello.api_version : '—');
    const ds = driveState();
    $('#setDrive').textContent = ds === 'driving' ? '驱动中'
      : (ds === 'homing' ? '站立中…'
        : (ds === 'idle' ? '已站稳 · 未驱动' : (ds === 'unhomed' ? '未站稳' : '驱动 —')));
    $('#setDrive').className = 'pill ' + (ds === 'driving' ? 'ok' : (ds === 'idle' ? 'warn' : ''));
    $('#setBat').textContent = h && h.percent !== null ? Math.round(h.percent) + '%' : '—';
    $('#setVolt').textContent = h && h.volts !== null ? fixed(h.volts, 2) + ' V' : '—';
    const online = !!(State.net && State.net.state === 'connected');
    // 这一行是「配置鸭子要连哪个 Wi-Fi」：在线就直接用当前连接改，离线只能走蓝牙。
    // 不叫「更换 Wi-Fi」—— 鸭子还没有 Wi-Fi（新机、搬了家）或正在用自己热点时，没有东西可「换」。
    $('#rowWifiSub').textContent = online
      ? State.net.ssid + ' · ' + (State.net.signal === undefined ? '—' : State.net.signal + '%') + ' · ' +
        (State.net.ip4 || '无地址')
      : '鸭子不在线 —— 配置 Wi-Fi 只能走蓝牙';
    const wifiBadge = $('#rowWifiBadge');
    if (wifiBadge) wifiBadge.textContent = online ? '直接配置' : '需要蓝牙';
    const directState = $('#rowDirectState');
    if (directState) {
      // The access point's gateway is the only host that means "the duck is serving its own
      // network"; anything else is a robot joined to somebody else's.
      // 断开时别写「直连中」：手机可能已经从那个热点上掉下来了（鸭子重启、或被顶掉），
      // 而 `State.robot` 还留着最后一次的地址。
      directState.textContent = State.robot && State.robot.host === '10.42.0.1'
        ? (State.conn === 'connected' ? '直连中' : '已断开')
        : '—';
    }
    // 两个事实分开报：`bonded` = 手机系统里有没有这台鸭子的配对记录；
    // `encrypted` = 这条链路有没有加密（btd 跑 --insecure-no-pairing 时一定是 false）。
    $('#rowBtState').textContent = ble.connected
      ? ((ble.bonded ? '已配对' : '已连接') + (ble.encrypted ? '' : ' · 未加密'))
      : '未连接';
    const langState = $('#rowLangState');
    if (langState) langState.textContent = I18N.label();
    $('#tgSingle').classList.toggle('on', !!State.settings.single);
    $('#tgStats').classList.toggle('on', !!State.settings.stats);
    $('#rowStatsSub').textContent = State.video && State.video.decoded > 0
      ? (State.video.width || '?') + '×' + (State.video.height || '?') + ' · ' +
        (State.video.fps === null ? '—' : Math.round(State.video.fps)) + ' fps · ' + (State.video.rtt === null ? '—' : State.video.rtt + ' ms')
      : '分辨率 · fps · 编码 · rtt';
    $('#aboutSub').textContent = '版本 ' + appVersionText();
    $('#footApp').textContent = appVersionText();
    $('#footRobot').textContent = State.hello
      ? '机器人 ' + (State.hello.daemon_version || '?') + ' · API ' + State.hello.api_version
      : '机器人 —';
  }

  /* ── 02 配网 ──────────────────────────────────────────── */

  let provStep = 1;
  let bleKeepalive = null;

  /**
   * 配网页开着的时候每 10 s 发一次 `hello`。
   *
   * 真机上 BLE 链路**空着 30 秒左右就会被断开**（hilog：`state=0 reason=2`，18:22:09 连上、
   * 18:22:37 掉线，中间一个字节都没发）。配网偏偏是个慢动作：找 SSID、输密码，很容易超过 30 s，
   * 一到那一步链路已经没了，后面的 `system.authenticate` 就永远等不到回音。
   * `hello` 是认证前唯一允许的调用，正好拿来当心跳。
   */
  function startBleKeepalive() {
    stopBleKeepalive();
    bleKeepalive = setInterval(async () => {
      if (!ble.connected || State.view !== 'provision') return;
      const out = await ble.call('hello', { api_version: API_VERSION }, 5000);
      if (!out.ok) {
        State.ble.error = '蓝牙链路断了：' + rpcErrorText(out.error) + '（重新点一次机器人那行）';
        stopBleKeepalive();
        renderProvision();
      }
    }, 10000);
  }

  function stopBleKeepalive() {
    if (bleKeepalive) clearInterval(bleKeepalive);
    bleKeepalive = null;
  }

  /**
   * 配置 Wi-Fi 有两条路，走哪条取决于鸭子还能不能用现在的网络够到。
   *
   * - `lan`：鸭子已经在线 → 就用这条 WebSocket 直连改，扫网 6 秒、换网几秒，人不用站到旁边。
   * - `ble`：鸭子没网（新环境、第一次、被搬走过）→ 只能靠近它走 BLE：扫描→连接→认证。
   *
   * 先把两条都留成同一个页面，因为「选网 + 输密码 + 连接」这几屏完全一样；差别只在通道和前两步。
   */
  function lanUsable() {
    return !!(link && link.dc && link.dc.readyState === 'open');
  }

  /** 配网页当前该用哪条通道发 RPC。两者签名一致，所以调用处不用分支。 */
  function provChannel() {
    // 只用于**读**（`net.scan` / `net.status`）：`net.connect`、`net.forget`、`net.mode`
    // 这些写操作在 WebRTC 通道上是拒绝的（`mediad/src/route.rs`），只能走 BLE。
    return State.ble.mode === 'lan' ? link : ble;
  }

  function openProvision(hit, mode) {
    // 从哪个页面进来的，返回就回哪儿：从「设置」点进来却退到「发现」，会让人以为走错了。
    State.ble.from = document.body.dataset.view === 'provision' ? 'settings' : (document.body.dataset.view || 'discover');
    State.ble.mode = (mode === 'lan' && lanUsable()) ? 'lan' : 'ble';
    State.ble.phase = 'idle';
    State.ble.device = hit || null;
    State.ble.networks = [];
    State.ble.selected = null;
    State.ble.message = State.ble.mode === 'lan'
      ? '通过局域网扫描附近的 Wi-Fi'
      : (hit ? '准备连接 ' + (hit.name || hit.id) : '扫描 BLE 广播');
    // 这三项必须清：上一次会话的 authed/hello 留着，会让「认证并读取网络」按钮在还没连上
    // 的时候就是可用的（真机上就这么空点过一次，然后对着一个没连上的链路发 RPC）。
    State.ble.authed = false;
    State.ble.hello = null;
    State.ble.error = '';
    provStep = State.ble.mode === 'lan' ? 3 : 1;
    show('provision');
    renderProvision();
    if (State.ble.mode === 'lan') runProvisionScanNet();
    else if (hit) runProvisionConnect(hit);
    else runProvisionScan();
  }

  function setStep(n) {
    provStep = n;
    Array.from($('#provSteps').children).forEach((el) => {
      if (!el.dataset.step) return;
      const s = Number(el.dataset.step);
      el.className = 'st' + (s < n ? ' done' : (s === n ? ' on' : ''));
      el.querySelector('i').textContent = s < n ? '✓' : String(s);
    });
  }

  function renderProvision() {
    const body = $('#provBody');
    const b = State.ble;
    const lan = b.mode === 'lan';
    const online = !!(State.net && State.net.state === 'connected');
    $('#provState').innerHTML = '<i class="dot"></i>' + (lan
      ? (online ? '在线 · ' + (State.net.ssid || '已连网') : '局域网未连接')
      : (ble.connected
        ? ((ble.bonded ? '已配对' : '已连接') + (ble.encrypted ? '' : ' · 未加密'))
        : '未连接'));
    $('#provState').className = 'pill ' + ((lan ? online : ble.connected) ? 'ok' : '');
    $('#provSub').textContent = lan
      ? (State.robot ? State.robot.host : '走当前网络')
      : (b.device ? (b.device.name || b.device.id) : '选择机器人');
    const title = $('#provTitle');
    if (title) title.textContent = lan ? '配置 Wi-Fi' : '蓝牙配网';
    const footHint = $('#provFootHint');
    if (footHint) {
      footHint.textContent = lan
        ? '扫描走当前网络；真正下发要临时用蓝牙（手机就在旁边），密码不经过云端。配好回「发现」页重新连它。'
        : 'Wi-Fi 密码只走蓝牙，不经过云端。配网成功后请断开蓝牙，改走 8443 驾驶。';
    }
    // 局域网这条路没有「蓝牙 / 认证」两步：把四条步骤条摆在那儿只会让人以为还差什么。
    $('#provSteps').style.display = lan ? 'none' : '';
    setStep(provStep);

    if (!hasNative()) {
      body.innerHTML = '<div class="card empty">这次运行的容器没有蓝牙原生桥。<br>用「发现」页的手动 IP 连接，或用板子的热点 10.42.0.1。</div>';
      return;
    }

    let html = '';
    if (b.message) {
      html += '<div class="banner" style="margin-top:0"><svg class="ic"><use href="#i-link"/></svg><div>' +
        escapeHtml(b.message) + '</div></div>';
    }
    if (b.error) {
      html += '<div class="banner bad" style="margin-top:8px"><svg class="ic"><use href="#i-alert"/></svg><div>' +
        escapeHtml(b.error) + '</div></div>';
    }

    if (provStep <= 2) {
      html += '<div class="secrow"><h2>机器人</h2><span class="more">' + (b.scanning ? '扫描中…' : 'BLE 广播') + '</span></div>';
      html += '<div class="netlist">';
      if (b.devices && b.devices.length) {
        b.devices.forEach((d, i) => {
          html += '<button class="net' + (b.device && b.device.id === d.id ? ' selected' : '') + '" data-ble="' + i + '">' +
            '<span class="nico"><svg class="ic"><use href="#i-bt"/></svg></span>' +
            '<div class="nmeta"><b data-i18n-skip>' + escapeHtml(d.name || 'Microduck') + '</b>' +
            '<small class="mono">' + escapeHtml(d.ip || '0.0.0.0') + ' · ' + d.rssi + ' dBm</small></div>' +
            (b.device && b.device.id === d.id ? '<span class="ncheck"><svg class="ic"><use href="#i-check"/></svg></span>' : '<span class="nlock"><svg class="ic"><use href="#i-chev"/></svg></span>') +
          '</button>';
        });
      } else {
        html += '<div class="card empty">' + (b.scanning ? '正在扫描…' : '还没有扫到广播') + '</div>';
      }
      html += '</div>';

      // 广播里就带着机器人的 IPv4：蓝牙这条链路在 HarmonyOS 上还没走通时，
      // 用同一个地址走 8443 仍然能把机器人开起来，所以这条路要一直摆在这里。
      if (b.device && b.device.ip && b.device.ip !== '0.0.0.0') {
        html += '<button class="btn ghost" style="margin-top:10px" id="provIpOnly">' +
          '<svg class="ic"><use href="#i-wifi"/></svg>直接用 ' + escapeHtml(b.device.ip) + ' 连接（跳过蓝牙）</button>';
      }

      html += '<div class="field"><div class="flabel"><span>配对 PIN（6 位数字）</span><span>默认 000000</span></div>' +
        '<input id="provPin" type="number" inputmode="numeric" maxlength="6" value="' + (Store.read('pin', '000000')) + '"></div>';
      html += '<button class="btn primary" style="margin-top:10px" id="provAuth"' +
        (ble.connected ? '' : ' disabled') + '>认证并读取网络</button>';
      html += '<div class="wifinote"><svg class="ic"><use href="#i-lock"/></svg><span>' +
        (ble.encrypted
          ? '这条蓝牙链路已加密。认证还要下一步的 PIN。'
          : '<b>这条蓝牙链路没有加密</b>（机器人当前不要求配对），所以 WiFi 密码在蓝牙上是明文' +
            '——只在家里配，别在公共场所用。认证还要下一步的 PIN。') + '</span></div>';
    } else {
      html += '<div class="secrow"><h2>附近的 Wi-Fi</h2><span class="more">' + (b.scanningNet ? '扫描中…' : (b.networks.length + ' 个')) + '</span></div>';
      html += '<div class="netlist">';
      if (b.networks.length) {
        b.networks.forEach((n, i) => {
          const sel = b.selected && b.selected.ssid === n.ssid;
          const ownAp = isOwnAccessPoint(n.ssid);
          html += '<button class="net' + (sel ? ' selected' : '') + '" data-net="' + i + '">' +
            '<span class="nico"><svg class="ic"><use href="#i-wifi"/></svg></span>' +
            '<div class="nmeta"><b data-i18n-skip>' + escapeHtml(n.ssid || '(隐藏网络)') + '</b>' +
            '<small>' + n.signal + '% · ' + escapeHtml(n.security || 'unknown') + (n.saved ? ' · 已保存' : '') +
            (ownAp ? ' · 鸭子自己的热点' : '') + '</small></div>' +
            (sel ? '<span class="ncheck"><svg class="ic"><use href="#i-check"/></svg></span>' : (n.security && n.security !== 'open' ? '<span class="nlock"><svg class="ic"><use href="#i-lock"/></svg></span>' : '')) +
          '</button>';
        });
      } else {
        html += '<div class="card empty">' + (b.scanningNet ? '正在扫描…' : '没有网络：点上面「重新扫描」') + '</div>';
      }
      html += '</div>';
      if (b.selected && b.selected.security !== 'open') {
        html += '<div class="field"><div class="flabel"><span>密码（' + escapeHtml(b.selected.security) + '）</span>' +
          '<span class="flright"><span id="pskLen">0 字符</span>' +
          '<button class="eyebtn" id="pskEye">' + (b.pskVisible ? '隐藏' : '显示') + '</button></span></div>' +
          '<input id="provPsk" type="' + (b.pskVisible ? 'text' : 'password') + '" autocomplete="off" autocapitalize="off" autocorrect="off"></div>';
      }
      html += '<button class="btn primary" style="margin-top:10px" id="provJoin"' + (b.selected ? '' : ' disabled') + '>连接这个网络</button>';
      // 选它可以，但先说清楚会发生什么：鸭子是用 WiFi 去「加入」一个网络，
      // 加入自己开着的那个热点，等于让 AP 让位给 station —— 热点消失，手机这条连接立刻断。
      if (b.selected && isOwnAccessPoint(b.selected.ssid)) {
        html += '<div class="wifinote" style="margin-top:10px"><svg class="ic"><use href="#i-alert"/></svg><span>' +
          '这是<b>鸭子自己开着的热点</b>。让它「加入」自己，热点会被顶掉、手机立刻掉线 —— ' +
          '想关热点请用「设置 → 无 Wi-Fi 直连」。</span></div>';
      }
      // 这里正是需要它的位置：网列表里没有用户想要的那个，或者干脆一个都没有。
      // 只在 BLE 模式下给 —— 局域网模式说明鸭子已经在网上，用不着开热点。
      if (!lan) {
        html += '<button class="btn ghost" style="margin-top:10px" id="provAp">' +
          '没有合适的 Wi-Fi？让鸭子自己开热点</button>';
      }
      html += '<div class="wifinote"><svg class="ic"><use href="#i-' + (lan ? 'alert' : 'clock') + '"/></svg><span>' +
        (lan
          ? '切到别的网络后，这条局域网连接会断开——那是正常的。切完在「发现」页重新找鸭子。'
          : '预计 6–12 秒 · 失败会保留当前网络，不会把机器人踢下线。') + '</span></div>';
    }
    body.innerHTML = html;

    Array.from(body.querySelectorAll('[data-ble]')).forEach((el) => {
      el.onclick = () => {
        const d = b.devices[Number(el.dataset.ble)];
        if (d) runProvisionConnect(d);
      };
    });
    const auth = $('#provAuth');
    if (auth) auth.onclick = () => runProvisionAuth();
    const ipOnly = $('#provIpOnly');
    if (ipOnly) {
      ipOnly.onclick = async () => {
        const host = b.device && b.device.ip;
        if (!host) return;
        stopBleKeepalive();
        await ble.disconnect();
        show('discover');
        connectTo(host, (b.device && b.device.name) || 'Microduck');
      };
    }
    Array.from(body.querySelectorAll('[data-net]')).forEach((el) => {
      el.onclick = () => {
        b.selected = b.networks[Number(el.dataset.net)];
        renderProvision();
      };
    });
    const psk = $('#provPsk');
    if (psk) {
      psk.oninput = () => { const l = $('#pskLen'); if (l) l.textContent = psk.value.length + ' 字符'; };
    }
    // 就地改 type，不重画：重画会把这行已经输进去的密码清掉，而那正是用户想看的时候。
    const eye = $('#pskEye');
    if (eye) {
      eye.onclick = () => {
        const input = $('#provPsk');
        if (!input) return;
        b.pskVisible = input.type === 'password';
        input.type = b.pskVisible ? 'text' : 'password';
        eye.textContent = b.pskVisible ? '隐藏' : '显示';
        input.focus();
      };
    }
    const join = $('#provJoin');
    if (join) join.onclick = () => runProvisionJoin();
    const apBtn = $('#provAp');
    if (apBtn) apBtn.onclick = () => raiseAccessPoint();
  }

  async function runProvisionScan() {
    State.ble.scanning = true;
    State.ble.message = '扫描 BLE（6 秒）…';
    renderProvision();
    try {
      State.ble.devices = duckOnly(await ble.scan(6000));
      State.ble.message = State.ble.devices.length ? '找到 ' + State.ble.devices.length + ' 台' : '没扫到 Microduck 的广播，可重试';
    } catch (e) {
      State.ble.devices = [];
      State.ble.error = '扫描失败：' + errorText(e);
    }
    State.ble.scanning = false;
    renderProvision();
  }

  async function runProvisionConnect(hit) {
    State.ble.device = hit;
    State.ble.error = '';
    State.ble.authed = false;
    State.ble.networks = [];
    State.ble.selected = null;
    State.ble.message = '连接 ' + (hit.name || hit.id) + ' …';
    provStep = 1;
    renderProvision();
    try {
      await ble.connect(hit.id, hit.name);
      State.ble.message = '已连接' + (ble.bonded ? '（系统里已配对）' : '') +
        (ble.encrypted ? '' : ' · 链路未加密') + ' · 下一步认证';
      provStep = 2;
      startBleKeepalive();
    } catch (e) {
      // 不再在这里拼「蓝牙链路还没走通」这类判定 —— 真实原因已经在桥的报错里。
      State.ble.error = errorText(e);
      State.ble.message = '';
      stopBleKeepalive();
      await ble.disconnect();
    }
    renderProvision();
  }

  async function runProvisionAuth() {
    const pin = ($('#provPin') && $('#provPin').value) || '000000';
    Store.write('pin', pin);
    State.ble.message = 'system.authenticate …';
    State.ble.error = '';
    renderProvision();
    const hello = await ble.call('hello', { api_version: API_VERSION }, 8000);
    if (!hello.ok) {
      State.ble.error = 'hello 失败：' + rpcErrorText(hello.error);
      renderProvision();
      return;
    }
    State.ble.hello = hello.result;
    const auth = await ble.call('system.authenticate', { pin: pin }, 10000);
    if (!auth.ok) {
      State.ble.error = '认证失败：' + rpcErrorText(auth.error);
      State.ble.message = '';
      renderProvision();
      return;
    }
    State.ble.authed = true;
    provStep = 3;
    State.ble.message = '已认证 · 读取网络列表';
    renderProvision();
    await runProvisionScanNet();
  }

  /**
   * 用来**标注**鸭子自己开着的那个热点，不用于过滤：列表里照旧全给出来，选哪个由人决定。
   * 名字从三个地方凑 —— BLE 广播名（配网页此刻最可靠的那个）、已连上的 system.info、上次连过的记录。
   */
  function isOwnAccessPoint(ssid) {
    const s = (ssid || '').toLowerCase();
    if (!s) return false;
    const names = [];
    if (State.ble && State.ble.device && State.ble.device.name) names.push(State.ble.device.name);
    if (State.ble && State.ble.hello && State.ble.hello.name) names.push(State.ble.hello.name);
    if (State.info && State.info.name) names.push(State.info.name);
    if (State.robot && State.robot.name) names.push(State.robot.name);
    for (let i = 0; i < names.length; i++) {
      if (s === (String(names[i]) + '-ap').toLowerCase()) return true;
    }
    return /^duck-[0-9a-z]{4}-ap$/.test(s);
  }

  async function runProvisionScanNet() {
    State.ble.scanningNet = true;
    renderProvision();
    const out = await provChannel().call('net.scan', {}, 20000);
    State.ble.scanningNet = false;
    if (out.ok && out.result && Array.isArray(out.result.networks)) {
      State.ble.networks = out.result.networks;
      State.ble.message = State.ble.networks.length + ' 个网络';
      setStep(3);
    } else {
      State.ble.error = 'net.scan 失败：' + rpcErrorText(out.error);
    }
    renderProvision();
  }

  async function runProvisionJoin() {
    const target = State.ble.selected;
    if (!target) return;
    const pskEl = $('#provPsk');
    const params = { ssid: target.ssid };
    if (target.security !== 'open') {
      const psk = pskEl ? pskEl.value : '';
      if (!psk) { toast('先填密码'); return; }
      params.psk = psk;
    }
    setStep(4);
    State.ble.message = 'net.connect ' + target.ssid + ' …';
    State.ble.error = '';
    renderProvision();
    if (State.ble.mode === 'lan') {
      // 局域网这条路只负责**扫描**。`net.connect` / `net.forget` 是「把鸭子搬走」的指令，
      // WebRTC 通道按策略不发它们：实测 `net.forget` 回 `net.forget is not available over
      // WebRTC`（`mediad/src/route.rs`）。所以下发这一步临时建一条 BLE 会话 —— 手机就在旁边。
      State.ble.message = '用蓝牙下发 net.connect …';
      renderProvision();
      const session = await bleForNet();
      if (!session.ok) {
        State.ble.error = '这一步要靠近鸭子、用蓝牙完成（PIN 就是「蓝牙配网」页里填的那个）：' + session.error;
        State.ble.message = '';
        renderProvision();
        return;
      }
    }
    const out = await ble.call('net.connect', params, 30000);
    if (!out.ok) {
      State.ble.message = '';
      State.ble.error = 'net.connect 失败：' + rpcErrorText(out.error);
      renderProvision();
      return;
    }
    const r = out.result || {};
    if (r.outcome === 'failed') {
      State.ble.message = '';
      State.ble.error = '失败：' + (r.reason || 'other') + (r.detail ? ' · ' + r.detail : '');
      renderProvision();
      return;
    }
    State.ble.message = '已连上 ' + (r.ssid || target.ssid) + (r.ip4 ? ' · ' + r.ip4 : ' · 等 DHCP') ;
    renderProvision();
    let ip = r.ip4 || null;
    for (let i = 0; i < 12 && !ip; i++) {
      await new Promise((res) => setTimeout(res, 1000));
      const st = await ble.call('net.status', {}, 8000);
      if (st.ok && st.result && st.result.ip4) ip = st.result.ip4;
    }
    if (ip) {
      State.ble.message = '配网成功 · ' + ip + ' · 可以断开蓝牙去驾驶';
      State.last = { host: ip, name: (State.ble.device && State.ble.device.name) || 'Microduck', seenAt: Date.now() };
      Store.write('last', State.last);
      stopBleKeepalive();
      await ble.disconnect();
      provStep = 4;
      renderProvision();
      infoSheet('配网成功', ip + ' · ' + (r.ssid || target.ssid),
        '<div class="banner" style="margin-top:0"><svg class="ic"><use href="#i-check"/></svg><div>已断开蓝牙。接下来走 8443 连接驾驶。</div></div>',
        [{ label: '连接并驾驶', kind: 'primary', run: () => connectTo(ip, (State.ble.device && State.ble.device.name) || 'Microduck') }]);
    } else {
      State.ble.error = 'net.connect 返回成功但没有拿到 IP，用 net.status 再确认一次';
      renderProvision();
    }
  }

  /** 每次现生成的热点口令：够长、去掉容易看错的字符（0/o、1/l 这些要在系统 WiFi 框里手输）。 */
  function randomPsk() {
    const alphabet = 'abcdefghjkmnpqrstuvwxyz23456789';
    const bytes = new Uint8Array(10);
    crypto.getRandomValues(bytes);
    let out = '';
    for (let i = 0; i < bytes.length; i++) out += alphabet[bytes[i] % alphabet.length];
    return out;
  }

  /**
   * 无 Wi-Fi 直连：让鸭子自己开热点，手机连它，代替开手机热点。
   *
   * 开和关都只走 BLE：`net.*` 里的写操作（connect / forget / mode）只有 btd 会转发，
   * WebRTC 那条通道按设计不发配网指令（`mediad/src/route.rs`）。"手机已经连在 10.42.0.1 上，
   * 用这条连接关掉就行"是错的 —— 实测那条链路上 `net.mode` 回的是 `unknown method`。
   *
   * 口诀每次现生成，不落盘、不印贴纸；服务端也不持久化这个模式，鸭子重启就回去 join。
   */
  async function raiseAccessPoint() {
    if (!ble.connected) {
      toast('先连蓝牙并认证');
      return;
    }
    const psk = randomPsk();
    State.ble.message = 'net.mode ap …';
    State.ble.error = '';
    if (State.view === 'provision') renderProvision();
    const out = await ble.call('net.mode', { mode: 'ap', psk }, 30000);
    if (!out.ok) {
      State.ble.message = '';
      if (State.view === 'provision') renderProvision();
      toast('开热点失败：' + rpcErrorText(out.error));
      return;
    }
    const r = out.result || {};
    const ssid = r.ssid || 'Microduck-AP';
    const ip = r.ip4 || '10.42.0.1';
    infoSheet('鸭子已在开热点', ssid + ' · ' + ip,
      '<div class="aboutrows">' +
        '<div class="arow"><span class="alabel">网络</span><span class="avalue mono">' + escapeHtml(ssid) + '</span></div>' +
        '<div class="arow"><span class="alabel">密码</span><span class="avalue mono">' + escapeHtml(psk) + '</span>' +
        '<button class="copybtn" data-copy="' + escapeHtml(psk) + '">复制</button></div>' +
      '</div>' +
      '<div class="wifinote" style="margin-top:12px"><svg class="ic"><use href="#i-wifi"/></svg><span>' +
      '接下来：① 打开手机「设置 → WLAN」连上面这个网络；② 提示「无法上网」时选<b>保持连接</b>；' +
      '③ 回到 App →「发现」页 → 手动 IP 填 <b>' + ip + '</b>。' +
      '</span></div>' +
      '<div class="wifinote" style="margin-top:8px"><svg class="ic"><use href="#i-alert"/></svg><span>' +
      '移动数据建议关掉：手机只把蜂窝地址报给 WebRTC，视频通道会建不起来。' +
      '</span></div>' +
      '<div class="wifinote" style="margin-top:8px"><svg class="ic"><use href="#i-clock"/></svg><span>' +
      '鸭子重启就会停止开热点，回到它自己的 Wi-Fi —— 不会把自己关在没有网络的地方。' +
      '</span></div>',
      [{ label: '关闭', kind: 'ghost' }]);
    $$('#infoBody .copybtn').forEach((el) => {
      el.onclick = async () => {
        const ok = await copyText(el.getAttribute('data-copy') || '');
        el.textContent = ok ? '已复制' : '复制失败';
        setTimeout(() => { el.textContent = '复制'; }, 1500);
      };
    });
  }

  /**
   * 只为了「改网络」而建的一条 BLE 会话：扫描 → 连接 → hello → 认证。
   *
   * 和配网页走的是同一串调用，区别只是没有界面 —— 设置页那一行不能要求人先走一遍配网页，
   * 因为「关热点」正是从配网页开出来之后才需要的动作。
   */
  async function bleForNet() {
    if (ble.connected && State.ble.authed) return { ok: true };
    if (!ble.available()) return { ok: false, error: '这个包里没有蓝牙桥' };
    try {
      if (!State.ble.devices || !State.ble.devices.length) {
        State.ble.devices = duckOnly(await ble.scan(6000));
      }
      const hits = State.ble.devices || [];
      const own = robotName();
      const hit = hits.find((h) => (h.name || '').indexOf(own) >= 0) || (hits.length === 1 ? hits[0] : null);
      if (!hit) {
        return { ok: false, error: hits.length ? '扫到 ' + hits.length + ' 台，先去「蓝牙配网」里选一台' : '没扫到鸭子的蓝牙广播' };
      }
      await ble.connect(hit.id, hit.name);
      State.ble.device = hit;
      startBleKeepalive();
      const hello = await ble.call('hello', { api_version: API_VERSION }, 8000);
      if (!hello.ok) return { ok: false, error: 'hello 失败：' + rpcErrorText(hello.error) };
      State.ble.hello = hello.result;
      const pin = Store.read('pin', '000000');
      const auth = await ble.call('system.authenticate', { pin: pin }, 10000);
      if (!auth.ok) return { ok: false, error: '认证失败：' + rpcErrorText(auth.error) };
      State.ble.authed = true;
      return { ok: true };
    } catch (e) {
      return { ok: false, error: errorText(e) };
    }
  }

  /** 直连中：在蓝牙上把热点关掉，鸭子回到自己保存的那个 Wi-Fi。 */
  async function lowerAccessPoint() {
    toast('连蓝牙 …');
    const session = await bleForNet();
    if (!session.ok) {
      infoSheet('没能切回去', '蓝牙这一步没走通',
        '<div class="banner bad" style="margin-top:0"><svg class="ic"><use href="#i-alert"/></svg><div>' +
        escapeHtml(session.error) +
        '。热点还在开着，手机这条连接没受影响。靠近鸭子再试，或者到「蓝牙配网」里手动连一次。</div></div>',
        [{ label: '去蓝牙配网', kind: 'primary', run: () => openProvision(null, 'ble') },
         { label: '关闭', kind: 'ghost' }]);
      return;
    }
    const out = await ble.call('net.mode', { mode: 'station' }, 30000);
    if (!out.ok) {
      toast('切回失败：' + rpcErrorText(out.error));
      return;
    }
    infoSheet('已切回', '鸭子不再开热点',
      '<div class="banner" style="margin-top:0"><svg class="ic"><use href="#i-check"/></svg><div>' +
      '它回到自己保存的那个 Wi-Fi 了。这条连接会断，回「发现」页重新找它。</div></div>',
      [{ label: '去发现页', kind: 'primary', run: () => show('discover') }]);
  }

  /** 设置页那一行：直连中用蓝牙关热点，否则把人送到有 BLE 会话的配网页。 */
  function runDirectGateway() {
    if (State.robot && State.robot.host === '10.42.0.1') {
      infoSheet('关掉热点', '鸭子回到它自己保存的那个 Wi-Fi',
        '<div class="banner" style="margin-top:0"><svg class="ic"><use href="#i-bt"/></svg><div>' +
        '这一步要<b>靠近鸭子、用蓝牙</b>发指令 —— 换网络的指令不走这条视频连接。' +
        '热点一关，手机和它的这条连接立刻断，回「发现」页重新找它。</div></div>',
        [{ label: '用蓝牙关掉', kind: 'primary', run: () => { closeSheet('infoSheet'); lowerAccessPoint(); } },
         { label: '取消' }]);
      return;
    }
    toast('开热点要在蓝牙配网页里做（那里才有 BLE 会话）');
    openProvision(null, 'ble');
  }

  /**
   * 语言选择：三档（简体中文 / English / 跟随系统），切换后整页立刻换语言。
   *
   * 不给「重启生效」这种说法：渲染后的文本替换是即时的，而且切回来也要立刻能看懂 ——
   * 选错语言不该变成一件要重开 App 才能改的事。
   */
  function openLangSheet() {
    const cur = I18N.current();
    const pick = (mode, label) => ({
      label: label + (cur === mode ? ' · 当前' : ''),
      kind: cur === mode ? 'primary' : 'ghost',
      run: () => {
        I18N.set(mode);
        renderSettings();
        toast('语言已切换');
      }
    });
    // 选项名一律写它自己的语言：`简体中文` 永远是「简体中文」，不跟着界面语言变，
    // 否则英文界面下三条都成了英文，谁也认不出哪条是自己的语言。
    infoSheet('语言 / Language', '界面文字与提示语', '', [
      pick('zh', '简体中文'),
      pick('en', 'English'),
      pick('auto', '跟随系统'),
      { label: '取消', kind: 'ghost' }
    ]);
  }

  /* ── 事件绑定 ─────────────────────────────────────────── */

  let padMove = null;
  let padTurn = null;

  function bind() {
    $$('.tab').forEach((t) => {
      t.onclick = () => {
        const view = t.dataset.tab;
        if (view === 'drive' && State.conn !== 'connected') {
          toast(State.last ? '先连接机器人' : '还没有机器人的地址');
          return;
        }
        show(view);
        if (view === 'skills' && !State.skills) loadSkills();
      };
    });

    $('#btnRescan').onclick = () => scanNear(false);
    $('#btnManual').onclick = () => {
      const v = ($('#manualIp').value || '').trim().replace(/^https?:\/\//, '').replace(/\/.*$/, '');
      if (!v) { toast('填一个 IP'); return; }
      connectTo(v, 'Microduck');
    };

    $('#driveBack').onclick = () => { stopNow('退出驾驶'); show('discover'); };
    $('#btnStop').onclick = () => stopNow('按了 STOP');
    // 手柄的 Start 键有两半：站立（robot.init）与驱动（robot.enable，开关切换）。
    // 少了后一半，机器人会站着但一步不走，而且 robot.move 照样回 accepted —— 所以主按钮按
    // 当前状态分派：未站稳 → 确认后 robot.init；已站立未使能 ↔ 驱动中 → robot.enable 切换。
    $('#btnStart').onclick = () => {
      const state = driveState();
      if (state === 'unhomed') askStandUp();
      else if (state === 'idle' || state === 'driving') toggleEnable();
    };
    $('#btnRelax').onclick = () => {
      infoSheet('放松关节 · robot.relax', '切断舵机力矩',
        '<div class="banner bad" style="margin-top:0"><svg class="ic"><use href="#i-alert"/></svg><div>' +
        '<b>机器人会立刻软倒。</b>要么有人在扶，要么它已经躺在地上。之后要先「站立」才能再驾驶。</div></div>',
        [{ label: '确认放松', kind: 'primary', run: () => relaxNow() }, { label: '取消' }]);
    };
    $('#btnSkills').onclick = () => toggleSkillPalette();
    $('#skRefresh').onclick = () => { loadSkills(); toast('已刷新技能'); };
    $('#btnHealthRefresh').onclick = () => { pollOnce(); toast('已刷新'); };
    $('#btnSkillsRefresh').onclick = () => loadSkills();

    $$('#catRow .cat').forEach((c) => {
      c.onclick = () => {
        skillFilter = c.dataset.cat;
        $$('#catRow .cat').forEach((x) => x.classList.toggle('on', x === c));
        renderSkills();
      };
    });

    $('#rowWifi').onclick = () => openProvision(null, 'lan');
    $('#rowDirect').onclick = () => runDirectGateway();
    $('#rowBt').onclick = () => openProvision(null, 'ble');
    $('#rowLang').onclick = () => openLangSheet();
    $('#rowSingle').onclick = () => {
      State.settings.single = !State.settings.single;
      Store.write('settings', State.settings);
      applyDriveLayout();
      renderSettings();
    };
    $('#rowStats').onclick = () => {
      State.settings.stats = !State.settings.stats;
      Store.write('settings', State.settings);
      $('#vbadge').style.display = State.settings.stats ? 'flex' : 'none';
      renderSettings();
    };
    $('#rowLogs').onclick = async () => {
      if (!link || State.conn !== 'connected') { toast('未连接'); return; }
      const out = await link.call('system.logs', { lines: 40 }, 12000);
      const text = out.ok
        ? (Array.isArray(out.result) ? out.result.join('\n') : JSON.stringify(out.result, null, 2))
        : rpcErrorText(out.error);
      infoSheet('系统日志', 'system.logs · 最近 40 行',
        '<pre class="mono" style="max-height:46vh;overflow:auto;font-size:9.5px;line-height:1.6;margin:0;white-space:pre-wrap;color:#B9C4CF">' +
        escapeHtml(text) + '</pre>', [{ label: '关闭', kind: 'ghost' }]);
    };
    $('#rowReboot').onclick = () => {
      infoSheet('重启机器人', 'system.reboot · 约 20 秒',
        '<div class="banner" style="margin-top:0"><svg class="ic"><use href="#i-alert"/></svg><div>重启会让舵机断电，机器人会软倒。</div></div>',
        [{ label: '确认重启', kind: 'primary', run: async () => {
          const out = await link.call('system.reboot', {}, 8000);
          toast(out.ok ? '已下发重启' : '失败：' + rpcErrorText(out.error));
        } }, { label: '取消' }]);
    };
    $('#rowUpdate').onclick = () => {
      toast('固件更新只走蓝牙，需要先连上蓝牙');
      openProvision(null);
    };
    $('#rowDiag').onclick = () => {
      const empty = !State.trail.length;
      const trail = empty ? '' : State.trail.join('\n');
      infoSheet('连接诊断', (State.robot ? State.robot.host : '—') + ' · 8443',
        empty
          ? '<div class="banner" style="margin-top:0"><svg class="ic"><use href="#i-link"/></svg><div>' +
            '还没有记录：连一次机器人，这里会按顺序列出四步链路里的每一步。</div></div>'
          : '<pre class="mono" style="max-height:46vh;overflow:auto;font-size:9.5px;line-height:1.6;margin:0;white-space:pre-wrap;color:#B9C4CF">' +
            escapeHtml(trail) + '</pre>', [{ label: '关闭', kind: 'ghost' }]);
    };
    $('#rowAbout').onclick = () => {
      infoSheet('关于 Microduck', 'App ' + appVersionText(),
        '<div class="banner" style="margin-top:0"><svg class="ic"><use href="#i-shield"/></svg><div>' +
        '鸿蒙端由 ArkWeb 承载，视频与控制走 WebRTC 8443，配网走 BLE。' +
        (State.hello ? '<br>机器人：' + escapeHtml(State.hello.daemon_version || '?') + ' · API ' + State.hello.api_version : '') +
        '</div></div>' +
        '<div class="secrow" style="margin-top:14px"><h2>开发者信息</h2></div>' + authorRows(),
        [{ label: '关闭', kind: 'ghost' }]);
      $$('#infoBody .copybtn').forEach((el) => {
        el.onclick = async () => {
          const ok = await copyText(el.getAttribute('data-copy') || '');
          el.textContent = ok ? '已复制' : '复制失败';
          setTimeout(() => { el.textContent = '复制'; }, 1500);
        };
      });
    };

    $('#provBack').onclick = async () => {
      stopBleKeepalive();
      await ble.disconnect();
      show(State.ble.from === 'settings' ? 'settings' : 'discover');
    };
    $('#failClose').onclick = () => closeSheet('failSheet');
    $('#failRetry').onclick = () => {
      closeSheet('failSheet');
      if (State.robot) connectTo(State.robot.host, State.robot.name);
    };
    $('#failPick').onclick = () => { closeSheet('failSheet'); show('discover'); };
    $('#failSnap').onclick = () => {
      closeSheet('failSheet');
      if (!State.robot) return;
      State.conn = 'degraded';
      if (!snapshot) snapshot = new Snapshot(State.robot.host, $('#snap'));
      snapshot.start();
      $('#testPat').classList.remove('on');
      $('#cam').style.opacity = '0';
      toast('快照模式：只看得见，摇杆禁用');
      show('drive');
      showDriveBanner('snapshot 1 fps', '控制需要 8443 · 摇杆已禁用');
      applyDriveLayout();
    };

    $$('[data-close]').forEach((el) => { el.onclick = () => closeSheet(el.dataset.close); });

    window.addEventListener('resize', () => {
      if (padMove) padMove.measure();
      if (padTurn) padTurn.measure();
    });
  }

  function applyDriveLayout() {
    const single = !!State.settings.single;
    const turnWrap = $('#padTurn').parentElement;
    turnWrap.style.display = single ? 'none' : 'flex';
    $('#vbadge').style.display = State.settings.stats ? 'flex' : 'none';
    const state = driveState();
    // 只有「站稳 + 策略在驱动」才放开摇杆：其余情况推了也不会动，锁住并说清原因。
    // 技能执行期间也锁住 —— 见 driveBlocked 的同一条理由。
    const blocked = State.conn !== 'connected' || state !== 'driving' || !!State.skillRun;
    $('#padMove').classList.toggle('disabled', blocked);
    $('#padTurn').classList.toggle('disabled', blocked);
    renderDriveActions();
    if (State.conn !== 'connected') {
      if (State.conn === 'degraded') showDriveBanner('snapshot 1 fps', '控制需要 8443 · 摇杆已禁用');
      return;
    }
    if (state === 'unhomed') {
      // ui-spec §3.1 的原文：不翻译，直接说清会怎么被拒
      showDriveBanner('还没站稳', '还没站稳：robot.move 会被拒绝（not home yet）· 先按「站立」');
    } else if (state === 'homing') {
      showDriveBanner('正在站立回位', 'robot.init 已下发：约 2 秒回到站立姿态，站稳后才能按「驱动」');
    } else if (state === 'idle') {
      // robot.move 回 accepted 却不产生运动 —— 必须说出来，否则就是「点了没反应」
      showDriveBanner('已站稳，但策略没在驱动',
        '机器人站稳了，但策略未启动：robot.move 会被接受却不会动 · 按「驱动」');
    } else if (state === 'unknown') {
      showDriveBanner('驾驶状态未知', '还没读到 robot.policies · 先看「连接诊断」里的原始回复');
    } else if (!State.lastError) {
      hideDriveBanner();
    }
    updateSkillFoot();
  }

  /* ── 启动 ─────────────────────────────────────────────── */

  async function boot() {
    if (hasNative()) {
      try { State.appInfo = await nativeCall('appInfo'); } catch (e) { /* 拿不到就显示 — */ }
      nativeCall('setKeepScreenOn', true).catch(() => {});
    } else {
      State.appInfo = { version: 'web', code: 0 };
    }
    padMove = new Pad($('#padMove'), $('#knobMove'), () => { computeTwist(); });
    padTurn = new Pad($('#padTurn'), $('#knobTurn'), () => { computeTwist(); });
    bind();
    applyDriveLayout();
    $('#manualIp').value = State.last ? State.last.host : '';
    renderDiscover();
    renderHealth();
    renderSkills();
    renderSettings();
    show('discover');
    // 界面语言要在第一屏渲染之后再套一遍：静态标记和刚画出来的列表都在这次遍历里过一遍。
    I18N.init();
    const deepView = () => {
      const deep = (location.hash || '').replace('#', '');
      if (deep === 'health' || deep === 'skills' || deep === 'settings' || deep === 'drive' || deep === 'discover') {
        show(deep);
        if (deep === 'skills') loadSkills();
      }
    };
    deepView();
    window.addEventListener('hashchange', deepView);
    scanNear(true);
  }

  boot();

  // 真机自测/现场排查用的入口：DevTools 里可以直接看状态、重放一条 RPC。
  // 只读，不提供任何发命令的捷径，避免把「调试口」变成「遥控后门」。
  window.DuckDiag = {
    state: () => State,
    raw: (method) => (link ? link.call(method, {}, 8000) : Promise.resolve({ ok: false, error: '未连接' })),
    trail: () => State.trail.join('\n'),
    bleState: () => ble.state(),
    bleScan: (ms) => ble.scan(ms === undefined ? 6000 : ms),
    bleProbe: (id) => ble.probe(id),
    // 供自测：不动机器人就能把「未站稳 / 未驱动」这两种界面状态重画一次
    layout: () => applyDriveLayout(),
    // 只算不发：验证摇杆方向的符号，不产生任何报文。
    twist: (mx, my, turnX) => twistOf(mx || 0, my || 0, turnX || 0),
    // 自测：用假技能表渲染浮层（验证布局与图标，不需要机器人真的有技能）。
    palette: (names) => {
      State.__palStub = true;
      State.skills = { skills: (names || ['ground_pick', 'sit_toggle', 'kick_left', 'kick_right', 'roulade', 'wag']).map((n, i) => ({ name: n, duration: 1.5 + i })) };
      State.skillsError = null;
      if (!State.skillPal) toggleSkillPalette(); else renderSkillPalette();
      return skillRows().length;
    },
    paletteClose: () => { State.__palStub = false; closeSkillPalette(); return State.skillPal; },
    // 自测执行态：只画「正在执行」，**不**发 robot.do —— 用来验证进度条与摇杆锁定。
    runUi: (name, seconds) => { startSkillRun(name || 'roulade', seconds === undefined ? 3 : seconds); return State.skillRun && State.skillRun.ms; },
    // 现场排查时重放一条 RPC（带参数）。和 App 走的是同一个 link.call，没有额外权限。
    rawCall: (method, params) => (link ? link.call(method, params || {}, 8000)
      : Promise.resolve({ ok: false, error: '未连接' })),
    // 自测用：按当前 linkSteps 走一遍失败弹层的渲染，验证「已通过的步骤不被划掉」
    failOnce: (reason) => onLinkFailed(State.robot ? State.robot.host : '—', new Error(reason || '模拟失败')),
  };
})();
