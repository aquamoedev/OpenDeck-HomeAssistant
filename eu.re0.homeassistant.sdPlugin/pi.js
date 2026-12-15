'use strict';
window.connectOpenActionSocket = window.connectElgatoStreamDeckSocket = (port, uuid, event, info, raw) => {
  const $ = id => document.getElementById(id);
  const initial = typeof raw === 'string' && raw ? JSON.parse(raw) : raw;
  const context = initial?.context || uuid;
  let action = initial?.action, spec, settings, requestId = 0, entities = [], last = {}, first = true;
  const ws = new WebSocket(`ws://127.0.0.1:${port}`);
  const send = frame => { if (ws.readyState === 1) ws.send(JSON.stringify(frame)); };
  function inspect(reconnect = false) {
    send({event:'sendToPlugin', action, context, payload:{type:'inspect', requestId:++requestId, reconnect}});
  }
  function list() {
    const query = $('search').value.toLowerCase().trim();
    const select = $('list');
    select.replaceChildren(new Option('请选择实体', ''));
    for (const [id, name] of entities) {
      if (query && !`${id} ${name}`.toLowerCase().includes(query)) continue;
      select.add(new Option(name === id ? id : `${name} · ${id}`, id, false, id === settings.entity));
    }
    if (select.options.length === 1) select.options[0].text = last.ready ? '没有匹配的实体' : '等待连接，也可手动绑定';
  }
  function fill(msg) {
    action = msg.action || action;
    spec = actions.get(action);
    if (!spec) return;
    settings = {...msg.payload?.settings};
    $('binding').disabled = false;
    $('domain').textContent = `选择实体 · ${spec.domain}`;
    $('entity').placeholder = `${spec.domain}.living_room`;
    $('entity').value = settings.entity || '';
    $('dial').hidden = !spec.step;
    if (spec.step) {
      $('step').value = stepSize(settings.step, spec);
      $('push').textContent = `按下旋钮可${spec.push}`;
    }
    list();
    inspect();
  }
  function save(changes) {
    settings = {...settings, ...changes};
    $('error').textContent = '';
    send({event:'setSettings', context, payload:settings});
    inspect();
  }
  function bind(id) {
    if (id && !validEntity(id, spec.domain)) {
      $('error').textContent = `请输入完整的 ${spec.domain} 实体 ID`;
      return;
    }
    $('entity').value = id;
    $('search').value = '';
    save({entity:id});
    list();
  }
  $('list').onchange = e => bind(e.target.value);
  $('bind').onclick = () => bind($('entity').value.trim());
  $('entity').onkeydown = e => { if (e.key === 'Enter') $('bind').click(); };
  $('step').onchange = () => {
    if ($('step').reportValidity()) save({step:$('step').valueAsNumber});
  };
  $('search').oninput = list;
  $('refresh').onclick = () => inspect();
  $('retry').onclick = () => inspect(true);
  $('server').onsubmit = e => {
    e.preventDefault();
    const address = $('address').value.trim();
    const token = $('token').value.trim();
    try { endpoint(address); } catch { $('error').textContent = '请填写完整的 HTTP 或 HTTPS 服务器地址'; return; }
    if (!token && last.configured && address === last.address) return inspect(true);
    if (!token) { $('error').textContent = '首次连接或更换地址时请填写令牌'; return; }
    $('token').value = '';
    $('error').textContent = '';
    $('status').textContent = '正在保存…';
    send({event:'setGlobalSettings', context, payload:{address, token}});
  };
  ws.onopen = () => {
    send({event, uuid});
    $('save').disabled = false;
    if (initial?.action && initial?.payload?.settings) fill(initial);
    else send({event:'getSettings', context});
  };
  ws.onmessage = ({data}) => {
    let msg;
    try { msg = JSON.parse(data); } catch { return; }
    if (msg?.context !== context) return;
    if (msg.event === 'didReceiveSettings') return fill(msg);
    if (msg.event !== 'sendToPropertyInspector' || msg.action !== action) return;
    const p = msg.payload;
    if (p?.type === 'resume') return inspect();
    if (p?.requestId !== requestId) return;
    if (p.error) { $('error').textContent = p.error; return; }
    if (!$('address').value || $('address').value === last.address) $('address').value = p.address;
    $('token').placeholder = p.configured ? '已保存 · 输入新令牌可替换' : '从个人资料 → 安全中创建';
    $('status').textContent = p.status;
    $('status').className = p.ready ? 'ok' : '';
    if (p.ready && (first || !last.ready)) $('connection').open = false;
    if (!p.ready && !p.status.includes('连接中…')) $('connection').open = true;
    first = false;
    last = p;
    entities = p.entities.sort((a,b) => a[1].localeCompare(b[1], 'zh-CN'));
    list();
    const labels = {on:'已开启', off:'已关闭', playing:'播放中', paused:'已暂停', idle:'空闲', unavailable:'不可用', unknown:'未知'};
    const state = labels[p.state] || p.state || '未找到实体';
    const levelText = spec.step && p.level != null ? ` · ${p.level}%` : '';
    $('state').textContent = !settings.entity ? '尚未绑定' : !p.ready ? '等待同步' : state + levelText + (p.muted ? ' · 静音' : '');
  };
  ws.onclose = () => {
    $('binding').disabled = $('save').disabled = $('retry').disabled = true;
    $('status').textContent = '与 OpenDeck 断开连接';
    $('status').className = '';
  };
};
