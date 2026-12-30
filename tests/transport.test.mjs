import test from 'node:test';
import assert from 'node:assert/strict';
import {RoomTransport,ShipInterpolator,decodeRoomState} from '../room-transport.js';

class Clock {
  now=100;next=0;tasks=new Map();
  setTimeout=(fn,ms)=>{const id=++this.next;this.tasks.set(id,{fn,time:this.now+ms});return id};
  clearTimeout=id=>this.tasks.delete(id);
  async tick(ms){
    const end=this.now+ms;
    while(true){
      const due=[...this.tasks].filter(([,t])=>t.time<=end).sort((a,b)=>a[1].time-b[1].time)[0];
      if(!due)break;this.now=due[1].time;this.tasks.delete(due[0]);due[1].fn();await flush();
    }
    this.now=end;await flush();
  }
}
const flush=async()=>{for(let i=0;i<10;i++)await Promise.resolve()};
class Socket {
  readyState=1;sent=[];closed=false;
  send(data){this.sent.push(JSON.parse(data))}
  close(){this.closed=true;this.readyState=3}
  emit(data){this.onmessage?.({data:JSON.stringify(data)})}
  fail(){this.onerror?.({})}
}
const msg=(phase='playing')=>({type:'state',code:'ABCDEFGH',phase,online:[true,true],battle:{ships:[],islands:[],buoys:[],logs:[]}});
function setup({request,failFactory=false}={}){
  const clock=new Clock(),sockets=[],states=[],modes=[],errors=[],calls=[];
  const transport=new RoomTransport({seat:{code:'ABCDEFGH',token:'test'},clock:()=>clock.now,timers:clock,
    request:async(path,body,signal)=>{calls.push({path,body,signal});return request?request(path,body,signal):path==='state'?msg():{ok:true}},
    socketFactory:()=>{if(failFactory)throw Error('blocked');let s=new Socket();sockets.push(s);return s},
    onState:(s,m)=>states.push({s,m}),onMode:m=>modes.push(m),onDisconnect:(e,t)=>errors.push({e,t}),
    config:{connectTimeout:100,heartbeat:50,socketTimeout:200,retrySocket:300,pollPlaying:25,pollLobby:50,httpTimeout:150,ackTimeout:60}});
  return {transport,clock,sockets,states,modes,errors,calls}
}
test('WebSocket first; promote only after first valid state; acknowledged order; no HTTP polling',async()=>{
 const x=setup();x.transport.start();let s=x.sockets[0];
 s.emit({type:'welcome'});assert.equal(x.transport.mode,'connecting');s.emit({...msg(),code:'WRONG'});assert.equal(x.transport.mode,'connecting');
 s.emit(msg());assert.equal(x.transport.mode,'websocket');assert.equal(x.states.length,1);
 const order=x.transport.sendOrder({type:'move',ship:1,x:4,y:5});await flush();
 assert.equal(s.sent[0].type,'order');s.emit({type:'ack',id:s.sent[0].id,ok:true});await order;
 await x.clock.tick(50);assert.equal(s.sent.at(-1).type,'ping');s.emit({type:'pong'});assert.equal(x.calls.length,0);x.transport.stop();
});
test('Blocked socket falls back; failed probes do not interrupt HTTPS; successful probe cancels polling',async()=>{
 const x=setup();x.transport.start();x.sockets[0].fail();await flush();
 assert.equal(x.transport.mode,'https');assert.equal(x.states[0].m,'https');
 await x.transport.sendOrder({type:'auto',ship:-1});assert.equal(x.calls.at(-1).path,'order');
 await x.clock.tick(300);assert.equal(x.sockets.length,2);
 const n=x.states.length;x.sockets[1].fail();await x.clock.tick(300);assert.ok(x.states.length>n);assert.equal(x.sockets.length,3);
 x.sockets[2].emit(msg());assert.equal(x.transport.mode,'websocket');const count=x.calls.length;
 await x.clock.tick(50);x.sockets[2].emit({type:'pong'});assert.equal(x.calls.length,count);
 x.transport.stop();
});
test('Handshake timeout, heartbeat timeout and late socket frames do not take over',async()=>{
 const x=setup();x.transport.start();await x.clock.tick(100);assert.equal(x.transport.mode,'https');
 x.sockets[0].emit(msg());assert.equal(x.transport.mode,'https');
 await x.clock.tick(300);x.sockets[1].emit(msg());assert.equal(x.transport.mode,'websocket');
 await x.clock.tick(200);assert.equal(x.transport.mode,'https');assert.ok(x.errors.length);x.transport.stop();
});
test('Network fallback does not blindly replay unacknowledged or queued commands',async()=>{
 const x=setup();x.transport.start();let s=x.sockets[0];s.emit(msg());
 const first=x.transport.sendOrder({type:'auto'}),second=x.transport.sendOrder({type:'auto'});
 const results=Promise.allSettled([first,second]);await flush();s.fail();await flush();
 assert.deepEqual((await results).map(v=>v.status),['rejected','rejected']);
 assert.equal(x.calls.filter(c=>c.path==='order').length,0);x.transport.stop();
});
test('Missing ack times out and a negative ack reports error',async()=>{
 const x=setup();x.transport.start();let s=x.sockets[0];s.emit(msg());
 let q=x.transport.sendOrder({type:'auto'});let rejected=assert.rejects(q,/rejected|Invalid/);await flush();s.emit({type:'ack',id:s.sent[0].id,ok:false,error:'Invalid order'});await rejected;
 q=x.transport.sendOrder({type:'auto'});rejected=assert.rejects(q,/timed out/);await flush();await x.clock.tick(60);await rejected;x.transport.stop();
});
test('Forbidden HTTPS response is terminal; no further probes or requests',async()=>{
 const x=setup({failFactory:true,request:async()=>{throw Object.assign(Error('Access denied'),{status:403})}});x.transport.start();await flush();assert.equal(x.transport.closed,true);assert.equal(x.errors[0].t,true);assert.equal(x.calls.length,1);
 await x.clock.tick(1000);assert.equal(x.calls.length,1);
});
test('Stale HTTP response after socket promotion or leave is ignored',async()=>{
 let resolve,hold=false;const x=setup({request:async()=>hold?new Promise(r=>resolve=r):msg()});
 x.transport.start();x.sockets[0].fail();await flush();hold=true;await x.clock.tick(300);
 assert.equal(x.sockets.length,2);assert.ok(resolve);x.sockets[1].emit(msg());let n=x.states.length;resolve(msg());await flush();assert.equal(x.states.length,n);
 x.transport.stop();x.sockets[1].emit(msg());assert.equal(x.states.length,n);
});
test('Display interpolation is bounded, shortest-angle, and never mutates authority',()=>{
 const interp=new ShipInterpolator(),a={side:0,name:'A',hp:100,x:0,y:0,angle:3.13};
 interp.update([a],100);const b={...a,x:20,angle:-3.13};interp.update([b],200,{duration:100});
 const mid=interp.sample(b,250);assert.equal(mid.x,10);assert.ok(Math.abs(Math.abs(mid.angle)-Math.PI)<.02);
 assert.equal(interp.sample(b,1000).x,20);assert.equal(b.x,20);
 interp.update([{...b,x:40}],350,{smooth:false});assert.equal(interp.sample(b,350).x,40);
 interp.update([{...b,x:60}],400,{canInterpolate:()=>false});assert.equal(interp.sample(b,400).x,60);
 interp.reset();assert.equal(interp.sample(b,500).x,20);
});
test('Ship type table decodes, legacy state decodes, invalid frame rejected',()=>{
 const full=msg(),compact={...full,battle:{...full.battle,shipTypes:[{abbr:'DD'}],ships:[{type:0,way:[]}]}};
 assert.equal(decodeRoomState(compact).battle.ships[0].type.abbr,'DD');assert.equal(decodeRoomState(full),full);
 assert.equal(decodeRoomState({...compact,battle:{...compact.battle,ships:[{type:10,way:[]}]}}),null);
});
test('Recovery cannot roll back a newer HTTP state in the same server epoch',async()=>{
 const latest={...msg(),epoch:'one',sequence:12},x=setup({request:async()=>latest});x.transport.start();x.sockets[0].fail();await flush();
 await x.clock.tick(300);x.sockets[1].emit({...msg(),epoch:'one',sequence:11});assert.equal(x.transport.mode,'websocket');assert.equal(x.states.at(-1).s.sequence,12);
 x.sockets[1].emit({...msg(),epoch:'one',sequence:13});assert.equal(x.states.at(-1).s.sequence,13);
 let count=x.states.length;x.sockets[1].emit({...msg(),epoch:'one',sequence:12});assert.equal(x.states.length,count);
 x.sockets[1].emit({...msg(),epoch:'two',sequence:1});assert.equal(x.states.at(-1).s.epoch,'two');x.transport.stop();
});
