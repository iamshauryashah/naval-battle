// Cloudflare-shaped local test harness. Node's Response does not allow 101;
// emulate only that response and WebSocketPair. No production bindings used.
import {NavalRoom} from '../naval-room.js';
import worker from '../_worker.js';
import {createServer} from 'node:http';
import {createHash} from 'node:crypto';
import {readFile} from 'node:fs/promises';
const NativeResponse=globalThis.Response;
export class TestResponse extends NativeResponse{
  constructor(body,opts={}){
    super(body,opts.status===101?{...opts,status:200}:opts);
    if(opts.status===101){Object.defineProperty(this,'status',{value:101});this.webSocket=opts.webSocket}
  }
}
class Endpoint {
  readyState=0;listeners=new Map();queue=[];peer=null;wire=null;
  accept(){this.readyState=1;this.peer.readyState=1}
  addEventListener(type,fn){let l=this.listeners.get(type)||[];l.push(fn);this.listeners.set(type,l)}
  emit(type,event){for(const fn of this.listeners.get(type)||[])fn(event)}
  send(data){if(this.readyState!==1)throw Error('closed');if(this.peer.wire)this.peer.wire.send(data);else this.peer.queue.push(data)}
  close(code=1000,reason=''){if(this.readyState===3)return;this.readyState=3;this.peer.readyState=3;if(this.wire)this.wire.close(code,reason);if(this.peer.wire)this.peer.wire.close(code,reason);this.emit('close',{code,reason});this.peer.emit('close',{code,reason})}
  receive(data){this.peer.emit('message',{data})}
  take(){return this.queue.splice(0).map(JSON.parse)}
}
class Pair {
  constructor(){const a=new Endpoint(),b=new Endpoint();a.peer=b;b.peer=a;return {0:a,1:b}}
}
globalThis.Response=TestResponse;globalThis.WebSocketPair=Pair;
export function harness(){
  const rooms=new Map(),stores=new Map();let authCalls=0;
  function getRoom(code){
    if(rooms.has(code))return rooms.get(code);
    const store=stores.get(code)||new Map();stores.set(code,store);let ready=Promise.resolve(),pending=[];
    const ctx={storage:{get:async k=>structuredClone(store.get(k)),put:async(k,v)=>store.set(k,structuredClone(v)),setAlarm:async()=>{},deleteAll:async()=>store.clear(),deleteAlarm:async()=>{}},blockConcurrencyWhile:fn=>{ready=fn()},waitUntil:p=>{pending.push(p);p.catch(()=>{})}};
    const room=new NavalRoom(ctx,{});const stub={room,fetch:async req=>{await ready;return room.fetch(req)},settle:()=>Promise.allSettled(pending)};
    rooms.set(code,stub);return stub;
  }
  const env={NAVAL_ROOMS:{idFromName:code=>code,get:getRoom},AUTH_SERVICE:{fetch:async req=>{
    authCalls++;const cookie=req.headers.get('Cookie')||'';
    if(new URL(req.url).pathname==='/api/me'){
      if(cookie.includes('signedin=1'))return Response.json({id:'test-user',email:'captain@example.test'});
      if(cookie.includes('other=1'))return Response.json({id:'other-user',email:'other@example.test'});
      return Response.json(null);
    }
    return Response.json({page:'naval-battle',allowed:!cookie.includes('denied=1'),role:cookie.includes('signedin=1')?'standard':cookie.includes('denied=1')?'standard':'guest'});
  }},ASSETS:{fetch:async req=>{
    const p=new URL(req.url).pathname;const filename=p==='/'?'index.html':p.slice(1);
    if(!['index.html','room-transport.js','mine-rules.js','favicon.svg'].includes(filename))return new Response('Not found',{status:404});
    const body=await readFile(new URL('../'+filename,import.meta.url));return new Response(body,{headers:{'content-type':filename.endsWith('.js')?'text/javascript':filename.endsWith('.svg')?'image/svg+xml':'text/html; charset=utf-8'}});
  }}};
  return {rooms,stores,getRoom,env,fetch:req=>worker.fetch(req,env),get authCalls(){return authCalls},stop(){for(const {room} of rooms.values()){room.stop();for(const s of room.sockets)s?.close();room.stop()}}};
}
export function req(action,body,headers={}){
 return new Request('https://seas.example/api/rooms/'+action,{method:'POST',headers:{'Content-Type':'application/json',Origin:'https://seas.example',...headers},body:JSON.stringify(body)});
}
export function upgrade(code,token,{legacy=false,cookie='',origin='https://seas.example'}={}){
 const protocols=legacy?['bluewater',token]:['bluewater','bluewater-v2','room.'+code,token];
 return new Request('https://seas.example/api/rooms/'+(legacy?code+'/socket':'socket'),{headers:{Upgrade:'websocket','Sec-WebSocket-Protocol':protocols.join(', '),Cookie:cookie,Origin:origin}});
}
// A minimal RFC6455 relay used only to connect a real local Chromium to
// the in-memory Cloudflare pair. Server frames are unmasked; browser frames masked.
function rawFrame(op,payload){
 const data=Buffer.from(payload);let header;
 if(data.length<126)header=Buffer.from([0x80|op,data.length]);
 else if(data.length<65536){header=Buffer.alloc(4);header[0]=0x80|op;header[1]=126;header.writeUInt16BE(data.length,2)}
 else{header=Buffer.alloc(10);header[0]=0x80|op;header[1]=127;header.writeBigUInt64BE(BigInt(data.length),2)}
 return Buffer.concat([header,data]);
}
export async function browserHarness(){
 const h=harness();let blockedGuest=true;const clients=new Set(),upgrades=[];
 const server=createServer(async(incoming,outgoing)=>{
  try{
   const chunks=[];for await(const c of incoming)chunks.push(c);
   const opts={method:incoming.method,headers:incoming.headers};
   if(!['GET','HEAD'].includes(incoming.method))opts.body=Buffer.concat(chunks);
   const request=new Request('http://'+incoming.headers.host+incoming.url,opts),response=await h.fetch(request);
   outgoing.writeHead(response.status,Object.fromEntries(response.headers));outgoing.end(Buffer.from(await response.arrayBuffer()));
  }catch(e){outgoing.writeHead(500);outgoing.end(String(e.stack||e))}
 });
 server.on('upgrade',async(incoming,socket,head)=>{
  clients.add(socket);socket.once('close',()=>clients.delete(socket));
  const protocols=(incoming.headers['sec-websocket-protocol']||'').split(',').map(x=>x.trim());
  const code=protocols.find(x=>x.startsWith('room.'))?.slice(5);
  const guestToken=h.rooms.get(code)?.room.room?.tokens[1];
  const isGuest=(incoming.headers.cookie||'').includes('guest=1')||Boolean(guestToken&&protocols.includes(guestToken));upgrades.push({isGuest});
  if(blockedGuest&&isGuest){socket.end('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n');return}
  try{
   const request=new Request('http://'+incoming.headers.host+incoming.url,{headers:incoming.headers}),response=await h.fetch(request);
   if(response.status!==101){socket.end('HTTP/1.1 '+response.status+' Rejected\r\nConnection: close\r\n\r\n');return}
   const accept=createHash('sha1').update(incoming.headers['sec-websocket-key']+'258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest('base64');
   socket.write('HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: '+accept+'\r\nSec-WebSocket-Protocol: bluewater\r\n\r\n');
   const endpoint=response.webSocket;
   endpoint.wire={send:data=>socket.write(rawFrame(1,data)),close:(code,reason)=>{if(!socket.destroyed){const p=Buffer.alloc(2+Buffer.byteLength(reason));p.writeUInt16BE(code);p.write(reason,2);socket.end(rawFrame(8,p))}}};
   for(const data of endpoint.queue.splice(0))endpoint.wire.send(data);
   let buf=Buffer.alloc(0);
   function receive(chunk){
    buf=Buffer.concat([buf,chunk]);
    while(buf.length>=2){
     let len=buf[1]&127,off=2;
     if(len===126){if(buf.length<4)return;len=buf.readUInt16BE(2);off=4}
     else if(len===127){if(buf.length<10)return;len=Number(buf.readBigUInt64BE(2));off=10}
     const mask=!!(buf[1]&128);if(buf.length<off+(mask?4:0)+len)return;
     const m=mask?buf.subarray(off,off+4):null;off+=mask?4:0;
     const op=buf[0]&15,data=Buffer.from(buf.subarray(off,off+len));buf=buf.subarray(off+len);
     if(m)for(let i=0;i<data.length;i++)data[i]^=m[i%4];
     if(op===1)endpoint.receive(data.toString());else if(op===8){endpoint.close(1000,'Client closed');return}else if(op===9)socket.write(rawFrame(10,data));
    }
   }
   socket.on('data',receive);if(head.length)receive(head);
   socket.on('close',()=>endpoint.close(1000,'Client closed'));socket.on('error',()=>endpoint.close(1001,'Network error'));
  }catch(e){socket.destroy();console.error(e)}
 });
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 return {...h,url:'http://127.0.0.1:'+server.address().port,upgrades,
  unblockGuest(){blockedGuest=false},
  async close(){h.stop();for(const s of clients)s.destroy();await new Promise(r=>server.close(r))}
 };
}
