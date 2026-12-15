'use strict';
const actions = new Map(Object.entries({
  light:      {domain:'light', service:'toggle'},
  switch:     {domain:'switch', service:'toggle'},
  play:       {domain:'media_player', service:'media_play_pause'},
  previous:   {domain:'media_player', service:'media_previous_track', momentary:true},
  next:       {domain:'media_player', service:'media_next_track', momentary:true},
  brightness: {domain:'light', service:'toggle', step:5, push:'开灯 / 关灯'},
  volume:     {domain:'media_player', service:'volume_mute', step:2, push:'静音 / 取消静音'}
}).map(([kind, spec]) => ['eu.re0.homeassistant.' + kind, {kind, ...spec}]));

function endpoint(address) {
  const url = new URL(address);
  if (!['http:', 'https:', 'ws:', 'wss:'].includes(url.protocol) || url.username || url.password || url.search || url.hash) throw Error('address');
  url.protocol = ['https:', 'wss:'].includes(url.protocol) ? 'wss:' : 'ws:';
  url.pathname = url.pathname.replace(/\/+$/, '').replace(/\/api\/websocket$/, '') + '/api/websocket';
  return url.href;
}
function validEntity(id, domain) {
  return typeof id === 'string' && id.startsWith(domain + '.') && /^[a-z_]+\.[a-z0-9_]+$/.test(id);
}
function stepSize(value, spec) {
  return Number.isInteger(value) && value >= 1 && value <= 100 ? value : spec.step;
}
