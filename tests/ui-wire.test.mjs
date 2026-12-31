// Exercise the actual inline game, networking module, local HTTP server and
// real native WebSocket protocol. DOM/canvas are simulated here, not a browser.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {RoomTransport,ShipInterpolator} from '../room-transport.js';
import {createMineField,startingClass,reserveClass,minesweeper} from '../mine-rules.js';
import {browserHarness} from './harness.mjs';
class FastTransport extends RoomTransport{
 constructor(options){super({...options,config:{connectTimeout:500,heartbeat:100,socketTimeout:600,retrySocket:700,pollPlaying:90,pollLobby:100,httpTimeout:2000,ackTimeout:1500}})}
}
const script=(await readFile(new URL('../index.html',import.meta.url),'utf8')).split('<script type="module">')[1].split('</script>')[0].replace(/^import .*;$/gm,'');
const noop=()=>{};
function client(h,guest){
 const els={},events={},store={};
 const ctx=new Proxy({createLinearGradient(){return {addColorStop:noop}}},{get(t,k){return k in t?t[k]:noop},set(t,k,v){t[k]=v;return true}});
 function el(){
  let e={children:[],dataset:{},style:{setProperty:noop},value:'',hidden:false,disabled:false,width:1200,height:684,_text:'',_html:'',
   append(...children){this.children.push(...children)},prepend(x){this.children.unshift(x)},addEventListener:noop,setAttribute:noop,
   getBoundingClientRect(){return {width:1200,height:684,left:0,top:0}},getContext(){return ctx}};
  Object.defineProperties(e,{textContent:{get(){return this._text},set(v){this._text=String(v);this.children=[]}},innerHTML:{get(){return this._html},set(v){this._html=v;this.children=[]}},lastChild:{get(){return {remove:()=>e.children.pop()}}}});
  return e;
 }
 const document={getElementById:id=>els[id]??=el(),createElement:el,addEventListener:(k,fn)=>events[k]=fn};
 const sessionStorage={getItem:k=>store[k]||null,setItem:(k,v)=>store[k]=v,removeItem:k=>delete store[k]};
 const localStorage={getItem:()=>null,setItem:noop};
 const fetcher=(url,opt)=>fetch(h.url+url,{...opt,headers:{...opt.headers,Origin:h.url,Cookie:guest?'guest=1':'signedin=1'}});
 const wrapped=new Function('RoomTransport','ShipInterpolator','createMineField','startingClass','reserveClass','minesweeper','document','localStorage','sessionStorage','location','ResizeObserver','requestAnimationFrame','devicePixelRatio','fetch','history','navigator','events',script+`
 return {get roomSeat(){return roomSeat},get roomState(){return roomState},get ships(){return ships},get transport(){return roomTransport},get squad(){return selectedSquad},get mode(){return combatMode},get grand(){return grand()},get group(){return commandGroup()},createOrJoin,leaveRoom,chooseSquad,updateUI,draw,mapClick,groupOf,shipColor,teamColor,squadColor,originalSquadWeights,syncSquads,
 setMap(v){$('mapStyle').value=v;$('mapStyle').onchange()},setCombat(v){$('combatMode').value=v;$('combatMode').onchange()},setSquads(v){$('squadCount').value=String(v);$('squadCount').onchange()},key(k){events.keydown({key:k,target:{closest:()=>null},preventDefault(){}})}};
 `);
 const app=wrapped(FastTransport,ShipInterpolator,createMineField,startingClass,reserveClass,minesweeper,document,localStorage,sessionStorage,new URL(h.url),class{observe(){}},noop,1,fetcher,{replaceState:noop},{clipboard:{}},events);
 return {app,els,stop(){app.transport?.stop()}};
}
async function until(fn,description,timeout=7000){const end=Date.now()+timeout;while(Date.now()<end){if(fn())return;await new Promise(r=>setTimeout(r,30))}throw Error('Timed out: '+description)}
test('Actual local HTTP and native WebSocket wire with game UI logic: guest fallback, recovery, orders, leave', {timeout:15000}, async t=>{
 const h=await browserHarness(),host=client(h,false),guest=client(h,true);h.env.DEFEAT_COMFORT_EMAIL='captain@example.test';t.after(async()=>{host.stop();guest.stop();await h.close()});
 host.app.setMap('grand');assert.equal(host.app.ships.length,48);
 host.app.setSquads(9);assert.equal(new Set(host.app.ships.slice(0,24).map(host.app.shipColor)).size,9);
 const palette=side=>Array.from({length:9},(_,i)=>host.app.squadColor(i+1,side));
 const hue=hex=>{const [r,g,b]=hex.slice(1).match(/../g).map(v=>parseInt(v,16)/255);const max=Math.max(r,g,b),min=Math.min(r,g,b),d=max-min;return ((max===r?(g-b)/d:max===g?(b-r)/d+2:(r-g)/d+4)*60+360)%360};
 assert.equal(new Set([...palette(0),...palette(1)]).size,18);
 assert.ok(palette(0).every(c=>hue(c)>=140&&hue(c)<=245),'Azure stays cool');
 assert.ok(palette(1).every(c=>hue(c)<=60||hue(c)>=320),'Ember stays warm');
 assert.ok(!palette(0).includes(host.app.teamColor({side:1})));
 assert.ok(!palette(1).includes(host.app.teamColor({side:0})));

 host.app.setSquads(4);assert.deepEqual(host.app.originalSquadWeights(),[6,6,6,6]);assert.equal(new Set(host.app.ships.slice(0,24).map(host.app.shipColor)).size,4);assert.ok(host.app.ships.slice(24).every(s=>host.app.shipColor(s)===host.app.teamColor(s)));
 await host.app.createOrJoin(true);await until(()=>host.app.transport.mode==='websocket'&&host.app.roomState,'host socket');
 guest.els.roomCode.value=host.app.roomSeat.code;await guest.app.createOrJoin(false);
 await until(()=>guest.app.transport.mode==='https'&&guest.app.roomState?.online.every(Boolean)&&host.app.roomState?.online.every(Boolean),'mixed lobby');
 assert.equal(guest.app.grand,true);assert.equal(guest.app.ships.length,48);
 host.els.minePlace.onclick();assert.equal(host.els.overlay.hidden,true);
 host.app.mapClick({clientX:100/2500*1200,clientY:100/host.app.roomState.battle.height*684});
 await until(()=>host.app.roomState.battle.mineField.deployed.length===1,'host mine on map');
 host.els.minePlace.onclick();assert.equal(host.els.overlay.hidden,false);
 guest.els.minePlace.onclick();guest.app.mapClick({clientX:2400/2500*1200,clientY:100/guest.app.roomState.battle.height*684});
 await until(()=>guest.app.roomState.battle.mineField.deployed.length===1,'guest mine via HTTPS');
 assert.equal(guest.app.roomState.battle.mineField.deployed[0].side,1);
 guest.els.minePlace.onclick();
 guest.app.setSquads(9);assert.equal(new Set(guest.app.ships.filter(s=>s.side===1).map(guest.app.shipColor)).size,9);
 assert.ok(guest.app.ships.every(s=>s.side===1?palette(1).includes(guest.app.shipColor(s)):guest.app.shipColor(s)===guest.app.teamColor(s)));
 guest.app.setSquads(5);const assignment=guest.els.squadAssignments.children[0].children[1];assignment.value='5';assignment.onchange();
 host.els.begin.onclick();await until(()=>guest.app.roomState?.phase==='playing'&&host.app.roomState?.phase==='playing','battle starts');
 guest.app.chooseSquad(5);guest.els.auto.onclick();await until(()=>guest.els.order.textContent.includes('Squadron 5 assigned'),'HTTP order acknowledged');
 host.els.auto.onclick();await until(()=>host.els.order.textContent.includes('Fleet assigned'),'WS order acknowledged');
 const room=h.getRoom(host.app.roomSeat.code).room;assert.ok(room.battle.snapshot().ships.slice(24).some(s=>s.way.length));
 guest.els.pause.onclick();await until(()=>host.app.roomState?.paused&&guest.app.roomState?.paused,'shared pause');
 assert.equal(host.els.auto.disabled,true);assert.equal(guest.els.pursue.disabled,true);assert.equal(host.els.overlay.hidden,false);
 const elapsed=guest.app.roomState.battle.elapsed;await new Promise(r=>setTimeout(r,230));assert.equal(guest.app.roomState.battle.elapsed,elapsed);
 guest.els.begin.onclick();await until(()=>host.app.roomState?.resumeVotes?.[1]&&guest.els.pause.disabled,'guest ready');
 assert.equal(host.app.roomState.paused,true);host.els.pause.onclick();await until(()=>!host.app.roomState.paused&&!guest.app.roomState.paused,'both resume');
 assert.equal(host.els.overlay.hidden,true);assert.equal(guest.els.auto.disabled,false);
 assert.equal(new Set(guest.app.ships.filter(s=>s.side===1).map(guest.app.shipColor)).size,5);
 h.unblockGuest();await until(()=>guest.app.transport.mode==='websocket','guest WebSocket recovery');
 assert.equal(guest.app.roomSeat.code,host.app.roomSeat.code);assert.equal(guest.app.roomState.phase,'playing');
 guest.app.key('5');assert.equal(guest.app.squad,5);guest.app.draw();
 room.sockets[1].close(1001,'Simulated link loss');await until(()=>guest.app.transport.mode==='https'&&guest.app.roomState?.phase==='playing','fallback after live socket loss');
 room.battle.forfeit(0);room.lastTick=Date.now()-100;room.advance();
 await until(()=>host.app.roomState?.phase==='finished'&&guest.app.roomState?.phase==='finished','match finishes');
 await until(()=>!host.els.defeatComfort.hidden&&host.els.defeatComfort.textContent,'eligible losing player gets encouragement');
 assert.equal(guest.els.defeatComfort.hidden,true);assert.equal(guest.els.headline.textContent,'Victory at sea!');
 host.els.begin.onclick();await until(()=>host.app.roomState?.phase==='lobby'&&guest.app.roomState?.phase==='lobby','rematch returns to planning');host.els.begin.onclick();await until(()=>host.app.roomState?.phase==='playing'&&guest.app.roomState?.phase==='playing','rematch starts');
 assert.equal(host.els.defeatComfort.hidden,true);
 await guest.app.leaveRoom();await until(()=>host.app.roomState?.phase==='closed','room closure');await host.app.leaveRoom();
 host.app.setMap('themed');host.app.setCombat('ancient');assert.equal(host.app.ships.length,12);assert.equal(host.app.mode,'ancient');host.els.begin.onclick();assert.equal(host.els.overlay.hidden,true);
});
