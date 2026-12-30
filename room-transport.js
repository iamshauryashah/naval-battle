// Browser-only networking and display interpolation; no game authority here.
export const NET = Object.freeze({connectTimeout:3000, heartbeat:2000, socketTimeout:8000,
  retrySocket:20000, pollPlaying:350, pollLobby:800, httpTimeout:8500, ackTimeout:4500});

export function decodeRoomState(message) {
  if(message?.type!=='state'||!message.battle||!Array.isArray(message.online)||message.online.length!==2)return null;
  const b=message.battle;
  if(!Array.isArray(b.ships)||!Array.isArray(b.islands)||!Array.isArray(b.buoys)||!Array.isArray(b.logs))return null;
  if(!b.shipTypes)return message;
  if(!Array.isArray(b.shipTypes))return null;
  const ships=b.ships.map(s=>({...s,type:b.shipTypes[s.type]}));
  if(ships.some(s=>!s.type||!Array.isArray(s.way)))return null;
  return {...message,battle:{...b,ships}};
}

export class RoomTransport {
  constructor({seat,request,socketFactory,clock=()=>Date.now(),timers=globalThis,onState=()=>{},onMode=()=>{},onDisconnect=()=>{},onOrderError=()=>{},config={}}){
    Object.assign(this,{seat,request,socketFactory,clock,timers,onState,onMode,onDisconnect,onOrderError});
    this.cfg={...NET,...config};this.mode='connecting';this.started=false;this.closed=false;
    this.latestState=null;this.socket=null;this.probe=null;this.pollTimer=null;this.pollController=null;this.pollEpoch=0;
    this.heartbeatTimer=null;this.probeTimer=null;this.recoveryTimer=null;this.lastFrame=0;
    this.failures=0;this.orderEpoch=0;this.pending=new Map();this.nextId=0;this.orderQueue=Promise.resolve();
    this.prefix=globalThis.crypto?.randomUUID?.()||Math.random().toString(36).slice(2);
  }
  setMode(mode){if(this.mode!==mode){this.mode=mode;this.onMode(mode)}}
  start(){if(this.started||this.closed)return;this.started=true;this.trySocket()}
  clearTimer(name){if(this[name]!=null){this.timers.clearTimeout(this[name]);this[name]=null}}
  schedule(name,fn,ms){this.clearTimer(name);this[name]=this.timers.setTimeout(()=>{this[name]=null;fn()},ms)}
  closeSocket(socket){if(socket)try{socket.close(1000,'Transport changed')}catch{}}
  cancelPoll(){this.pollEpoch++;this.clearTimer('pollTimer');this.pollController?.abort();this.pollController=null}
  cancelProbe(){this.clearTimer('probeTimer');let p=this.probe;this.probe=null;this.closeSocket(p)}
  rejectPending(reason){for(let entry of this.pending.values()){this.timers.clearTimeout(entry.timer);entry.reject(Error(reason))}this.pending.clear()}
  stop(){
    if(this.closed)return;this.closed=true;this.orderEpoch++;this.cancelPoll();this.cancelProbe();this.clearTimer('heartbeatTimer');this.clearTimer('recoveryTimer');
    let s=this.socket;this.socket=null;this.closeSocket(s);this.rejectPending('Room connection closed.');this.setMode('closed');
  }
  terminal(error){if(this.closed)return;this.stop();this.onDisconnect(error,true)}
  trySocket(){
    if(this.closed||this.probe||this.socket)return;
    let s;
    try{s=this.socketFactory(this.seat)}catch{this.socketUnavailable();return}
    this.probe=s;
    this.schedule('probeTimer',()=>this.socketFailed(s,'WebSocket handshake timed out.'),this.cfg.connectTimeout);
    s.onmessage=event=>this.receiveSocket(s,event);
    s.onerror=()=>this.socketFailed(s,'WebSocket connection interrupted.');
    s.onclose=event=>{
      if(this.closed||(s!==this.socket&&s!==this.probe))return;
      if(['Room expired','Room closed','Reconnected in another tab'].includes(event.reason)){this.terminal(Error(event.reason));return}
      this.socketFailed(s,'WebSocket connection interrupted.');
    };
  }
  socketUnavailable(){
    if(this.closed)return;
    if(this.mode!=='https'){this.setMode('https');this.failures=0;this.poll()}
    else this.scheduleRecovery();
  }
  socketFailed(s,reason){
    if(this.closed)return;
    if(s===this.probe){
      this.probe=null;this.clearTimer('probeTimer');this.closeSocket(s);this.socketUnavailable();return;
    }
    if(s!==this.socket)return;
    this.socket=null;this.orderEpoch++;this.clearTimer('heartbeatTimer');this.closeSocket(s);
    this.rejectPending('Order confirmation lost. Check the fleet state before repeating the order.');
    this.onDisconnect(Error(reason),false);this.socketUnavailable();
  }
  acceptState(state,mode,promoted=false){
    const previous=this.latestState;
    if(previous&&state.epoch&&state.epoch===previous.epoch&&Number.isInteger(state.sequence)&&state.sequence<=previous.sequence){
      // A concurrent poll can finish just before a recovery socket's first
      // frame arrives. Promote the connection, but never roll back the UI.
      if(promoted)this.onState(previous,mode);
      return previous;
    }
    this.latestState=state;this.onState(state,mode);return state;
  }
  receiveSocket(s,event){
    if(this.closed||(s!==this.socket&&s!==this.probe))return;
    let msg;try{msg=JSON.parse(event.data)}catch{return}
    if(msg?.type==='state'){
      const state=decodeRoomState(msg);
      if(!state||state.code!==this.seat.code)return;
      const promoted=s===this.probe;
      if(promoted){
        // Do not leave a working HTTPS connection until the new socket has
        // delivered a complete, authenticated battle state.
        this.probe=null;this.clearTimer('probeTimer');this.clearTimer('recoveryTimer');
        this.socket=s;this.cancelPoll();this.failures=0;this.setMode('websocket');
      }
      this.lastFrame=this.clock();const latest=this.acceptState(state,'websocket',promoted);
      if(latest.phase==='closed'){this.stop();return}
      if(this.heartbeatTimer==null)this.scheduleHeartbeat(s);
      return;
    }
    if(s!==this.socket)return;
    if(msg?.type==='pong'){this.lastFrame=this.clock();return}
    if(msg?.type==='ack'&&typeof msg.id==='string'){
      this.lastFrame=this.clock();let entry=this.pending.get(msg.id);if(!entry)return;
      this.pending.delete(msg.id);this.timers.clearTimeout(entry.timer);
      if(msg.ok===true)entry.resolve();else entry.reject(Error(msg.error||'Order rejected.'));
    }else if(msg?.type==='error')this.onOrderError(Error(msg.message||'Room error.'));
  }
  scheduleHeartbeat(s){
    this.schedule('heartbeatTimer',()=>{
      if(this.closed||this.socket!==s)return;
      if(this.clock()-this.lastFrame>=this.cfg.socketTimeout){this.socketFailed(s,'WebSocket heartbeat timed out.');return}
      try{s.send(JSON.stringify({type:'ping'}))}catch{this.socketFailed(s,'WebSocket connection interrupted.');return}
      this.scheduleHeartbeat(s);
    },this.cfg.heartbeat);
  }
  scheduleRecovery(){
    if(this.closed||this.mode!=='https'||this.probe||this.recoveryTimer!=null)return;
    this.schedule('recoveryTimer',()=>this.trySocket(),this.cfg.retrySocket);
  }
  async poll(){
    if(this.closed||this.mode!=='https'||this.pollController)return;
    const epoch=this.pollEpoch,controller=new AbortController();this.pollController=controller;
    const timeout=this.timers.setTimeout(()=>controller.abort(),this.cfg.httpTimeout);
    let delay;
    try{
      const message=await this.request('state',{code:this.seat.code,token:this.seat.token,v:2},controller.signal);
      if(this.closed||epoch!==this.pollEpoch||this.mode!=='https')return;
      const state=decodeRoomState(message);
      if(!state||state.code!==this.seat.code)throw Error('Invalid room state.');
      this.failures=0;const latest=this.acceptState(state,'https');
      if(latest.phase==='closed'){this.stop();return}
      this.scheduleRecovery();delay=latest.phase==='playing'?this.cfg.pollPlaying:this.cfg.pollLobby;
    }catch(error){
      if(this.closed||epoch!==this.pollEpoch||this.mode!=='https')return;
      if([401,403,404].includes(error?.status)){this.terminal(error);return}
      this.orderEpoch++;this.onDisconnect(error,false);this.failures++;
      if(this.failures>7){this.terminal(Error((error?.message||'Connection interrupted')+' Leave the room or refresh to retry.'));return}
      delay=Math.min(8000,500*2**(this.failures-1));
    }finally{
      this.timers.clearTimeout(timeout);if(this.pollController===controller)this.pollController=null;
      if(delay!=null&&!this.closed&&epoch===this.pollEpoch&&this.mode==='https')this.schedule('pollTimer',()=>this.poll(),delay);
    }
  }
  sendOrder(order){
    // Preserve order across HTTP and WebSocket, and never blindly replay a
    // potentially executed command after a transport failure.
    const epoch=this.orderEpoch;
    const task=this.orderQueue.then(()=>{if(epoch!==this.orderEpoch)throw Error('Connection changed before the order could be sent.');return this.sendNow(order)});
    this.orderQueue=task.catch(()=>{});return task;
  }
  async sendNow(order){
    if(this.closed)throw Error('Room connection closed.');
    const id=this.prefix+'-'+(++this.nextId);
    if(this.mode==='websocket'&&this.socket?.readyState===1){
      return new Promise((resolve,reject)=>{
        const timer=this.timers.setTimeout(()=>{this.pending.delete(id);reject(Error('Order confirmation timed out. Check the fleet state.'))},this.cfg.ackTimeout);
        this.pending.set(id,{resolve,reject,timer});
        try{this.socket.send(JSON.stringify({type:'order',id,order}))}
        catch{this.timers.clearTimeout(timer);this.pending.delete(id);reject(Error('Could not send order.'));this.socketFailed(this.socket,'WebSocket connection interrupted.')}
      });
    }
    if(this.mode!=='https')throw Error('Room disconnected. Wait to reconnect.');
    const controller=new AbortController(),timeout=this.timers.setTimeout(()=>controller.abort(),this.cfg.httpTimeout);
    try{await this.request('order',{code:this.seat.code,token:this.seat.token,id,order},controller.signal)}
    catch(error){if([401,403,404].includes(error?.status))this.terminal(error);throw error}
    finally{this.timers.clearTimeout(timeout)}
  }
}

const key=s=>s.side+':'+s.name;
const turn=(a,b)=>Math.atan2(Math.sin(b-a),Math.cos(b-a));
export class ShipInterpolator {
  constructor(){this.tracks=new Map()}
  reset(){this.tracks.clear()}
  sample(ship,now){
    const t=this.tracks.get(key(ship));if(!t)return {x:ship.x,y:ship.y,angle:ship.angle};
    const f=t.duration?Math.max(0,Math.min(1,(now-t.start)/t.duration)):1;
    return {x:t.from.x+(t.to.x-t.from.x)*f,y:t.from.y+(t.to.y-t.from.y)*f,angle:t.from.angle+turn(t.from.angle,t.to.angle)*f};
  }
  update(ships,now,{smooth=true,duration=120,canInterpolate=()=>true}={}){
    const next=new Map();
    for(const ship of ships){
      if(ship.hp<=0)continue;
      const to={x:ship.x,y:ship.y,angle:ship.angle},old=this.tracks.get(key(ship));
      const from=old?this.sample(ship,now):to;
      const close=Math.hypot(to.x-from.x,to.y-from.y)<90;
      const blend=Boolean(smooth&&old&&close&&canInterpolate(from,to));
      next.set(key(ship),{from:blend?from:to,to,start:now,duration:blend?Math.max(40,Math.min(450,duration)):0});
    }
    this.tracks=next;
  }
}
