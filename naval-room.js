import { createBattle } from './battle-engine.js';

const json=(data,status=200)=>Response.json(data,{status,headers:{'Cache-Control':'no-store'}});
const token=()=>crypto.randomUUID().replaceAll('-','')+crypto.randomUUID().replaceAll('-','');
const ROOM_LIFETIME=2*60*60*1000;
export class NavalRoom {
 constructor(ctx,env){
  this.ctx=ctx;this.env=env;this.room=null;this.battle=null;this.sockets=[null,null];this.timer=null;this.lastTick=0;this.lastSave=0;
  ctx.blockConcurrencyWhile(async()=>{
   const saved=await ctx.storage.get('room');
   if(saved){this.room=saved.room;if(saved.battle)this.battle=createBattle(this.room.style,saved.battle,null,this.room.combatMode);}
  });
 }
 async persist(){
  if(!this.room)return;
  await this.ctx.storage.put('room',{room:this.room,battle:this.battle?.snapshot()||null});
 }
 online(){return this.sockets.map(s=>!!s&&s.readyState===1)}
 ready(){return this.online().every(Boolean)}
 send(socket,data){if(socket?.readyState===1){try{socket.send(JSON.stringify(data))}catch{try{socket.close(1011,'Connection lost')}catch{}}}}
 state(){return {type:'state',code:this.room.code,style:this.room.style,combatMode:this.room.combatMode||'modern',phase:this.room.phase,online:this.online(),seats:this.room.tokens.map(Boolean),battle:this.battle?.snapshot()||null}}
 broadcast(){if(!this.room)return;let message=this.state();for(const s of this.sockets)this.send(s,message)}
 stop(){if(this.timer!==null){clearInterval(this.timer);this.timer=null}}
 startTimer(){
  if(this.timer!==null||!this.ready()||this.room?.phase!=='playing')return;
  this.lastTick=Date.now();this.lastSave=this.lastTick;
  this.timer=setInterval(()=>{
   if(!this.room||this.room.phase!=='playing'||!this.ready()){this.stop();return}
   let now=Date.now(),dt=Math.min(.5,Math.max(0,(now-this.lastTick)/1000));this.lastTick=now;
   while(dt>0&&!this.battle.done){let s=Math.min(.04,dt);this.battle.step(s);dt-=s}
   if(this.battle.done){this.room.phase='finished';this.stop();this.ctx.waitUntil(this.persist())}
   else if(now-this.lastSave>=5000){this.lastSave=now;this.ctx.waitUntil(this.persist())}
   this.broadcast();
  },120);
 }
 disconnected(side,socket){
  if(this.sockets[side]!==socket)return;
  this.sockets[side]=null;this.stop();this.ctx.waitUntil(this.persist());this.broadcast();
 }
 async fetch(request){
  const url=new URL(request.url),action=url.pathname.split('/').at(-1);
  if(action==='create'&&request.method==='POST'){
   if(this.room)return json({error:'Room already exists'},409);
   const body=await request.json();
   if(this.room)return json({error:'Room already exists'},409);
   this.room={code:body.code,style:body.style==='grand'?'grand':body.style==='random'?'random':'themed',combatMode:body.combatMode==='ancient'?'ancient':'modern',tokens:[token(),null],phase:'lobby',expires:Date.now()+ROOM_LIFETIME};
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
   server.accept();this.sockets[side]=server;
   if(old)try{old.close(1000,'Reconnected in another tab')}catch{}
   let windowStart=Date.now(),count=0;
   server.addEventListener('message',event=>{
    if(this.sockets[side]!==server||typeof event.data!=='string'||event.data.length>1024)return;
    let now=Date.now();if(now-windowStart>=1000){windowStart=now;count=0}if(++count>12)return;
    let msg;try{msg=JSON.parse(event.data)}catch{return}
    if(!msg||typeof msg!=='object')return;
    if(msg.type==='start'||msg.type==='rematch'){
     let phase=msg.type==='start'?'lobby':'finished';
     if(side!==0||this.room.phase!==phase||!this.ready()){this.send(server,{type:'error',message:'Both players must be connected and the host must start.'});return}
     if(phase==='finished')this.battle=createBattle(this.room.style,null,this.battle.snapshot().map.name,this.room.combatMode);
     this.room.phase='playing';this.ctx.waitUntil(this.persist());this.startTimer();this.broadcast();return
    }
    if(this.room.phase!=='playing'||!this.ready())return;
    if(!this.battle.command(side,msg))this.send(server,{type:'error',message:'Invalid order or unavailable ship.'});
   });
   server.addEventListener('close',()=>this.disconnected(side,server));server.addEventListener('error',()=>this.disconnected(side,server));
   this.send(server,{type:'welcome',side,code:this.room.code});this.broadcast();this.startTimer();
   return new Response(null,{status:101,webSocket:client,headers:{'Sec-WebSocket-Protocol':'bluewater'}})
  }
  return json({error:'Not found'},404)
 }
 async leave(side){
  let s=this.sockets[side];this.sockets[side]=null;
  if(s)try{s.close(1000,'Left room')}catch{}
  if(this.room.phase==='lobby'&&side===1){this.room.tokens[1]=null}
  else if(this.room.phase==='lobby'&&side===0){
   this.room.phase='closed';this.stop();this.broadcast();for(let p of this.sockets)if(p)try{p.close(1000,'Room closed')}catch{};this.sockets=[null,null];
   this.room=null;this.battle=null;await this.ctx.storage.deleteAll();await this.ctx.storage.deleteAlarm();return
  }else if(this.room.phase==='playing'){this.battle.forfeit(side);this.room.phase='finished';this.stop()}
  // Explicit departures after a match close the room to avoid a stranded rematch.
  if(this.room.phase==='finished'){this.room.phase='closed';this.stop()}
  await this.persist();this.broadcast();
 }
 async alarm(){
  this.stop();for(let s of this.sockets)if(s)try{s.close(1000,'Room expired')}catch{};
  this.sockets=[null,null];this.room=null;this.battle=null;await this.ctx.storage.deleteAll();
 }
}
