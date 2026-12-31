import test from 'node:test';
import assert from 'node:assert/strict';
import {createMineField,minesweeper} from '../mine-rules.js';
import {createBattle} from '../battle-engine.js';
const geometry={width:1000,height:570,safe:p=>p.x!==300};
const ship=(side,x,y,type={abbr:'BB',length:22})=>({side,x,y,type,hp:220,way:[{x:0,y:0}],target:{}});
test('Normal mines have three pregame placements per side, legal own waters only, and one reserve every 60 seconds',()=>{
 const f=createMineField();
 assert.deepEqual(f.snapshot().stock,[3,3]);
 for(const [x,y] of [[600,100],[300,100],[0,100],[150,NaN]])assert.equal(f.place(0,x,y,geometry),false);
 assert.equal(f.place(0,100,100,geometry),true);
 assert.equal(f.place(0,101,100,geometry),false);
 assert.equal(f.place(0,150,100,geometry),true);
 assert.equal(f.place(0,200,100,geometry),true);
 assert.equal(f.place(0,250,100,geometry),false);
 assert.equal(f.place(1,800,100,geometry),true);
 f.launch();assert.deepEqual(f.snapshot().stock,[0,0]);
 f.step(59.99,[],()=>{});assert.deepEqual(f.snapshot().stock,[0,0]);
 f.step(60,[],()=>{});assert.deepEqual(f.snapshot().stock,[1,1]);
 f.step(60,[],()=>{});assert.deepEqual(f.snapshot().stock,[1,1]);
 assert.equal(f.place(1,850,100,geometry),true);
 f.step(120,[],()=>{});assert.deepEqual(f.snapshot().stock,[2,1]);
 assert.deepEqual(createMineField({saved:f.snapshot()}).snapshot(),f.snapshot());
});
test('Mines sink any enemy ship once, do not hurt friends, and sweepers safely clear them before other ships are hit',()=>{
 const f=createMineField();f.place(0,100,100,geometry);f.place(0,200,200,geometry);f.place(0,400,300,geometry);
 const friendly=ship(0,100,100),enemy=ship(1,100,100),other=ship(1,100,100),escort=ship(1,200,200),sweep=ship(1,235,200,minesweeper);
 const events=[];f.step(1,[friendly,enemy,other,escort,sweep],e=>events.push(e.kind));
 assert.equal(enemy.hp,0);assert.deepEqual(enemy.way,[]);assert.equal(enemy.target,null);
 for(const s of [friendly,other,escort,sweep])assert.equal(s.hp,220);
 assert.deepEqual(events,['sweep','hit']);assert.equal(f.snapshot().deployed.length,1);
 f.step(2,[other],()=>{});assert.equal(other.hp,220);
});
test('Grand Strategy twelve initial mines, four per minute, three starting minesweepers, and ancient mode has none',()=>{
 const field=createMineField({grand:true});assert.deepEqual(field.snapshot().stock,[12,12]);field.launch();field.step(60,[],()=>{});assert.deepEqual(field.snapshot().stock,[4,4]);
 for(const [style,n] of [['themed',1],['random',1],['grand',3]]){
  const b=createBattle(style);assert.equal(b.snapshot().ships.filter(s=>s.side===0&&s.type.abbr==='MS').length,n);
  const initial=b.snapshot();const restored=createBattle(style,{...initial,elapsed:59.99,reinforcements:[2,2],mineField:{...initial.mineField,launched:true,stock:[0,0]}});restored.step(.02);
  assert.equal(restored.snapshot().ships.filter(s=>s.side===0&&s.type.abbr==='MS').length,n+1);
  assert.equal(restored.snapshot().mineField.stock[0],style==='grand'?4:1);
 }
 const ancient=createBattle('grand',null,null,'ancient');assert.deepEqual(ancient.snapshot().mineField.stock,[0,0]);assert.equal(ancient.command(0,{type:'mine',x:100,y:100}),false);assert.ok(ancient.snapshot().ships.every(s=>s.type.abbr!=='MS'));
});
