import test from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {existsSync} from 'node:fs';
import {browserHarness} from './harness.mjs';
const require=createRequire(import.meta.url);
let chromium;try{({chromium}=require('playwright'))}catch{}
const browserPath=process.env.CHROMIUM_PATH||chromium?.executablePath();
const canLaunch=Boolean(chromium&&browserPath&&existsSync(browserPath));
const waitText=(page,id,text,timeout=10000)=>page.waitForFunction(({id,text})=>document.getElementById(id)?.textContent.includes(text),{id,text},{timeout});
test('Real Chromium: Grand Strategy mixed transport, fallback recovery, squadron controls and solo reset', {timeout:55000,skip:canLaunch?false:'Playwright/Chromium is not installed in this execution environment'}, async t=>{
 const h=await browserHarness();t.after(()=>h.close());
 const browser=await chromium.launch({headless:true,executablePath:browserPath,args:['--no-sandbox']});t.after(()=>browser.close());
 const hostContext=await browser.newContext(),guestContext=await browser.newContext();
 await hostContext.addCookies([{name:'signedin',value:'1',url:h.url}]);await guestContext.addCookies([{name:'guest',value:'1',url:h.url}]);
 for(const context of [hostContext,guestContext])await context.route('**/*',route=>route.request().url().startsWith(h.url)?route.continue():route.abort());
 const host=await hostContext.newPage(),guest=await guestContext.newPage(),errors=[];
 for(const page of [host,guest])page.on('pageerror',e=>errors.push(e.message));
 await Promise.all([host.goto(h.url,{waitUntil:'domcontentloaded'}),guest.goto(h.url,{waitUntil:'domcontentloaded'})]);
 await host.locator('#mapStyle').selectOption('grand');await waitText(host,'mapName','Grand Strategy');
 await host.locator('#squadCount').selectOption('4');assert.ok((await host.locator('#squadButtons').innerText()).includes('25% reserves'));
 await host.locator('#roomCreate').click();await waitText(host,'roomTransportLabel','WebSocket');
 const code=(await host.locator('#roomLabel').innerText()).split(' · ')[0];assert.match(code,/^[A-HJ-NP-Z2-9]{8}$/);
 await guest.locator('#roomCode').fill(code);await guest.locator('#roomJoinButton').click();
 await waitText(guest,'roomTransportLabel','HTTPS');await waitText(guest,'roomStatus','Both fleets are ready');await waitText(host,'roomStatus','Both fleets are ready');
 assert.ok((await guest.locator('#mapName').innerText()).includes('Grand Strategy'));assert.equal(await guest.locator('#ships button').count(),24);
 await guest.locator('#squadCount').selectOption('5');await guest.locator('#squadAssignments select').first().selectOption('5');await host.locator('#begin').click();
 await waitText(guest,'roomStatus','Live multiplayer');await waitText(host,'roomStatus','Live multiplayer');
 await guest.locator('#squadButtons button').last().click();await guest.locator('#auto').click();await waitText(guest,'order','Squadron 5 assigned');
 const room=h.getRoom(code).room;assert.ok(room.battle.snapshot().ships.slice(24).some(s=>s.way.length));
 await host.locator('#auto').click();await waitText(host,'order','Fleet assigned');assert.ok(room.battle.snapshot().ships.slice(0,24).some(s=>s.way.length));
 // The guest can reconnect to a socket while the match continues on HTTPS.
 const before=room.battle.snapshot().elapsed;h.unblockGuest();await waitText(guest,'roomTransportLabel','WebSocket',30000);
 assert.equal(room.room.phase,'playing');assert.ok(room.battle.snapshot().elapsed>before);assert.equal((await guest.locator('#roomLabel').innerText()).split(' · ')[0],code);
 await guest.keyboard.press('5');await waitText(guest,'squadStatus','Squadron 5');await guest.locator('#auto').click();await waitText(guest,'order','Squadron 5 assigned');
 // Break an established socket and verify a safe return to polling.
 room.sockets[1].close(1001,'Test interruption');await waitText(guest,'roomTransportLabel','HTTPS');await waitText(guest,'roomStatus','Live multiplayer');
 await guest.locator('#roomLeave').click();await waitText(guest,'roomStatus','Create a room');await waitText(host,'roomStatus','Room closed');
 await host.locator('#roomLeave').click();await waitText(host,'roomStatus','Create a room');
 await host.locator('#mapStyle').selectOption('themed');await host.locator('#combatMode').selectOption('ancient');assert.equal(await host.locator('#ships button').count(),6);
 await host.locator('#begin').click();assert.equal(await host.locator('#overlay').isVisible(),false);await host.locator('#auto').click();assert.deepEqual(errors,[]);
 console.log('Browser verified: native WebSocket host, blocked guest HTTPS, live recovery, live failure fallback, commands, squadron keys, room closure, solo Ancient mode.');
});
