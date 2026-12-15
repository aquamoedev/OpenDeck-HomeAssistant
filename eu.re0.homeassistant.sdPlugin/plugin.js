'use strict';
function available(state) {
  return !!state?.state && !['unknown','unavailable'].includes(state.state);
}
function level(state) {
  if (state.entity_id.startsWith('light.')) {
    if (state.state === 'off') return 0;
    const n = state.attributes?.brightness;
    return Number.isFinite(n) ? Math.round(n * 100 / 255) : null;
  }
  const n = state.attributes?.volume_level;
  return Number.isFinite(n) ? Math.round(n * 100) : null;
}
function display(slot, state) {
  const {kind, momentary, step} = slot.spec;
  const off = !available(state);
  const active = kind === 'play' ? ['playing','buffering'].includes(state?.state)
    : kind === 'volume' ? state?.attributes?.is_volume_muted === true : state?.state === 'on';
  const index = off ? (momentary ? 1 : 2) : Number(!momentary && active);
  if (!step) return {index};
  const light = kind === 'brightness';
  const icon = off ? 'offline' : light ? (active ? 'brightness' : 'light-off') : (active ? 'mute' : 'volume');
  const n = off ? null : level(state);
  const value = off ? 'OFFLINE' : !light && active ? 'MUTE' : light && !active ? 'OFF' : n === null ? '—' : `${n}%`;
  const title = String(state?.attributes?.friendly_name || slot.id.split('.')[1] || (light ? '亮度' : '音量'));
  return {index, feedback:{icon:`icons/${icon}.png`, title:Array.from(title).slice(0,14).join(''), value}};
}

window.connectOpenActionSocket = window.connectElgatoStreamDeckSocket = (port, uuid, registerEvent, info) => {
  const host = new WebSocket(`ws://127.0.0.1:${port}`);
  const slots = new Map(), inspectors = new Map(), queues = new Map();
  const send = frame => { if (host.readyState === 1) host.send(JSON.stringify(frame)); };
  const ha = new HomeAssistant(changed);

  function draw(slot) {
    const {index, feedback} = display(slot, ha.ready ? ha.states.get(slot.id) : null);
    const context = slot.context;
    if (slot.index !== index) {
      send({event:'setState', context, payload:{state:index}});
      slot.index = index;
    }
    if (feedback && slot.feedback !== JSON.stringify(feedback)) {
      send({event:'setFeedback', context, payload:feedback});
      slot.feedback = JSON.stringify(feedback);
    }
  }

  function inspect(context) {
    const pi = inspectors.get(context);
    if (!pi) return;
    const {action, requestId} = pi;
    const {domain} = actions.get(action);
    const entities = [];
    if (ha.ready) for (const [id, state] of ha.states) {
      if (validEntity(id, domain)) entities.push([id, state.attributes?.friendly_name || id]);
    }
    const state = ha.states.get(slots.get(context)?.id);
    const payload = {requestId, address:ha.address, configured:!!ha.token, ready:ha.ready, status:ha.status,
      entities, state:state?.state, level:state ? level(state) : null, muted:state?.attributes?.is_volume_muted};
    const signature = JSON.stringify(payload);
    if (pi.last === signature) return;
    pi.last = signature;
    send({event:'sendToPropertyInspector', context, action, payload});
  }

  function changed(id) {
    if (!ha.ready) {
      for (const queue of queues.values()) clearTimeout(queue.timer);
      queues.clear();
    }
    const queue = queues.get(id);
    const current = ha.states.get(id);
    if (queue) {
      if (!available(current) || level(current) === queue.target) queue.target = undefined;
      if (!available(current) || current.attributes?.is_volume_muted === queue.mute) queue.mute = undefined;
    }
    for (const slot of slots.values()) if (!id || id === slot.id) draw(slot);
    for (const [context, pi] of inspectors) {
      if (!id || validEntity(id, actions.get(pi.action).domain)) inspect(context);
    }
  }

  function fail(slot, message) {
    if (slots.get(slot.context) !== slot) return;
    send({event:'showAlert', context:slot.context});
    console.warn('[Home Assistant]', slot.spec.kind, message);
    const pi = inspectors.get(slot.context);
    if (pi) send({event:'sendToPropertyInspector', action:pi.action, context:slot.context,
      payload:{requestId:pi.requestId, error:message}});
  }

  // Serialize writes per entity. Temporary targets only drive subsequent turns, never the display.
  async function execute(queue, {slot, ticks}) {
    const {id, spec} = slot;
    const state = ha.states.get(id);
    if (!ha.ready || !available(state)) throw Error('实体不可用');
    const light = spec.domain === 'light';
    const fields = {};
    let service = spec.service;
    if (ticks) {
      const modes = state.attributes?.supported_color_modes;
      if (light && Array.isArray(modes) && modes.length === 1 && modes[0] === 'onoff') throw Error('灯具仅支持开关');
      const start = Date.now() < queue.levelUntil && queue.target != null ? queue.target : level(state);
      if (start == null) throw Error(light ? '灯具未报告亮度' : '播放器未报告音量');
      const target = Math.max(0, Math.min(100, start + ticks * slot.step));
      if (target === start) return;
      queue.target = target;
      queue.levelUntil = Date.now() + 1800;
      if (light) {
        service = target ? 'turn_on' : 'turn_off';
        if (target) fields.brightness_pct = target;
      } else {
        service = 'volume_set';
        fields.volume_level = target / 100;
      }
    } else if (spec.kind === 'volume') {
      const muted = Date.now() < queue.muteUntil && queue.mute != null ? queue.mute : state.attributes?.is_volume_muted;
      if (typeof muted !== 'boolean') throw Error('播放器未报告静音状态');
      fields.is_volume_muted = queue.mute = !muted;
      queue.muteUntil = Date.now() + 1800;
    } else if (light) queue.target = undefined;
    await ha.call(spec.domain, service, id, fields);
  }

  async function drain(id, queue) {
    if (queue.busy || queues.get(id) !== queue) return;
    queue.busy = true;
    while (queue.jobs.length && queues.get(id) === queue) {
      const job = queue.jobs[0];
      const delay = job.due - Date.now();
      if (delay > 0) {
        clearTimeout(queue.timer);
        queue.timer = setTimeout(() => drain(id, queue), delay);
        break;
      }
      queue.jobs.shift();
      if (slots.get(job.slot.context) !== job.slot) continue;
      try { await execute(queue, job); }
      catch (error) {
        if (queues.get(id) !== queue) return;
        queue.target = queue.mute = undefined;
        fail(job.slot, error.message);
      }
    }
    queue.busy = false;
    if (queues.get(id) === queue && !queue.jobs.length) {
      clearTimeout(queue.timer);
      queue.timer = setTimeout(() => queues.delete(id), 2000);
    }
  }

  function enqueue(slot, ticks = 0) {
    const id = slot.id;
    if (!ha.ready || !available(ha.states.get(id))) return fail(slot, '请检查连接和实体绑定');
    let queue = queues.get(id);
    if (!queue) queues.set(id, queue = {jobs:[]});
    clearTimeout(queue.timer);
    const last = queue.jobs[queue.jobs.length - 1];
    const now = Date.now();
    if (ticks && last?.slot === slot && last.due > now && Math.sign(ticks) === Math.sign(last.ticks)) {
      last.ticks += ticks;
    } else {
      if (last) last.due = 0;
      queue.jobs.push({slot, ticks, due:ticks ? now + 65 : 0});
    }
    drain(id, queue);
  }

  host.onopen = () => {
    send({event:registerEvent, uuid});
    send({event:'getGlobalSettings', context:uuid});
  };
  host.onclose = () => {
    slots.clear(); inspectors.clear(); ha.stop('宿主已关闭');
  };
  host.onmessage = ({data}) => {
    let msg;
    try { msg = JSON.parse(data); } catch { return; }
    if (!msg) return;
    const {event, action, context, payload} = msg;
    if (event === 'didReceiveGlobalSettings') return ha.configure(payload?.settings || {});
    const spec = actions.get(action);
    if (!spec || !context) return;
    const slot = slots.get(context);
    if (event === 'sendToPlugin' && payload?.type === 'inspect') {
      inspectors.set(context, {action, requestId:payload.requestId});
      if (payload.reconnect) ha.connect();
      return inspect(context);
    }
    if (event === 'propertyInspectorDidAppear') {
      return send({event:'sendToPropertyInspector', context, action, payload:{type:'resume'}});
    }
    if (event === 'propertyInspectorDidDisappear') return inspectors.delete(context);
    if (event === 'willDisappear') {
      if (slot?.spec === spec) slots.delete(context);
      inspectors.delete(context);
      return;
    }
    if (event === 'willAppear' || (event === 'didReceiveSettings' && slot?.spec === spec)) {
      const settings = payload?.settings || {};
      const id = validEntity(settings.entity, spec.domain) ? settings.entity : '';
      const next = {context, spec, id, step:stepSize(settings.step, spec), held:false};
      slots.set(context, next);
      draw(next);
      inspect(context);
      return;
    }
    if (slot?.spec !== spec) return;
    const dial = !!spec.step;
    if (event === (dial ? 'dialUp' : 'keyUp')) slot.held = false;
    if (event === (dial ? 'dialDown' : 'keyDown') && !slot.held) {
      slot.held = true;
      enqueue(slot);
    }
    if (dial && event === 'dialRotate' && Number.isSafeInteger(payload?.ticks) && payload.ticks) enqueue(slot, payload.ticks);
  };
};
