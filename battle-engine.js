import {createMineField,startingClass,reserveClass,minesweeper} from './mine-rules.js';
// Authoritative room simulation. Uses the same rules and map generators as solo play.
export function createBattle(style='themed',saved=null,previousMap=null,mode='modern'){
let W=1000,H=570;const buoys=[],waterZones=[];
const islands=[];
const modernClasses=[
 {name:'Corvette',abbr:'CVT',hp:65,speed:72,range:80,damage:8,reload:.8,length:11,width:4,weapon:'gun',role:'Fast scout and relay capturer'},
 {name:'Destroyer',abbr:'DD',hp:100,speed:57,range:115,damage:13,reload:1.3,length:15,width:5,weapon:'gun',role:'Mobile escort and all-rounder'},
 {name:'Cruiser',abbr:'CA',hp:145,speed:45,range:150,damage:19,reload:1.9,length:18,width:6,weapon:'gun',role:'Long-range fleet support'},
 {name:'Battleship',abbr:'BB',hp:220,speed:32,range:185,damage:38,reload:3.4,length:22,width:8,weapon:'gun',role:'Armored heavy hitter'},
 {name:'Submarine',abbr:'SS',hp:85,speed:47,range:100,damage:30,reload:2.7,length:16,width:5,weapon:'torpedo',role:'Close-range torpedo attacker'},
 {name:'Carrier',abbr:'CV',hp:125,speed:30,range:225,damage:22,reload:2.6,length:24,width:9,weapon:'air',role:'Long-range aircraft strikes'}
];
const ancientClasses=[
 {name:'Scout Galley',abbr:'SG',hp:65,speed:76,range:0,damage:24,reload:2.2,length:12,width:4,weapon:'ram',role:'Fast interceptor and buoy scout'},
 {name:'Bireme',abbr:'BR',hp:95,speed:66,range:0,damage:34,reload:2.5,length:15,width:5,weapon:'ram',role:'Agile flank attacker'},
 {name:'Trireme',abbr:'TR',hp:115,speed:59,range:0,damage:45,reload:2.8,length:17,width:6,weapon:'ram',role:'Versatile bronze-ram war galley'},
 {name:'Quadrireme',abbr:'QR',hp:150,speed:48,range:0,damage:59,reload:3.0,length:19,width:7,weapon:'ram',role:'Powerful heavy rammer'},
 {name:'Quinquereme',abbr:'QN',hp:185,speed:40,range:0,damage:75,reload:3.3,length:21,width:8,weapon:'ram',role:'Durable heavy battle galley'},
 {name:'Flagship Galley',abbr:'FG',hp:230,speed:32,range:0,damage:92,reload:3.6,length:22,width:9,weapon:'ram',role:'Slow, devastating impact'}
];
let classes=modernClasses;
const names=['Albatross','Mistral','Seabird','Skipper','Nautilus','Horizon'];
const rivalNames=['Cinder','Vesper','Sirocco','Ember','Shade','Tempest'];
let reinforcements=[0,0],effects=[],navNodes=[],ships=[],score=[0,0],elapsed=0,owners=[],done=false,winner=null,reason='',logs=[];
const dist=(a,b)=>Math.hypot(a.x-b.x,a.y-b.y);
function log(t){logs.unshift(t);logs.length=Math.min(logs.length,35)}
const mapLayouts=[
 {name:'Open Horizon',desc:'Open water with only two island refuges. Long-range ships have room to maneuver.',land:[[300,115,28]],relays:[[210,245],[380,420]]},
 {name:'Grand Strait',desc:'Two large islands flank the central passage, with smaller coastal islands.',land:[[500,140,57],[165,285,19]],relays:[[230,115],[330,435]]},
 {name:'Island Chain',desc:'Six islands form two staggered chains and an open channel between them.',land:[[220,120,29],[500,130,35],[780,105,25]],relays:[[180,280],[340,285]]},
 {name:'Broken Archipelago',desc:'Scattered islands create diagonal routes and multiple approaches to the center.',land:[[260,175,38],[365,435,30]],relays:[[155,400],[360,280]]},
 {name:'Crossroads',desc:'Four islands surround the central basin, opening routes around either flank.',land:[[245,285,49],[500,115,26]],relays:[[170,115],[360,430]]},
 {name:'Reef Run',desc:'Eight small islands provide abundant cover and alternate routes.',land:[[205,105,20],[395,125,23],[605,100,19],[795,135,24]],relays:[[175,285],[340,285]]}
];
let currentMap=null,mapBag=[],mapSerial=0,mapStyle='themed';

mapStyle=style==='grand'?'grand':style==='random'?'random':'themed';
const combatMode=(saved?.combatMode||mode)==='ancient'?'ancient':'modern';classes=combatMode==='ancient'?ancientClasses:modernClasses;
if(previousMap)currentMap=mapLayouts.find(m=>m.name===previousMap)||null;

const grand=()=>W===2500;
const goal=()=>grand()?2400:300;
const fleetSize=()=>grand()?24:6;
const waveSize=()=>grand()?3:1;
let mineField;
const mineGeometry=()=>({width:W,height:H,safe});
function mineEvent(e){if(e.kind==='supply'){log('Mine supplies replenished for both fleets.');return}effects.push({x:e.mine.x,y:e.mine.y,tx:e.mine.x,ty:e.mine.y,side:e.mine.side,weapon:'mine',life:.55});log(e.ship.name+(e.kind==='hit'?' · sunk by a mine':' · enemy mine cleared'));}
const pointValue=b=>b.value||1;
const siteRadius=b=>b.captureRadius||48;
const siteName=(b,i)=>b.name||'Relay '+(i+1);
function spawnPosition(side,n){
 if(!grand())return {x:side?W-30:30,y:65+(n%6)*85};
 let col=Math.floor(n/6)%4,row=n%6;
 return {x:side?W-45-col*54:45+col*54,y:180+row*210};
}
function makeShip(side,n,c,name){
 let {x,y}=spawnPosition(side,n);
 return {side,name,type:c,x,y,tx:x,ty:y,angle:side?Math.PI:0,speed:c.speed,way:[],hp:c.hp,maxHP:c.hp,target:null,attack:0,replan:0,slot:n%6};
}
function waterSpeed(s){
 let factor=1;
 for(let z of waterZones)if(dist(s,z)<z.r)factor*=z.kind==='reef'?.57:z.kind==='storm'?.72:1.28;
 return factor;
}
function generateGrandMap(){
 islands.length=0;buoys.length=0;waterZones.length=0;
 const rand=(a,b)=>a+Math.random()*(b-a);
 const pair=(arr,p)=>arr.push(p,{...p,x:W-p.x,y:H-p.y,tilt:(p.tilt||0)+Math.PI});
 const types=[['port',2,80,'Harbor'],['fort',3,70,'Citadel'],['trade',2,65,'Trade station'],['relay',1,55,'Relay'],['relay',1,55,'Relay'],['port',2,80,'Harbor'],['fort',3,70,'Citadel']];
 const coords=[[300,320],[770,260],[510,710],[970,550],[290,1110],[800,1100],[1110,120]];
 for(let i=0;i<coords.length;i++){
  let [x,y]=coords[i], [kind,value,captureRadius,label]=types[i];
  pair(buoys,{x:x+rand(-25,25),y:y+rand(-25,25),kind,value,captureRadius,name:label+' '+(i+1)+' W'});
  buoys[buoys.length-1].name=label+' '+(i+1)+' E';
 }
 buoys.push({x:W/2,y:H/2,kind:'fort',value:3,captureRadius:85,name:'Central Citadel'});
 for(let i=0;i<1600&&islands.length<18;i++){
  let p={x:rand(320,W/2-90),y:rand(115,H-115),r:rand(38,75),tilt:rand(-Math.PI,Math.PI),squish:rand(.7,.98),phase:rand(0,Math.PI*2)};
  let q={...p,x:W-p.x,y:H-p.y};
  if(dist(p,q)<radius(p)*2+35)continue;
  if([p,q].every(a=>a.y>radius(a)+28&&H-a.y>radius(a)+28&&islands.every(b=>dist(a,b)>radius(a)+radius(b)+35)&&buoys.every(b=>dist(a,b)>radius(a)+siteRadius(b)+20)))pair(islands,p);
 }
 for(let kind of ['reef','storm','current'])for(let i=0,added=0;i<500&&added<3;i++){
  let p={x:rand(330,W/2-100),y:rand(140,H-140),r:rand(68,110),kind},q={...p,x:W-p.x,y:H-p.y};
  if(dist(p,q)<p.r*2+25)continue;
  if([p,q].every(a=>islands.every(b=>dist(a,b)>radius(b)+a.r*.7)&&buoys.every(b=>dist(a,b)>siteRadius(b)+a.r)&&waterZones.every(b=>dist(a,b)>a.r+b.r+20))){pair(waterZones,p);added++}
 }
 currentMap={name:'Grand Strategy',desc:'A vast war theater with 24 ships per fleet, strategic harbors, citadels, trade stations, reefs, storms and fast currents. Hold supply routes and capture strongholds for victory.'};
 mapSerial++;buildNav();
}
function controlSites(dt){
 buoys.forEach((b,i)=>{
  let nearby=ships.filter(s=>s.hp>0&&dist(s,b)<siteRadius(b)),near=[0,1].map(side=>nearby.some(s=>s.side===side));
  let own=near[0]&&near[1]?2:near[0]?0:near[1]?1:owners[i]===2?-1:owners[i];
  if(own!==owners[i]){owners[i]=own;log(siteName(b,i)+' · '+(own===2?'contested':own===0?'Azure secured':own===1?'Ember secured':'neutral'))}
  if(own===0||own===1){score[own]+=dt*pointValue(b);if(b.kind==='port')for(let s of nearby)if(s.side===own)s.hp=Math.min(s.maxHP,s.hp+dt*4)}
 });
}

function generateUnchartedMap(){
 const rand=(a,b)=>a+Math.random()*(b-a);
 const count=2+Math.floor(Math.random()*7);
 // Place every relay and island independently. Only navigability, bounds,
 // object spacing and unobstructed home harbors constrain the layout.
 for(let retry=0;retry<80;retry++){
  islands.length=0;buoys.length=0;
  for(let attempt=0;attempt<600&&buoys.length<5;attempt++){
   let p={x:rand(105,W-105),y:rand(65,H-65)};
   if(buoys.every(b=>dist(b,p)>=105))buoys.push(p);
  }
  if(buoys.length!==5)continue;
  for(let attempt=0;attempt<1000&&islands.length<count;attempt++){
   let r=rand(18,attempt<500?53:32);
   let p={r,tilt:rand(-Math.PI,Math.PI),squish:rand(.64,.98),phase:rand(0,Math.PI*2)};
   let clearance=radius(p);
   p.x=rand(clearance+70,W-clearance-70);
   p.y=rand(clearance+29,H-clearance-29);
   if(islands.every(i=>dist(i,p)>=radius(i)+clearance+14)&&buoys.every(b=>dist(b,p)>=clearance+26))islands.push(p);
  }
  if(islands.length===count){
   currentMap={name:'Uncharted Waters',desc:'A newly generated, asymmetric battlefield. Islands and relays may favor either fleet. Adapt your strategy to the terrain.'};
   mapSerial++;buildNav();return;
  }
 }
 // A bounded fallback still generates an independent, open-water map.
 islands.length=0;buoys.length=0;
 for(let i=0;i<5;i++)buoys.push({x:rand(105+i*158,143+i*158),y:rand(65,H-65)});
 currentMap={name:'Uncharted Waters',desc:'Open ocean with independently positioned relay buoys.'};
 mapSerial++;buildNav();
}

function generateMap(){
 W=mapStyle==='grand'?2500:1000;H=mapStyle==='grand'?1425:570;waterZones.length=0;
 if(mapStyle==='grand'){generateGrandMap();return}
 if(mapStyle==='random'){generateUnchartedMap();return}
 const rand=(a,b)=>a+Math.random()*(b-a);
 if(!mapBag.length){
  mapBag=mapLayouts.map((_,i)=>i);
  for(let i=mapBag.length-1;i>0;i--){let j=Math.floor(Math.random()*(i+1));[mapBag[i],mapBag[j]]=[mapBag[j],mapBag[i]]}
  if(currentMap&&mapLayouts[mapBag[0]]===currentMap)[mapBag[0],mapBag[1]]=[mapBag[1],mapBag[0]];
 }
 currentMap=mapLayouts[mapBag.shift()];mapSerial++;
 // Opposite pairs give equivalent route lengths from each fleet.
 function build(jitter){
  islands.length=0;buoys.length=0;
  for(const [ax,ay,ar] of currentMap.land){
   let x=ax+rand(-jitter,jitter),y=ay+rand(-jitter,jitter),r=ar+rand(-jitter*.16,jitter*.16);
   let tilt=rand(-Math.PI,Math.PI),squish=rand(.69,.98),phase=rand(0,Math.PI*2);
   let p={x,y,r,tilt,squish,phase};
   islands.push(p,{...p,x:W-x,y:H-y,tilt:tilt+Math.PI});
  }
  for(const [ax,ay] of currentMap.relays){
   let x=ax+rand(-jitter,jitter),y=ay+rand(-jitter,jitter);
   buoys.push({x,y},{x:W-x,y:H-y});
  }
  buoys.push({x:W/2,y:H/2});
  return islands.every((p,i)=>p.x-radius(p)>=28&&p.x+radius(p)<=W-28&&p.y-radius(p)>=28&&p.y+radius(p)<=H-28&&islands.slice(i+1).every(q=>dist(p,q)>=radius(p)+radius(q)+12))&&
   buoys.every((p,i)=>safe(p)&&p.x>=60&&p.x<=W-60&&p.y>=60&&p.y<=H-60&&islands.every(q=>dist(p,q)>=radius(q)+24)&&buoys.slice(i+1).every(q=>dist(p,q)>=105));
 }
 let valid=false;
 for(let attempt=0;attempt<100&&!valid;attempt++)valid=build(22);
 if(!valid&&!build(0))throw Error('Invalid map layout: '+currentMap.name);
 buildNav();
}

const radius=i=>(i.r+12)*1.18+24;
function safe(p){return p.x>=24&&p.x<=W-24&&p.y>=24&&p.y<=H-24&&islands.every(i=>dist(p,i)>=radius(i))}
function clear(a,b){return islands.every(i=>{let dx=b.x-a.x,dy=b.y-a.y,t=Math.max(0,Math.min(1,((i.x-a.x)*dx+(i.y-a.y)*dy)/(dx*dx+dy*dy||1)));return Math.hypot(a.x+t*dx-i.x,a.y+t*dy-i.y)>=radius(i)})}
let navEdges=null;
function buildNav(){navNodes=[];navEdges=null;let steps=grand()?12:24;for(let i of islands){let r=(radius(i)+3)/Math.cos(Math.PI/steps);for(let k=0;k<steps;k++){let a=k*Math.PI*2/steps,p={x:i.x+Math.cos(a)*r,y:i.y+Math.sin(a)*r};if(safe(p))navNodes.push(p)}}}
function destination(p){p={x:Math.max(24,Math.min(W-24,p.x)),y:Math.max(24,Math.min(H-24,p.y))};if(safe(p))return p;let candidates=navNodes.filter(safe);return candidates.reduce((a,b)=>dist(b,p)<dist(a,p)?b:a,candidates[0])||{x:30,y:30}}
function route(start,end){
 if(clear(start,end))return [end];
 if(!navEdges){navEdges=navNodes.map(()=>[]);for(let i=0;i<navNodes.length;i++)for(let j=i+1;j<navNodes.length;j++)if(clear(navNodes[i],navNodes[j])){let d=dist(navNodes[i],navNodes[j]);navEdges[i].push([j,d]);navEdges[j].push([i,d])}}
 let n=navNodes.length,d=Array(n).fill(Infinity),prev=Array(n).fill(-1),used=new Uint8Array(n),best=Infinity,lastNode=-1;
 let endDist=navNodes.map(p=>clear(p,end)?dist(p,end):Infinity);
 for(let i=0;i<n;i++)if(clear(start,navNodes[i]))d[i]=dist(start,navNodes[i]);
 while(true){let u=-1;for(let j=0;j<n;j++)if(!used[j]&&(u<0||d[j]<d[u]))u=j;if(u<0||d[u]>=best||!Number.isFinite(d[u]))break;used[u]=1;
  if(d[u]+endDist[u]<best){best=d[u]+endDist[u];lastNode=u}
  for(let [v,cost] of navEdges[u])if(!used[v]&&d[u]+cost<d[v]){d[v]=d[u]+cost;prev[v]=u}
 }
 if(lastNode<0)return [];let path=[end];for(let u=lastNode;u>=0;u=prev[u])path.unshift(navNodes[u]);return path;
}
function course(s,b,keepTarget=false){
 if(s.hp<=0)return;
 const ram=s.type.weapon==='ram';
 if(ram&&keepTarget&&s.ramRetreat&&s.attack>0)return;
 if(!keepTarget){s.target=null;s.ramRetreat=false}
 let k=s.slot,p=destination(ram&&keepTarget?{x:b.x,y:b.y}:{x:b.x+(k%3-1)*14,y:b.y+(Math.floor(k/3)-.5)*24});
 s.tx=p.x;s.ty=p.y;s.way=route(s,p);
}
function auto(side,group=ships.filter(s=>s.side===side&&s.hp>0)){let ranked=buoys.map((b,i)=>({b,i,v:(owners[i]===side?80:0)+Math.random()*14-pointValue(b)*3})).sort((a,b)=>a.v-b.v);group.forEach((s,i)=>course(s,ranked[i%ranked.length].b))}

function lineOfFire(s,f){
 if(s.type.weapon==='air')return true;
 return islands.every(i=>{let dx=f.x-s.x,dy=f.y-s.y,t=Math.max(0,Math.min(1,((i.x-s.x)*dx+(i.y-s.y)*dy)/(dx*dx+dy*dy||1)));return Math.hypot(s.x+t*dx-i.x,s.y+t*dy-i.y)>=i.r*1.12})
}
function canFire(s,f){return f.side!==s.side&&f.hp>0&&dist(s,f)<=s.type.range&&lineOfFire(s,f)}
function move(s,dt){
 if(s.hp<=0)return;s.replan-=dt;
 let ram=s.type.weapon==='ram',sx=s.x,sy=s.y;
 if(ram&&s.ramRetreat&&s.attack<=0){s.ramRetreat=false;s.way=[];s.replan=0}
 if(s.target){
  if(s.target.hp<=0){s.target=null;if(!s.ramRetreat)s.way=[]}
  else if(ram){
   if(!s.ramRetreat&&s.replan<=0&&(dist(s.target,{x:s.tx,y:s.ty})>7||!s.way.length)){course(s,s.target,true);s.replan=.23}
  }else if(canFire(s,s.target)&&dist(s,s.target)<s.type.range*.92){s.way=[];s.tx=s.x;s.ty=s.y}
  else if(s.replan<=0&&(dist(s.target,{x:s.tx,y:s.ty})>28||!s.way.length)){course(s,s.target,true);s.replan=.4}
 }
 let velocity=ram?Math.min(s.speed,(s.ramMomentum||0)+s.speed*dt*1.5):s.speed;
 let budget=velocity*dt*waterSpeed(s);
 while(budget>0&&s.way.length){
  let p=s.way[0],l=dist(s,p);if(l<.01){s.x=p.x;s.y=p.y;s.way.shift();continue}
  let angle=Math.atan2(p.y-s.y,p.x-s.x);
  if(ram&&Math.cos(angle-s.angle)<.5){budget=Math.min(budget,s.speed*dt*.35);velocity=budget/dt}
  let step=Math.min(budget,l),nx=s.x+(p.x-s.x)*step/l,ny=s.y+(p.y-s.y)*step/l;
  if(!clear(s,{x:nx,y:ny}))break;
  s.angle=angle;s.x=nx;s.y=ny;budget-=step;if(step===l)s.way.shift();
 }
 if(ram){s.impactSpeed=Math.hypot(s.x-sx,s.y-sy)/Math.max(dt,.001);s.ramMomentum=Math.min(s.speed,s.impactSpeed)}
}
// Directional hull radius from the center along the impact direction.
function hullReach(s,angle){let a=angle-s.angle;return 1/Math.sqrt((Math.cos(a)/s.type.length)**2+(Math.sin(a)/s.type.width)**2)}
function ramCandidate(s,f){
 if(f.side===s.side||f.hp<=0||s.attack>0||!(s.impactSpeed>=s.speed*.23))return null;
 let dx=f.x-s.x,dy=f.y-s.y,d=Math.hypot(dx,dy);
 if(d<.01||d>s.type.length+f.type.length+4)return null;
 let a=Math.atan2(dy,dx),forward=Math.cos(a-s.angle);
 if(forward<.68||d>hullReach(s,a)+hullReach(f,a+Math.PI)+3||!lineOfFire(s,f))return null;
 let broadside=1-Math.abs(Math.cos(a-f.angle));
 let damage=Math.max(1,Math.round(s.type.damage*(.55+.45*Math.min(1,s.impactSpeed/s.speed))*(.85+.35*broadside)*forward));
 return {f,damage,d,a};
}
function backOff(s,hit){
 let distance=82+s.type.length*.4;
 let away=hit.a+Math.PI,chosen=null;
 // Prefer retreating straight away. Try alternate escape angles near an island.
 for(let delta of [0,.52,-.52,1.0,-1.0,1.57,-1.57]){
  let a=away+delta,p={x:Math.max(24,Math.min(W-24,s.x+Math.cos(a)*distance)),y:Math.max(24,Math.min(H-24,s.y+Math.sin(a)*distance))};
  if(safe(p)&&dist(p,hit.f)>dist(s,hit.f)+25&&clear(s,p)){chosen=p;break}
 }
 if(!chosen){
  let candidates=navNodes.filter(p=>dist(p,s)<170&&dist(p,hit.f)>dist(s,hit.f)+30).sort((a,b)=>dist(s,a)-dist(s,b));
  chosen=candidates[0]||null;
 }
 s.ramRetreat=true;s.ramMomentum=0;s.impactSpeed=0;s.replan=0;s.way=chosen?route(s,chosen):[];
 s.tx=chosen?chosen.x:s.x;s.ty=chosen?chosen.y:s.y;
}
function combat(dt){
 effects.forEach(e=>e.life-=dt);effects=effects.filter(e=>e.life>0);
 let damage=new Map(),impacts=[];
 for(let s of ships){
  if(s.hp<=0)continue;s.attack-=dt;
  if(s.type.weapon==='ram'){
   let hits=ships.map(f=>ramCandidate(s,f)).filter(Boolean).sort((a,b)=>a.d-b.d);
   let hit=hits.find(h=>h.f===s.target)||hits[0];if(hit){
    s.attack=s.type.reload;damage.set(hit.f,(damage.get(hit.f)||0)+hit.damage);
    impacts.push({s,hit});effects.push({x:s.x,y:s.y,tx:hit.f.x,ty:hit.f.y,side:s.side,weapon:'ram',life:.55});
    log(s.name+' rammed '+hit.f.name+' · −'+hit.damage+' hull');
   }continue
  }
  let foes=ships.filter(f=>canFire(s,f)).sort((a,b)=>dist(s,a)-dist(s,b));
  let f=foes.includes(s.target)?s.target:foes[0];
  if(f&&s.attack<=0){s.attack=s.type.reload;damage.set(f,(damage.get(f)||0)+s.type.damage);effects.push({x:s.x,y:s.y,tx:f.x,ty:f.y,side:s.side,weapon:s.type.weapon,life:.55})}
 }
 for(let [s,d] of damage){s.hp=Math.max(0,s.hp-d);if(!s.hp){s.way=[];s.target=null;log(s.name+' · sunk')}}
 for(let {s,hit} of impacts)if(s.hp>0)backOff(s,hit);
}

const WAVE_SECONDS=20,MAX_WAVES=12,reserveClasses=[1,0,2,1,3,4,0,5,2,1,0,3];
const reserveNames=[['Swift','Tern','Mariner','Pelican','Titan','Nereid','Gull','Atlas','Coral','Falcon','Petrel','Beacon'],['Ash','Flare','Solstice','Blaze','Cobalt','Abyss','Sparks','Nova','Emberlight','Vulcan','Dusk','Comet']];
function checkReinforcements(){
 for(let side=0;side<2;side++){
  while(reinforcements[side]<MAX_WAVES&&elapsed>=WAVE_SECONDS*(reinforcements[side]+1)){
   let n=reinforcements[side]++;
   for(let j=0;j<waveSize();j++){
    let c=reserveClass(classes,reserveClasses,n,j,combatMode==='modern'),idx=n*waveSize()+j;
    let name=reserveNames[side][n]+(grand()?'-'+(j+1):''),ship=makeShip(side,grand()?idx%24:n,c,name);
    ships.push(ship);log((side?'Ember':'Azure')+' reinforcement arrived · '+ship.name+' ('+c.name+')');
    
   }
  }
 }
}

function step(dt){
 if(done)return;
 elapsed+=dt;ships.forEach(s=>move(s,dt));combat(dt);mineField.step(elapsed,ships,mineEvent);
 controlSites(dt);checkReinforcements();
 let alive=[0,1].map(side=>ships.filter(s=>s.side===side&&s.hp>0).length);
 if(alive.some(n=>!n)||score.some(s=>s>=goal())){
  let eliminated=alive.some(n=>!n),a=eliminated?alive[0]:score[0],b=eliminated?alive[1]:score[1];
  done=true;winner=a===b?-1:a>b?0:1;reason=eliminated?'Fleet elimination':'Control points';log(winner<0?'Draw at sea':(winner===0?'Azure':'Ember')+' wins');
 }
}
function command(side,msg){
 if(done||!(side===0||side===1)||!msg||typeof msg!=='object')return false;
 if(msg.type==='mine')return mineField.place(side,msg.x,msg.y,mineGeometry());
 let group;
 if(msg.members!==undefined){
  if(!Array.isArray(msg.members)||!msg.members.length||msg.members.length>60||new Set(msg.members).size!==msg.members.length||msg.members.some(i=>!Number.isInteger(i)||i<0||i>=ships.length||ships[i].side!==side))return false;
  group=msg.members.map(i=>ships[i]).filter(s=>s.hp>0);
 }else if(msg.ship===-1||msg.type==='auto'&&msg.ship===undefined){
  group=ships.filter(s=>s.side===side&&s.hp>0);
 }else if(Number.isInteger(msg.ship)&&msg.ship>=0){
  group=[ships[msg.ship]].filter(s=>s&&s.side===side&&s.hp>0);
 }else return false;
 if(!group.length)return false;
 if(msg.type==='auto'){auto(side,group);return true}
 if(msg.type==='move'&&Number.isFinite(msg.x)&&Number.isFinite(msg.y)&&msg.x>=0&&msg.x<=W&&msg.y>=0&&msg.y<=H){for(let s of group)course(s,{x:msg.x,y:msg.y});return true}
 if(msg.type==='pursue'&&Number.isInteger(msg.target)){
  let foe=ships[msg.target];if(!foe||foe.side===side||foe.hp<=0)return false;
  for(let s of group){course(s,foe,true);s.target=foe}return true
 }return false
}
function forfeit(side){if(!done){done=true;winner=1-side;reason='Opponent left the room';log((side===0?'Azure':'Ember')+' left the room')}}
function snapshot(side){return {mineField:mineField.snapshot(side),combatMode,width:W,height:H,waterZones,map:currentMap,islands,buoys,owners,ships:ships.map(({target,...s})=>({...s,targetIndex:target?ships.indexOf(target):-1})),score,elapsed,reinforcements,effects,done,winner,reason,logs}}
if(saved){
 W=saved.width||1000;H=saved.height||570;waterZones.push(...(saved.waterZones||[]));islands.push(...saved.islands);buoys.push(...saved.buoys);currentMap=saved.map;owners=saved.owners;score=saved.score;elapsed=saved.elapsed;reinforcements=saved.reinforcements;effects=saved.effects;done=saved.done;winner=saved.winner;reason=saved.reason;logs=saved.logs;ships=saved.ships.map(({targetIndex,...s})=>({...s,target:null}));saved.ships.forEach((s,i)=>{ships[i].target=ships[s.targetIndex]||null});buildNav();
}else{
 generateMap();owners=buoys.map(()=>-1);
 for(let side=0;side<2;side++)for(let i=0;i<fleetSize();i++){let c=startingClass(classes,i,grand(),combatMode==='modern'),name=(side?rivalNames:names)[i%classes.length]+(grand()?'-'+(Math.floor(i/classes.length)+1):'');ships.push(makeShip(side,i,c,name))}
 log('Both fleets ready.');
}
mineField=createMineField({grand:grand(),modern:combatMode==='modern',saved:saved?.mineField,elapsed});
return {step,command,snapshot,forfeit,launchMines:()=>mineField.launch(),get done(){return done}};
}
