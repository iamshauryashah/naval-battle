import { createBattle } from './battle-engine.js';

const json=(data,status=200)=>Response.json(data,{status,headers:{'Cache-Control':'no-store'}});
const token=()=>crypto.randomUUID().replaceAll('-','')+crypto.randomUUID().replaceAll('-','');
const ROOM_LIFETIME=2*60*60*1000,PRESENCE_MS=5000,SOCKET_PRESENCE_MS=10000;
export class NavalRoom {
 constructor(ctx,env){
  this.ctx=ctx;this.env=env;this.streamEpoch=crypto.randomUUID();this.stateSequence=0;this.room=null;this.battle=null;this.sockets=[null,null];this.pollSeen=[0,0];this.socketSeen=[0,0];this.socketV2=[false,false];this.lastOnline=[false,false];this.orderReceipts=[new Map(),new Map()];this.orderWindows=[{start:0,count:0},{start:0,count:0}];this.timer=null;this.lastTick=0;this.lastSave=0;
  ctx.blockConcurrencyWhile(async()=>{
   const saved=await ctx.storage.get('room');
   if(saved){this.room=saved.room;if(saved.battle)this.battle=createBattle(this.room.style,saved.battle,null,this.room.combatMode);}
  });
 }
 async persist(){
  if(!this.room)return;
  await this.ctx.storage.put('room',{room:this.room,battle:this.battle?.snapshot()||null});
 }
 socketOnline(i,now=Date.now()){return this.sockets[i]?.readyState===1&&(!this.socketV2[i]||now-this.socketSeen[i]<SOCKET_PRESENCE_MS)}
 online(){let now=Date.now();return [0,1].map(i=>this.socketOnline(i,now)||(this.pollSeen[i]>0&&now-this.pollSeen[i]<PRESENCE_MS))}
 ready(){return this.online().every(Boolean)}
 send(socket,data){if(socket?.readyState===1){try{socket.send(JSON.stringify(data))}catch{try{socket.close(1011,'Connection lost')}catch{}}}}
 state(compact=false,side=null){
  let battle=this.battle?.snapshot(side)||null;
  if(compact&&battle){
   const types=[],byType=new Map(),round=n=>Math.round(n*100)/100;
   const ships=battle.ships.map(s=>{
    let i=byType.get(s.type.abbr);if(i===undefined){i=types.length;types.push(s.type);byType.set(s.type.abbr,i)}
    return {name:s.name,side:s.side,type:i,x:round(s.x),y:round(s.y),angle:round(s.angle),speed:s.speed,
      hp:s.hp,maxHP:s.maxHP,way:s.way.map(p=>({x:round(p.x),y:round(p.y)})),targetIndex:s.targetIndex,ramRetreat:!!s.ramRetreat};
   });
   battle={...battle,ships,shipTypes:types};
  }
  return {type:'state',epoch:this.streamEpoch,sequence:++this.stateSequence,code:this.room.code,style:this.room.style,combatMode:this.room.combatMode||'modern',phase:this.room.phase,paused:!!this.room.paused,resumeVotes:this.room.resumeVotes||[false,false],online:this.online(),seats:this.room.tokens.map(Boolean),battle}
 }
 broadcast(){
  if(!this.room)return;this.lastOnline=this.online();
  for(let i=0;i<2;i++)if(this.socketOnline(i)){
   const message=this.state(this.socketV2[i],i);
   this.send(this.sockets[i],message);
  }
 }
 stop(){if(this.timer!==null){clearInterval(this.timer);this.timer=null}}
 advance(){
  const now=Date.now();
  if(this.room?.phase!=='playing'||this.room.paused||!this.ready()){this.lastTick=now;return}
  if(!this.lastTick){this.lastTick=now;return}
  // Both HTTPS polls and legacy socket ticks use this one authoritative clock.
  let dt=Math.min(1,Math.max(0,(now-this.lastTick)/1000));this.lastTick=now;
  while(dt>0&&!this.battle.done){let s=Math.min(.04,dt);this.battle.step(s);dt-=s}
  if(this.battle.done){this.room.phase='finished';this.ctx.waitUntil(this.persist());this.broadcast()}
  else if(now-this.lastSave>=5000){this.lastSave=now;this.ctx.waitUntil(this.persist())}
 }
 startTimer(){
  // Keep presence monitoring alive in lobbies and mixed-transport rooms too.
  if(this.timer!==null||!this.room||!this.sockets.some(s=>s?.readyState===1))return;
  if(!this.lastTick)this.lastTick=Date.now();
  this.timer=setInterval(()=>{
   if(!this.room){this.stop();return}
   const now=Date.now();
   for(let i=0;i<2;i++)if(this.sockets[i]&&this.socketV2[i]&&!this.socketOnline(i,now)){
    const socket=this.sockets[i];this.sockets[i]=null;this.socketSeen[i]=0;
    try{socket.close(1001,'Heartbeat timeout')}catch{}
   }
   const online=this.online(),changed=online.some((v,i)=>v!==this.lastOnline[i]);
   const playing=this.room.phase==='playing'&&!this.room.paused&&online.every(Boolean);
   this.advance();
   if(changed||playing)this.broadcast();
   if(!this.sockets.some(s=>s?.readyState===1)){this.stop();this.ctx.waitUntil(this.persist())}
  },120);
 }
 touch(side){
  const before=this.online();this.advance();
  this.pollSeen[side]=Date.now();
  const after=this.online();
  if(!before.every(Boolean)&&after.every(Boolean)){this.lastTick=Date.now();this.lastSave=this.lastTick}
  if(after.some((v,i)=>v!==this.lastOnline[i]))this.broadcast();
  this.startTimer();
 }
 disconnected(side,socket){
  if(this.sockets[side]!==socket)return;
  this.sockets[side]=null;this.socketSeen[side]=0;if(!this.sockets.some(s=>s?.readyState===1))this.stop();
  this.lastTick=Date.now();this.ctx.waitUntil(this.persist());this.broadcast();
 }
 handleOrder(side,msg){
  if(!msg||typeof msg!=='object'||Array.isArray(msg)||JSON.stringify(msg).length>1024)return 'Invalid order.';
  let now=Date.now(),window=this.orderWindows[side];if(now-window.start>=1000){window.start=now;window.count=0}
  if(++window.count>12)return 'Too many orders. Try again in a moment.';
  if(msg.type==='start'||msg.type==='rematch'){
   let phase=msg.type==='start'?'lobby':'finished';
   if(side!==0||this.room.phase!==phase||!this.ready())return 'Both players must be connected and the host must start.';
   if(phase==='finished')this.battle=createBattle(this.room.style,null,this.battle.snapshot().map.name,this.room.combatMode);
   this.room.phase=phase==='finished'&&this.room.combatMode!=='ancient'?'lobby':'playing';if(this.room.phase==='playing')this.battle.launchMines();this.room.paused=false;this.room.resumeVotes=[false,false];this.lastTick=now;this.lastSave=now;this.ctx.waitUntil(this.persist());this.startTimer();this.broadcast();return null;
  }
  if(msg.type==='mine'&&this.room.phase==='lobby'){
   if(!this.battle.command(side,msg))return 'Cannot place mine there or no mines remaining.';
   this.ctx.waitUntil(this.persist());this.broadcast();return null;
  }
  if(this.room.phase!=='playing'||!this.ready())return 'Battle paused. Wait for both players to connect.';
  if(msg.type==='pause'){
   if(!this.room.paused){this.room.paused=true;this.room.resumeVotes=[false,false];this.lastTick=now;this.ctx.waitUntil(this.persist());this.broadcast()}
   return null;
  }
  if(msg.type==='resume'){
   if(!this.room.paused)return null;
   this.room.resumeVotes??=[false,false];this.room.resumeVotes[side]=true;
   if(this.room.resumeVotes.every(Boolean)){this.room.paused=false;this.room.resumeVotes=[false,false];this.lastTick=now;this.lastSave=now}
   this.ctx.waitUntil(this.persist());this.broadcast();return null;
  }
  if(this.room.paused)return 'Battle paused. Both players must resume before issuing orders.';
  if(!this.battle.command(side,msg))return msg.type==='mine'?'Cannot place mine there or no mines remaining.':'Invalid order or unavailable ship.';
  if(msg.type==='mine'){this.ctx.waitUntil(this.persist());this.broadcast()}
  return null;
 }
 receipt(side,id,msg){
  if(typeof id!=='string'||!/^[A-Za-z0-9-]{1,80}$/.test(id))return {ok:false,error:'Invalid order ID.'};
  const receipts=this.orderReceipts[side];
  if(receipts.has(id))return receipts.get(id);
  const error=this.handleOrder(side,msg),result=error?{ok:false,error}:{ok:true};
  receipts.set(id,result);if(receipts.size>128)receipts.delete(receipts.keys().next().value);
  return result;
 }
 async fetch(request){
  const url=new URL(request.url),action=url.pathname.split('/').at(-1);
  if(action==='create'&&request.method==='POST'){
   if(this.room)return json({error:'Room already exists'},409);
   const body=await request.json();
   if(this.room)return json({error:'Room already exists'},409);
   this.room={code:body.code,style:body.style==='grand'?'grand':body.style==='random'?'random':'themed',combatMode:body.combatMode==='ancient'?'ancient':'modern',tokens:[token(),null],phase:'lobby',paused:false,resumeVotes:[false,false],expires:Date.now()+ROOM_LIFETIME};
   this.battle=createBattle(this.room.style,null,null,this.room.combatMode);
   await this.persist();await this.ctx.storage.setAlarm(this.room.expires);
   return json({code:this.room.code,token:this.room.tokens[0],side:0},201)
  }
  if(!this.room||Date.now()>this.room.expires)return json({error:'Room not found or expired'},404);
  if(action==='join'&&request.method==='POST'){
   if(this.room.phase!=='lobby'||this.room.tokens[1])return json({error:'Room is full or the match has already started'},409);
   this.room.tokens[1]=token();await this.persist();this.broadcast();
   return json({code:this.room.code,token:this.room.tokens[1],side:1})
  }
  if((action==='state'||action==='order')&&request.method==='POST'){
   let body=await request.json().catch(()=>null),side=this.room.tokens.findIndex(t=>t&&t===body?.token);
   if(side<0)return json({error:'Invalid seat'},403);
   if(this.room.phase==='closed')return action==='state'?json(this.state(body.v===2,side)):json({error:'Room closed'},409);
   this.touch(side);
   if(action==='state')return json(this.state(body.v===2,side));
   if(body.id!==undefined){const result=this.receipt(side,body.id,body.order);return json(result,result.ok?200:409)}
   let error=this.handleOrder(side,body.order);
   return error?json({error},409):json({ok:true});
  }
  if(action==='leave'&&request.method==='POST'){
   let body=await request.json().catch(()=>null);let side=this.room.tokens.findIndex(t=>t&&t===body?.token);
   if(side<0)return json({error:'Invalid seat'},403);
   await this.leave(side);return json({ok:true})
  }
  if(action==='socket'&&request.headers.get('Upgrade')?.toLowerCase()==='websocket'){
   let protocols=(request.headers.get('Sec-WebSocket-Protocol')||'').split(',').map(s=>s.trim());
   let side=this.room.tokens.findIndex(t=>t&&protocols.includes(t));
   if(side<0||!protocols.includes('bluewater'))return json({error:'Invalid seat'},403);
   let [client,server]=Object.values(new WebSocketPair()),old=this.sockets[side];
   let wasReady=this.ready();server.accept();this.sockets[side]=server;this.socketV2[side]=protocols.includes('bluewater-v2');this.socketSeen[side]=Date.now();
   if(!wasReady&&this.ready()){this.lastTick=Date.now();this.lastSave=this.lastTick}
   if(old)try{old.close(1000,'Reconnected in another tab')}catch{}
   server.addEventListener('message',event=>{
    if(this.sockets[side]!==server||typeof event.data!=='string'||event.data.length>1024)return;
    let msg;try{msg=JSON.parse(event.data)}catch{return}
    // A heartbeat verifies both directions; only a live, authenticated
    // socket may update its own seat's presence.
    const before=this.online();this.advance();this.socketSeen[side]=Date.now();
    if(this.socketV2[side]){
     const after=this.online();if(!before.every(Boolean)&&after.every(Boolean))this.lastTick=Date.now();
     if(msg?.type==='ping'){this.pollSeen[side]=0;this.send(server,{type:'pong'});if(after.some((v,i)=>v!==this.lastOnline[i]))this.broadcast();return}
     if(msg?.type==='order'){const result=this.receipt(side,msg.id,msg.order);this.send(server,{type:'ack',id:msg.id,...result});return}
     return;
    }
    let error=this.handleOrder(side,msg);if(error)this.send(server,{type:'error',message:error});
   });
   server.addEventListener('close',()=>this.disconnected(side,server));server.addEventListener('error',()=>this.disconnected(side,server));
   this.send(server,{type:'welcome',side,code:this.room.code});this.broadcast();this.startTimer();
   return new Response(null,{status:101,webSocket:client,headers:{'Sec-WebSocket-Protocol':'bluewater'}})
  }
  return json({error:'Not found'},404)
 }
 async leave(side){
  this.advance();this.pollSeen[side]=0;this.socketSeen[side]=0;this.orderReceipts[side].clear();let s=this.sockets[side];this.sockets[side]=null;
  if(s)try{s.close(1000,'Left room')}catch{}
  if(this.room.phase==='lobby'&&side===1){this.room.tokens[1]=null}
  else if(this.room.phase==='lobby'&&side===0){
   this.room.phase='closed';this.stop();this.broadcast();for(let p of this.sockets)if(p)try{p.close(1000,'Room closed')}catch{};this.sockets=[null,null];this.pollSeen=[0,0];
   this.room=null;this.battle=null;await this.ctx.storage.deleteAll();await this.ctx.storage.deleteAlarm();return
  }else if(this.room.phase==='playing'){this.battle.forfeit(side);this.room.phase='finished';this.stop()}
  // Explicit departures after a match close the room to avoid a stranded rematch.
  if(this.room.phase==='finished'){this.room.phase='closed';this.stop()}
  await this.persist();this.broadcast();
 }
 async alarm(){
  this.stop();for(let s of this.sockets)if(s)try{s.close(1000,'Room expired')}catch{};
  this.sockets=[null,null];this.pollSeen=[0,0];this.room=null;this.battle=null;await this.ctx.storage.deleteAll();
 }
}
