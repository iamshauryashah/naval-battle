import test from 'node:test';
import assert from 'node:assert/strict';
import {harness,req,upgrade} from './harness.mjs';
import {createBattle} from '../battle-engine.js';
import {decodeRoomState} from '../room-transport.js';
const body=r=>r.json();
const post=(h,action,params,headers)=>h.fetch(req(action,params,headers));
async function pair(h,style='grand',combatMode='modern'){
 const host=await body(await post(h,'create',{style,combatMode},{Cookie:'signedin=1'}));
 const guest=await body(await post(h,'join',{code:host.code}));return {host,guest,room:h.getRoom(host.code).room};
}
const state=(h,p,v=2)=>post(h,'state',{code:p.code,token:p.token,v});
const order=(h,p,order,id='test-order')=>post(h,'order',{code:p.code,token:p.token,id,order});
test('Guest access, signed-in host, fixed WebSocket endpoints, compact roster and room security',async t=>{
 const h=harness();t.after(()=>h.stop());const {host,guest,room}=await pair(h);
 assert.equal((await h.fetch(upgrade(host.code,'wrong'))).status,403);
 assert.equal((await h.fetch(upgrade(host.code,host.token,{cookie:'denied=1'}))).status,403);
 assert.equal((await h.fetch(upgrade(host.code,host.token,{origin:'https://other.example'}))).status,403);
 const a=await h.fetch(upgrade(host.code,host.token));assert.equal(a.status,101);
 const b=await h.fetch(upgrade(guest.code,guest.token));assert.equal(b.status,101);
 assert.deepEqual(room.online(),[true,true]);
 let msg=a.webSocket.take().filter(m=>m.type==='state').at(-1);
 assert.equal(msg.battle.ships.length,48);assert.equal(msg.battle.shipTypes.length,6);
 assert.equal(decodeRoomState(msg).battle.ships[0].type.name,'Corvette');
 const compact=JSON.stringify(room.state(true)).length,full=JSON.stringify(room.state()).length;
 assert.ok(compact<full*.75,{compact,full});console.log('Grand Strategy initial snapshot bytes:',{compact,full,reduction:Math.round(100*(1-compact/full))+'%'});
 assert.equal((await state(h,{...guest,token:'wrong'})).status,403);
 assert.equal((await post(h,'state',{code:host.code,token:host.token},{Cookie:'denied=1'})).status,403);
 assert.equal((await post(h,'state',{code:host.code,token:host.token},{Origin:'https://other.example'})).status,403);
 a.webSocket.receive(JSON.stringify({type:'order',id:'host-start',order:{type:'start'}}));assert.equal(room.room.phase,'playing');
 assert.ok(a.webSocket.take().some(m=>m.type==='ack'&&m.ok));
 b.webSocket.receive(JSON.stringify({type:'order',id:'bad',order:{type:'move',ship:0,x:50,y:50}}));assert.ok(b.webSocket.take().some(m=>m.type==='ack'&&!m.ok));
 b.webSocket.receive(JSON.stringify({type:'order',id:'good',order:{type:'move',ship:24,x:2000,y:600}}));assert.ok(b.webSocket.take().some(m=>m.type==='ack'&&m.ok));
 assert.equal(room.battle.snapshot().ships[24].tx>1000,true);
 b.webSocket.receive(JSON.stringify({type:'ping'}));assert.ok(b.webSocket.take().some(m=>m.type==='pong'));
});
test('Mixed transport, polling fallback, recovery to WebSocket, pause/resume, receipts and leave',async t=>{
 const h=harness();t.after(()=>h.stop());const {host,guest,room}=await pair(h,'grand','ancient');
 const socket=(await h.fetch(upgrade(host.code,host.token))).webSocket;
 await state(h,guest);assert.deepEqual(room.online(),[true,true]);
 assert.equal((await order(h,guest,{type:'start'},'guest-start')).status,409);
 assert.equal((await order(h,host,{type:'start'},'host-start')).status,200);
 assert.equal((await order(h,host,{type:'start'},'host-start')).status,200); // idempotent receipt
 assert.equal((await order(h,guest,{type:'move',members:[24,25],x:1800,y:200},'guest-move')).status,200);
 const first=room.battle.snapshot().ships[24].tx;
 assert.equal((await order(h,guest,{type:'move',members:[24,25],x:1500,y:200},'guest-move')).status,200);
 assert.equal(room.battle.snapshot().ships[24].tx,first);
 room.lastTick=Date.now()-400;await state(h,guest);assert.ok(room.battle.snapshot().elapsed>=.39);
 room.pollSeen[1]=Date.now()-6000;let elapsed=room.battle.snapshot().elapsed;await state(h,host);assert.equal(room.battle.snapshot().elapsed,elapsed);assert.equal(room.online()[1],false);
 const peer=(await h.fetch(upgrade(guest.code,guest.token))).webSocket;assert.deepEqual(room.online(),[true,true]);
 peer.receive(JSON.stringify({type:'ping'}));assert.equal(room.pollSeen[1],0);room.lastTick=Date.now()-250;room.advance();assert.ok(room.battle.snapshot().elapsed>elapsed);
 peer.close(1000,'Network lost');assert.equal(room.online()[1],false);await state(h,guest);assert.deepEqual(room.online(),[true,true]);
 room.socketSeen[0]=Date.now()-12000;room.pollSeen[0]=0;assert.equal(room.online()[0],false);
 await state(h,host);assert.deepEqual(room.online(),[true,true]);
 assert.equal((await post(h,'leave',{code:guest.code,token:guest.token})).status,200);assert.equal((await body(await state(h,host))).phase,'closed');
 socket.close();
});
test('Older clients and HTTPS-only rooms remain compatible; restore preserves battle',async t=>{
 const h=harness();t.after(()=>h.stop());const {host,guest,room}=await pair(h,'random','modern');
 const a=(await h.fetch(upgrade(host.code,host.token,{legacy:true}))).webSocket;await state(h,guest,1);
 assert.equal(a.take().filter(m=>m.type==='state').at(-1).battle.shipTypes,undefined);
 a.receive(JSON.stringify({type:'start'}));assert.equal(room.room.phase,'playing');
 a.close();await state(h,host);assert.deepEqual(room.online(),[true,true]);room.lastTick=Date.now()-400;await state(h,guest);assert.ok(room.battle.snapshot().elapsed>.3);
 await room.persist();const previous=room.battle.snapshot().elapsed;room.stop();h.rooms.delete(host.code);
 const restored=h.getRoom(host.code);const r=await body(await state(h,host));assert.equal(r.battle.elapsed,previous);assert.equal(restored.room.room.style,'random');
 assert.equal(r.online[1],false);
});
for(const style of ['themed','random','grand'])for(const mode of ['modern','ancient'])test('Battle regression: '+style+' / '+mode,()=>{
 const b=createBattle(style,null,null,mode),initial=b.snapshot(),n=style==='grand'?24:6;
 assert.equal(initial.ships.length,n*2);assert.equal(initial.buoys.length,style==='grand'?15:5);
 assert.ok(b.command(0,{type:'move',members:[0,1],x:style==='grand'?350:200,y:120}));
 assert.equal(b.command(0,{type:'move',members:[0,n],x:200,y:120}),false);
 assert.ok(b.command(1,{type:'auto',ship:-1}));
 for(let i=0;i<520;i++)b.step(.04);
 const s=b.snapshot();assert.equal(s.ships.length,n*2+(style==='grand'?6:2));
 for(let ship of s.ships.filter(x=>x.hp>0))for(let island of s.islands)assert.ok(Math.hypot(ship.x-island.x,ship.y-island.y)>=(island.r+12)*1.18+24-.0001);
 const saved=createBattle(style,s,null,mode).snapshot();assert.equal(saved.elapsed,s.elapsed);assert.equal(saved.ships.length,s.ships.length);
});
test('Heartbeat expiration also works in the lobby and a rematch retains combat/map rules',async t=>{
 const h=harness();t.after(()=>h.stop());const {host,guest,room}=await pair(h,'grand','ancient');
 const a=(await h.fetch(upgrade(host.code,host.token))).webSocket,b=(await h.fetch(upgrade(guest.code,guest.token))).webSocket;
 room.socketSeen[1]=Date.now()-11000;await new Promise(r=>setTimeout(r,170));assert.equal(room.online()[1],false);assert.ok(a.take().some(s=>s.type==='state'&&!s.online[1]));
 const c=(await h.fetch(upgrade(guest.code,guest.token))).webSocket;assert.deepEqual(room.online(),[true,true]);a.receive(JSON.stringify({type:'order',id:'start',order:{type:'start'}}));assert.equal(room.room.phase,'playing');
 room.battle.forfeit(1);room.lastTick=Date.now()-20;room.advance();assert.equal(room.room.phase,'finished');
 a.receive(JSON.stringify({type:'order',id:'rematch',order:{type:'rematch'}}));assert.equal(room.room.phase,'playing');assert.equal(room.battle.snapshot().ships.length,48);assert.equal(room.battle.snapshot().combatMode,'ancient');
 assert.equal(room.battle.snapshot().elapsed,0);c.close();b.close();
});

test('Manual pause freezes simulation, survives reconnection/storage and requires each seat to resume',async t=>{
 const h=harness();t.after(()=>h.stop());const {host,guest,room}=await pair(h,'grand','ancient');
 const a=(await h.fetch(upgrade(host.code,host.token))).webSocket;
 await state(h,guest);await order(h,host,{type:'start'},'start');
 await order(h,guest,{type:'auto',ship:-1},'auto');
 assert.equal((await order(h,guest,{type:'pause'},'guest-pause')).status,200);
 assert.equal(room.room.paused,true);assert.ok(a.take().some(m=>m.type==='state'&&m.paused));
 const frozen=room.battle.snapshot();
 room.lastTick=Date.now()-25000;room.advance();await state(h,guest);
 assert.deepEqual(room.battle.snapshot(),frozen);
 assert.equal((await order(h,host,{type:'auto',ship:-1},'paused-command')).status,409);
 assert.equal((await order(h,guest,{type:'resume'},'guest-resume')).status,200);
 assert.equal(room.room.paused,true);assert.deepEqual(room.room.resumeVotes,[false,true]);
 await order(h,guest,{type:'resume'},'guest-resume-again');
 await order(h,host,{type:'pause'},'already-paused');assert.deepEqual(room.room.resumeVotes,[false,true]);
 room.pollSeen[1]=0;assert.equal((await order(h,host,{type:'resume'},'offline-resume')).status,409);
 await state(h,guest);await room.persist();room.stop();a.close();h.rooms.delete(host.code);
 const restored=h.getRoom(host.code).room;let msg=await body(await state(h,host));assert.equal(msg.paused,true);assert.deepEqual(msg.resumeVotes,[false,true]);assert.deepEqual(restored.battle.snapshot(),frozen);
 await state(h,guest);assert.equal((await order(h,host,{type:'resume'},'host-resume')).status,200);
 assert.equal(restored.room.paused,false);assert.deepEqual(restored.room.resumeVotes,[false,false]);
 restored.lastTick=Date.now()-200;restored.advance();assert.ok(restored.battle.snapshot().elapsed>frozen.elapsed);assert.ok(restored.battle.snapshot().elapsed<frozen.elapsed+1);
 restored.battle.forfeit(1);restored.advance();assert.equal(restored.room.phase,'finished');
 await order(h,host,{type:'rematch'},'rematch');assert.equal(restored.room.paused,false);assert.deepEqual(restored.room.resumeVotes,[false,false]);
});

test('Defeat encouragement uses the verified session and private secret; no effect on guests or other accounts',async t=>{
 const h=harness();t.after(()=>h.stop());
 const get=(cookie='',query='')=>h.fetch(new Request('https://seas.example/api/defeat-comfort'+query,{headers:{Cookie:cookie}}));
 assert.deepEqual(await body(await get('signedin=1')),{message:null});
 h.env.DEFEAT_COMFORT_EMAIL=' CAPTAIN@example.test ';
 const eligible=await get('signedin=1');assert.ok((await body(eligible)).message.length>20);
 assert.match(eligible.headers.get('Cache-Control'),/no-store/);assert.equal(eligible.headers.get('Vary'),'Cookie');
 assert.deepEqual(await body(await get('other=1')),{message:null});
 assert.deepEqual(await body(await get('guest=1','?email=captain@example.test')),{message:null});
 assert.equal((await get('denied=1')).status,403);
 const original=h.env.AUTH_SERVICE.fetch;
 h.env.AUTH_SERVICE.fetch=req=>new URL(req.url).pathname==='/api/me'?Promise.reject(Error('Unavailable')):original(req);
 assert.deepEqual(await body(await get('signedin=1')),{message:null});
});
