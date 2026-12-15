import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
const read = file => readFileSync(new URL('../eu.re0.homeassistant.sdPlugin/' + file, import.meta.url), 'utf8');
const manifest = JSON.parse(read('manifest.json'));
const actions = Object.fromEntries(manifest.Actions.map(a => [a.UUID.split('.').at(-1),a.UUID]));
assert.equal(Object.keys(actions).length, 7);
const sockets = [], timers = new Map(), logs = [];
let time = 0, seq = 0;
function later(fn, ms, repeat=false) {
  timers.set(++seq, {fn, at:time+ms, repeat, ms});
  return seq;
}
async function advance(ms=0) {
  const end = time + ms;
  for (;;) {
    await new Promise(resolve => setImmediate(resolve));
    const [item] = [...timers.entries()].sort((a,b) => a[1].at-b[1].at);
    if (!item || item[1].at > end) break;
    const [id,t] = item;
    time = t.at;
    if (t.repeat) t.at += t.ms; else timers.delete(id);
    t.fn();
  }
  time = end;
}
class Socket {
  sent = []; readyState = 1;
  constructor(url) { this.url=url; sockets.push(this); }
  send(data) { assert.equal(this.readyState,1); this.sent.push(JSON.parse(data)); }
  receive(msg) { this.onmessage({data:JSON.stringify(msg)}); }
  close() { this.readyState=3; this.onclose?.(); }
  result(message=this.sent.at(-1), result=null, success=true) { this.receive({type:'result',id:message.id,success,result}); }
}
const window = {};
const sandbox = vm.createContext({window, WebSocket:Socket, URL, console:{warn:(...args)=>logs.push(args)},
  Date:{now:()=>time}, setTimeout:later, setInterval:(fn,ms)=>later(fn,ms,true),
  clearTimeout:id=>timers.delete(id), clearInterval:id=>timers.delete(id)});
for (const file of ['common.js','ha.js','plugin.js']) vm.runInContext(read(file),sandbox,{filename:file});
window.connectOpenActionSocket(57116,'test.sdPlugin','registerPlugin','{}');
const host=sockets[0]; host.onopen();
assert.deepEqual(host.sent,[{event:'registerPlugin',uuid:'test.sdPlugin'},{event:'getGlobalSettings',context:'test.sdPlugin'}]);
host.onmessage({data:'bad json'}); host.receive(null);
const lamp='light.study', other='light.dining', sw='switch.desk', player='media_player.tv';
const bindings = {light:lamp,other, switch:sw, play:player, previous:player, next:player, brightness:lamp, volume:player};
function emit(key,event,payload={}) {
  host.receive({event, context:key, action:actions[key==='other'?'light':key],payload});
}
function press(key) {
  const prefix=['brightness','volume'].includes(key)?'dial':'key';
  emit(key,prefix+'Down'); emit(key,prefix+'Down'); emit(key,prefix+'Up');
}
function rotate(key,ticks){emit(key,'dialRotate',{ticks});}
const last=(context,event='setState')=>host.sent.findLast(m=>m.context===context && m.event===event)?.payload;
for (const [key,entity] of Object.entries(bindings)) emit(key,'willAppear',{settings:{entity}});
function configure(){host.receive({event:'didReceiveGlobalSettings',payload:{settings:{address:'https://demo.invalid/ha/',token:'test-only'}}});}
configure();
let ha = sockets.at(-1);
function state(entity_id, state, attributes={}) {return {entity_id,state,attributes};}
const snapshot=[state(lamp,'off'),state(other,'off'),state(sw,'on'),state(player,'paused',{volume_level:0.98,is_volume_muted:false})];
function update(id,value){ha.receive({type:'event',id:1,event:{event_type:'state_changed',data:{entity_id:id,new_state:value}}});}
async function sync() {
  assert.equal(ha.url,'wss://demo.invalid/ha/api/websocket');
  ha.receive({type:'auth_required'});
  assert.deepEqual(ha.sent[0],{type:'auth',access_token:'test-only'});
  ha.receive({type:'auth_ok'});
  assert.deepEqual(ha.sent[1],{id:1,type:'subscribe_events',event_type:'state_changed'});
  ha.result(); await advance();
  assert.equal(ha.sent[2].type,'get_states');
  update(lamp,state(lamp,'on',{brightness:128,friendly_name:'书房'}));
  ha.result(ha.sent[2],snapshot); await advance();
}
await sync();
assert.equal(last('light').state,1); assert.equal(last('other').state,0);
assert.equal(last('switch').state,1); assert.equal(last('play').state,0);
assert.equal(last('brightness','setFeedback').value,'50%');
assert.equal(last('volume','setFeedback').value,'98%');
const calls=()=>ha.sent.filter(x=>x.type==='call_service');
async function check(service,id,fields={},success=true) {
  await advance(); const msg = ha.sent.at(-1);
  assert.deepEqual(msg,{id:msg.id,type:'call_service',domain:id.split('.')[0],service,service_data:fields,target:{entity_id:id}});
  ha.result(msg,null,success); await advance();
}
for(const [key,service] of Object.entries({light:'toggle',switch:'toggle',play:'media_play_pause',previous:'media_previous_track',next:'media_next_track',brightness:'toggle'})) {
  const count = calls().length; press(key); await check(service,bindings[key]); assert.equal(calls().length,count+1);
}
assert.equal(last('light').state,1); // no speculative flip
update(lamp,state(lamp,'off')); assert.equal(last('light').state,0); assert.equal(last('brightness','setFeedback').value,'OFF');
update(sw,state(sw,'off')); assert.equal(last('switch').state,0);
update(player,state(player,'playing',{volume_level:0.98,is_volume_muted:false})); assert.equal(last('play').state,1);
console.log('PASS registration, snapshot race, all five key actions, isolation, external state, repeat suppression');
rotate('brightness',1);rotate('brightness',2);await advance(66); await check('turn_on',lamp,{brightness_pct:15});
rotate('brightness',-4); await advance(66); await check('turn_off',lamp);
rotate('volume',3); rotate('volume',-2); await check('volume_set',player,{volume_level:1});
await advance(66); await check('volume_set',player,{volume_level:0.96});
rotate('volume',1); press('volume'); await check('volume_set',player,{volume_level:0.98});
await check('volume_mute',player,{is_volume_muted:true});
update(player,state(player,'playing',{volume_level:0.98,is_volume_muted:true}));
assert.equal(last('volume','setFeedback').value,'MUTE');
press('volume'); await check('volume_mute',player,{is_volume_muted:false});
emit('volume','didReceiveSettings',{settings:{entity:player,step:10}});
rotate('volume',-12); await advance(66); await check('volume_set',player,{volume_level:0});
console.log('PASS dial burst, direction change at saturation, mute, press order, custom steps, lower bound');
emit('light','sendToPlugin',{type:'inspect',requestId:11});
const info=last('light','sendToPropertyInspector');
assert.deepEqual(info.entities.map(x=>x[0]).sort(),[other,lamp].sort());
assert.equal(info.requestId,11); assert.ok(!JSON.stringify(host.sent).includes('test-only'));
emit('light','didReceiveSettings',{settings:{entity:other}});press('light');await check('toggle',other);
update(other,state(other,'unavailable'));assert.equal(last('other').state,2);
const count = calls().length; press('light'); assert.equal(calls().length,count); assert.equal(host.sent.at(-2).event,'showAlert');
update(other,null); emit('switch','didReceiveSettings',{settings:{entity:player}});press('switch');assert.equal(calls().length,count);
rotate('brightness',1);emit('brightness','willDisappear');await advance(100);press('brightness');assert.equal(calls().length,count);
press('previous');await check('media_previous_track',player,{},false);assert.equal(host.sent.at(-1).event,'showAlert');
press('previous');await advance(10001); assert.equal(host.sent.at(-1).event,'showAlert');
press('previous');await check('media_previous_track',player);
console.log('PASS PI filtering, rebinding, deletion, invalid domain, disappearance, failure, timeout recovery');
await advance(15000);assert.equal(ha.sent.at(-1).type,'ping');ha.receive({type:'pong',id:ha.sent.at(-1).id});
const old=ha;ha.close();assert.equal(last('play').state,2);await advance(1000);
ha=sockets.at(-1);assert.notEqual(ha,old);await sync();assert.equal(last('play').state,0);
old.receive({type:'auth_invalid'});assert.equal(last('play').state,0);
configure();ha=sockets.at(-1);ha.receive({type:'auth_required'});ha.receive({type:'auth_invalid'});
const n=sockets.length;await advance(60000);assert.equal(sockets.length,n);
assert.ok(!JSON.stringify(logs).includes('test-only'));host.close();assert.equal(timers.size,0);
console.log('PASS heartbeat, reconnect, stale callbacks, invalid token, cleanup');
