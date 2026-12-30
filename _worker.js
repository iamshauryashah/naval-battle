import { pageAccess } from './page-access.js';
export { NavalRoom } from './naval-room.js';
const json=(data,status=200)=>Response.json(data,{status,headers:{'Cache-Control':'no-store'}});
function roomCode(){const chars='ABCDEFGHJKLMNPQRSTUVWXYZ23456789';return Array.from(crypto.getRandomValues(new Uint8Array(8)),x=>chars[x%chars.length]).join('')}
// Page access is enforced before serving the game or its static assets.
// Navigation visibility is not an authorization boundary.
export default {
  async fetch(request, env) {
    const denied = await pageAccess(request, env);
    if (denied) return denied;
    const url=new URL(request.url);
    if(url.pathname==='/api/defeat-comfort'){
      if(request.method!=='GET')return json({error:'Method not allowed'},405);
      // Only the verified session is compared, never a client-supplied email.
      // Configure the recipient as a private Worker secret, not in Git.
      const target=typeof env.DEFEAT_COMFORT_EMAIL==='string'?env.DEFEAT_COMFORT_EMAIL.trim().toLowerCase():'';
      const reply=message=>Response.json({message},{headers:{'Cache-Control':'private, no-store','Vary':'Cookie'}});
      const auth=env.AUTH_SERVICE||env.AUTH;
      if(!target||!auth||!request.headers.get('Cookie'))return reply(null);
      try{
        const response=await auth.fetch(new Request('https://auth.shauryaswebsites.com/api/me',{
          headers:{Cookie:request.headers.get('Cookie'),Accept:'application/json'},redirect:'manual'
        }));
        const user=response.ok?await response.json():null;
        if(!user?.id||typeof user.email!=='string'||user.email.trim().toLowerCase()!==target)return reply(null);
        const messages=[
          'Take a breath. One battle does not define a great captain.',
          'Even the best captains lose a battle sometimes. You can sail again whenever you feel ready.',
          'The sea will be here when you are ready. Take your time and enjoy the next adventure.',
          'A rough sea today, calmer waters tomorrow. Every battle brings a chance to learn.',
          'It is only a game. Be kind to yourself and take a moment to relax.'
        ];
        return reply(messages[crypto.getRandomValues(new Uint32Array(1))[0]%messages.length]);
      }catch{return reply(null)}
    }
    if(url.pathname.startsWith('/api/rooms/')){
      if(request.headers.get('Origin')&&request.headers.get('Origin')!==url.origin)return json({error:'Cross-origin room access denied'},403);
      if(!env.NAVAL_ROOMS)return json({error:'Multiplayer temporarily unavailable'},503);
      if(url.pathname==='/api/rooms/create'&&request.method==='POST'){
        let body;try{const raw=await request.text();if(raw.length>1024)return json({error:'Request too large'},413);body=JSON.parse(raw)}catch{return json({error:'Invalid request'},400)}
        for(let attempt=0;attempt<3;attempt++){
          const code=roomCode(),stub=env.NAVAL_ROOMS.get(env.NAVAL_ROOMS.idFromName(code));
          const result=await stub.fetch(new Request(url.origin+'/create',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({code,style:body?.style==='grand'?'grand':body?.style==='random'?'random':'themed',combatMode:body?.combatMode==='ancient'?'ancient':'modern'})}));
          if(result.status!==409)return result;
        }
        return json({error:'Could not allocate room. Try again.'},503);
      }
      // Use stable public endpoints for room operations. The room
      // code stays in the JSON body; old invite clients remain compatible.
      // Both routes pass the same page-access and origin checks above.
      // Stable WebSocket endpoint; the code and seat token travel in the
      // subprotocol header, not the URL. Every upgrade uses the same gate.
      if(url.pathname==='/api/rooms/socket'){
        if(request.headers.get('Upgrade')?.toLowerCase()!=='websocket')return json({error:'WebSocket upgrade required'},426);
        const protocols=(request.headers.get('Sec-WebSocket-Protocol')||'').split(',').map(x=>x.trim());
        const codes=protocols.filter(x=>/^room\.[A-HJ-NP-Z2-9]{8}$/.test(x));
        if(codes.length!==1||!protocols.includes('bluewater')||!protocols.includes('bluewater-v2'))return json({error:'Invalid room protocol'},400);
        const code=codes[0].slice(5),stub=env.NAVAL_ROOMS.get(env.NAVAL_ROOMS.idFromName(code));
        return stub.fetch(new Request(url.origin+'/api/rooms/'+code+'/socket',request));
      }
      const fixedAction=url.pathname.match(/^\/api\/rooms\/(join|state|order|leave)$/)?.[1];
      if(fixedAction){
        if(request.method!=='POST')return json({error:'Method not allowed'},405);
        let body;try{const raw=await request.text();if(raw.length>1024)return json({error:'Request too large'},413);body=JSON.parse(raw)}catch{return json({error:'Invalid request'},400)}
        const code=body?.code;
        if(typeof code!=='string'||!/^[A-HJ-NP-Z2-9]{8}$/.test(code))return json({error:'Enter the eight-character room code.'},400);
        const stub=env.NAVAL_ROOMS.get(env.NAVAL_ROOMS.idFromName(code));
        // Authentication and origin enforcement remain at the Worker boundary;
        // private seat tokens are checked by the room, never placed in URLs.
        return stub.fetch(new Request(url.origin+'/api/rooms/'+code+'/'+fixedAction,{method:'POST',headers:{'Content-Type':'application/json','Accept':'application/json'},body:JSON.stringify(fixedAction==='join'?{}:{token:body.token,order:body.order,id:body.id,v:body.v})}));
      }
      const match=url.pathname.match(/^\/api\/rooms\/([A-HJ-NP-Z2-9]{8})\/(join|leave|socket)$/);
      if(!match)return json({error:'Room not found'},404);
      if(match[2]==='socket'&&request.headers.get('Upgrade')?.toLowerCase()!=='websocket')return json({error:'WebSocket upgrade required'},426);
      if(match[2]!=='socket'&&request.method!=='POST')return json({error:'Method not allowed'},405);
      const stub=env.NAVAL_ROOMS.get(env.NAVAL_ROOMS.idFromName(match[1]));
      return stub.fetch(request);
    }
    return env.ASSETS.fetch(request);
  }
};
