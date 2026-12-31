// Shared fictional game rules. The multiplayer Worker owns authoritative fields.
export const minesweeper={name:'Minesweeper',abbr:'MS',hp:80,speed:54,range:65,damage:5,reload:1.2,length:14,width:5,weapon:'gun',role:'Clears hidden enemy mines; immune to mine damage'};
export function startingClass(classes,i,grand,modern){
 return modern&&i%classes.length===0&&i<(grand?18:1)?minesweeper:classes[i%classes.length];
}
export function reserveClass(classes,indices,n,j,modern){
 return modern&&(n+1)%3===0&&j===0?minesweeper:classes[indices[(n+j*3)%indices.length]];
}
export function createMineField({grand=false,modern=true,saved=null,elapsed=0}={}){
 const capacity=modern?(grand?12:3):0,refill=grand?4:1;
 let deployed=structuredClone(saved?.deployed||[]),stock=saved?.stock?.slice()||(elapsed>0?[0,0]:[capacity,capacity]),wave=saved?.wave??Math.floor(elapsed/60),launched=saved?.launched??elapsed>0;
 if(!modern){deployed=[];stock=[0,0]}
 function launch(){if(launched)return;launched=true;stock=[0,0]}
 function place(side,x,y,{width,height,safe}){
  if(!modern||![0,1].includes(side)||stock[side]<=0||!Number.isFinite(x)||!Number.isFinite(y)||x<24||x>width-24||y<24||y>height-24)return false;
  if(side===0?x>=width/2:x<=width/2)return false;
  const p={x,y};if(!safe(p)||deployed.some(m=>m.side===side&&Math.hypot(x-m.x,y-m.y)<24))return false;
  deployed.push({side,x,y});stock[side]--;return true;
 }
 function aiPlace(side,geometry,sites=[]){
  // AI uses only its own water and supply, just like a player.
  const {width,height}=geometry,local=sites.filter(b=>side?b.x>width/2:b.x<width/2);
  for(let i=0;i<300&&stock[side]>0;i++){
   const b=local.length&&i%3!==2?local[i%local.length]:null;
   const x=b?b.x+(Math.random()-.5)*150:side?width*(.53+Math.random()*.36):width*(.11+Math.random()*.36);
   const y=b?b.y+(Math.random()-.5)*150:30+Math.random()*(height-60);
   place(side,x,y,geometry);
  }
 }
 function step(elapsed,ships,onEvent){
  if(!modern)return;launch();
  while(elapsed>=60*(wave+1)){wave++;stock[0]+=refill;stock[1]+=refill;onEvent({kind:'supply'})}
  // Sweepers clear first, so escorts can protect their squadron.
  for(let i=deployed.length-1;i>=0;i--){
   const m=deployed[i],enemy=ships.filter(s=>s.side!==m.side&&s.hp>0);
   const sweeper=enemy.find(s=>s.type.abbr==='MS'&&Math.hypot(s.x-m.x,s.y-m.y)<=48);
   if(sweeper){deployed.splice(i,1);onEvent({kind:'sweep',mine:m,ship:sweeper});continue}
   const hit=enemy.find(s=>s.type.abbr!=='MS'&&Math.hypot(s.x-m.x,s.y-m.y)<=s.type.length+7);
   if(hit){hit.hp=0;hit.way=[];hit.target=null;deployed.splice(i,1);onEvent({kind:'hit',mine:m,ship:hit})}
  }
 }
 function snapshot(side){return {deployed:deployed.filter(m=>side===undefined||m.side===side).map(m=>({...m})),stock:side===undefined?stock.slice():stock.map((n,i)=>i===side?n:0),wave,launched}}
 return {place,launch,step,aiPlace,snapshot};
}
