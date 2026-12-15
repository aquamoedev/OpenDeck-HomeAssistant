'use strict';
// One authenticated connection for the entire plugin. Every callback is scoped to its socket.
class HomeAssistant {
  states = new Map();
  pending = new Map();
  status = '等待配置';
  ready = false;
  address = '';
  token = '';
  retry = 1000;
  sequence = 0;

  constructor(update) { this.update = update; }

  configure({address, token} = {}) {
    this.address = typeof address === 'string' ? address.trim() : '';
    this.token = typeof token === 'string' ? token.trim() : '';
    this.retry = 1000;
    this.connect();
  }

  stop(status, reconnect = false) {
    clearTimeout(this.timer);
    clearInterval(this.heartbeat);
    const old = this.socket;
    this.socket = null;
    old?.close();
    for (const job of this.pending.values()) {
      clearTimeout(job.timer);
      job.reject(Error('连接已断开'));
    }
    this.pending.clear();
    this.states.clear();
    this.ready = false;
    this.status = status;
    this.update();
    if (reconnect) {
      this.timer = setTimeout(() => this.connect(), this.retry);
      this.retry = Math.min(this.retry * 2, 30000);
    }
  }

  connect() {
    if (!this.address || !this.token) return this.stop('请填写连接信息');
    this.stop('连接中…');
    let socket;
    try { socket = new WebSocket(endpoint(this.address)); }
    catch { return this.stop('请检查服务器地址'); }
    this.socket = socket;
    this.sequence = 0;
    const lost = () => {
      if (socket === this.socket) this.stop('连接中断，自动重试中', true);
    };
    socket.onclose = lost;
    socket.onerror = lost;
    this.timer = setTimeout(lost, 12000);
    let phase = 'start';
    socket.onmessage = ({data}) => {
      if (socket !== this.socket) return;
      let msg;
      try { msg = JSON.parse(data); } catch { return; }
      if (msg?.type === 'auth_required' && phase === 'start') {
        phase = 'auth';
        socket.send(JSON.stringify({type:'auth', access_token:this.token}));
      } else if (msg?.type === 'auth_invalid') {
        this.stop('认证失败，请更换令牌');
      } else if (msg?.type === 'auth_ok' && phase === 'auth') {
        phase = 'sync';
        clearTimeout(this.timer);
        this.sync(socket, lost).catch(() => {
          if (socket === this.socket) this.stop('状态同步失败，自动重试中', true);
        });
      } else if (msg?.type === 'event' && msg.id === this.subscription && msg.event?.event_type === 'state_changed') {
        const {entity_id:id, new_state:state} = msg.event.data || {};
        if (!this.supported(id) || (state && state.entity_id !== id)) return;
        if (state === null) this.states.delete(id);
        else if (state) this.states.set(id, state);
        if (!this.ready) this.changed.add(id);
        else this.update(id);
      } else if (msg?.type === 'result' || msg?.type === 'pong') {
        const job = this.pending.get(msg.id);
        if (!job) return;
        clearTimeout(job.timer);
        this.pending.delete(msg.id);
        if (msg.success || msg.type === 'pong') job.resolve(msg.result);
        else job.reject(Error('调用失败，请检查实体功能和权限'));
      }
    };
  }

  supported(id) { return /^(light|switch|media_player)\.[a-z0-9_]+$/.test(id); }

  async sync(socket, lost) {
    // Subscribe before the snapshot. Do not lose changes or deletions during the initial read.
    this.changed = new Set();
    this.subscription = this.sequence + 1;
    await this.request({type:'subscribe_events', event_type:'state_changed'});
    if (socket !== this.socket) return;
    const states = await this.request({type:'get_states'});
    if (socket !== this.socket) return;
    for (const state of states) {
      if (this.supported(state?.entity_id) && !this.changed.has(state.entity_id)) this.states.set(state.entity_id, state);
    }
    this.changed.clear();
    this.retry = 1000;
    this.ready = true;
    this.status = '已连接';
    this.heartbeat = setInterval(() => this.request({type:'ping'}).catch(lost), 25000);
    this.update();
  }

  request(body) {
    return new Promise((resolve, reject) => {
      if (this.socket?.readyState !== 1) return reject(Error('未连接'));
      const id = ++this.sequence;
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(Error('请求超时'));
      }, 10000);
      this.pending.set(id, {resolve, reject, timer});
      try { this.socket.send(JSON.stringify({id, ...body})); }
      catch {
        clearTimeout(timer);
        this.pending.delete(id);
        reject(Error('发送失败'));
      }
    });
  }

  call(domain, service, id, fields) {
    return this.request({type:'call_service', domain, service, target:{entity_id:id}, service_data:fields});
  }
}
