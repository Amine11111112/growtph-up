// GROWTH UP — Mobile-Friendly Agar.io-like Game
const canvas = document.getElementById('game');
// Simple in-page error overlay helper so we can see errors on phones without DevTools
function showErrorOverlay(msg){
  try{
    let o = document.getElementById('errorOverlay');
    if(!o){
      o = document.createElement('div');
      o.id = 'errorOverlay';
      o.style.position = 'fixed';
      o.style.left = '8px'; o.style.right = '8px'; o.style.top = '8px';
      o.style.background = 'rgba(200,50,50,0.92)';
      o.style.color = 'white'; o.style.padding = '10px 12px';
      o.style.zIndex = 99999; o.style.borderRadius = '8px';
      o.style.fontFamily = 'monospace'; o.style.whiteSpace = 'pre-wrap';
      document.body.appendChild(o);
    }
    o.textContent = String(msg);
  }catch(e){ console.error('showErrorOverlay failed', e) }
}

if(!canvas){
  showErrorOverlay('Error: <canvas id="game"> not found in DOM.');
  throw new Error('Canvas element missing');
}
const ctx = canvas.getContext('2d');
if(!ctx){ showErrorOverlay('Error: Could not get 2D context from canvas.'); throw new Error('Canvas context missing'); }

// Hook global error handlers to surface runtime issues in the page
window.addEventListener('error', e=>{ showErrorOverlay(e.message + '\n' + (e.filename||'') + ':' + (e.lineno||'') ); });
window.addEventListener('unhandledrejection', e=>{ showErrorOverlay('Unhandled promise rejection: '+(e.reason && e.reason.message ? e.reason.message : String(e.reason))); });

function resizeCanvas(){
  // make the canvas fill the entire viewport
  canvas.width = window.innerWidth;
  canvas.height = window.innerHeight;
}
resizeCanvas();
window.addEventListener('resize', resizeCanvas);

const world = { width: 3000, height: 2000 };
let camera = { x: 0, y: 0 };
let zoom = 1;
let _botIdCounter = 1;

// PLAYER
const player = {
  x: world.width/2,
  y: world.height/2,
  r: 22,
  baseSpeed: 3.5,
  color: '#4ade80',
  _type: 'player'
};

// BOTS
const BOTS_COUNT = 6;
function createBot(){
  return {
    x: Math.random()*world.width,
    y: Math.random()*world.height,
    r: 14 + Math.random()*26,
    // slightly slower bots so they don't rush the player too quickly
    baseSpeed: 0.9 + Math.random()*1.2,
    color: randColor(),
    // only some bots will actively hunt the player (reduced to 25% to calm gameplay)
    aggressive: Math.random() < 0.25,
    // unique id so fragments can refer to parent
    id: _botIdCounter++,
    _type: 'bot',
    angle: Math.random()*Math.PI*2,
    changeTimer: 0,
    respawn: 0
  };
}
const bots = [];
for(let i=0;i<BOTS_COUNT;i++) bots.push(createBot());

// pellets
const pellets = [];
const PELLET_COUNT = 500;
function spawnPellet() {
  return { x: Math.random()*world.width, y: Math.random()*world.height, r: 4, color: 'white', _type: 'pellet' };
}
for(let i=0;i<PELLET_COUNT;i++) pellets.push(spawnPellet());

// fragments when the player divides
const fragments = [];

// ejected mass (player can eject to give cells)
const ejected = [];

// visual taste/particles when eating
const particles = [];

function randColor(){
  const palette = ['#f97316','#fb7185','#60a5fa','#facc15','#a78bfa','#34d399','#f0abfc'];
  return palette[Math.floor(Math.random()*palette.length)];
}

let lastAngle = 0;
let touching = false;
let gameStarted = false;
// Toggle debug target indicator lines for bots (set to true to show)
const SHOW_BOT_TARGET_INDICATOR = false;
// Detect mobile/touch devices (updated on resize)
let isMobile = ('ontouchstart' in window) || navigator.maxTouchPoints > 0 || /Mobi|Android/i.test(navigator.userAgent);
window.addEventListener('resize', ()=>{
  try{ isMobile = ('ontouchstart' in window) || navigator.maxTouchPoints > 0 || /Mobi|Android/i.test(navigator.userAgent); }catch(e){}
});

// PC mouse controls
canvas.addEventListener('mousemove', e=>{
  const rect = canvas.getBoundingClientRect();
  const worldX = (e.clientX - rect.left) / zoom + camera.x;
  const worldY = (e.clientY - rect.top) / zoom + camera.y;
  // track lastAngle regardless of start so user can aim before starting
  lastAngle = Math.atan2(worldY - player.y, worldX - player.x);
});

// TOUCH controls (mobile) - touch follow, keeps last direction when finger lifts
canvas.addEventListener('touchstart', e=>{
  e.preventDefault();
  touching = true;
  const t = e.touches[0];
  const rect = canvas.getBoundingClientRect();
  const wx = (t.clientX - rect.left) / zoom + camera.x;
  const wy = (t.clientY - rect.top) / zoom + camera.y;
  lastAngle = Math.atan2(wy - player.y, wx - player.x);
}, {passive:false});

canvas.addEventListener('touchmove', e=>{
  e.preventDefault();
  const t = e.touches[0];
  const rect = canvas.getBoundingClientRect();
  const wx = (t.clientX - rect.left) / zoom + camera.x;
  const wy = (t.clientY - rect.top) / zoom + camera.y;
  lastAngle = Math.atan2(wy - player.y, wx - player.x);
}, {passive:false});

canvas.addEventListener('touchend', e=>{
  e.preventDefault();
  touching = false;
}, {passive:false});

const resetEl = document.getElementById('resetBtn');
if(resetEl) resetEl.addEventListener('click', ()=>{
  player.x = world.width/2;
  player.y = world.height/2;
  player.r = 22;
  for(let i=0;i<bots.length;i++){
    const nb = createBot();
    bots[i].x = nb.x; bots[i].y = nb.y; bots[i].r = nb.r; bots[i].baseSpeed = nb.baseSpeed; bots[i].color = nb.color; bots[i].angle = nb.angle; bots[i].changeTimer = 0; bots[i].respawn = 0;
  }
  fragments.length = 0;
  ejected.length = 0;
  particles.length = 0;
});

// Divide, Return, Eject UI
const divideBtn = document.getElementById('divideBtn');
const returnBtn = document.getElementById('returnBtn');
const ejectBtn = document.getElementById('ejectBtn');

let returnAvailable = false;

if(divideBtn) divideBtn.addEventListener('click', ()=>{
  if(player.r < 12) return; // too small to divide
  // split into two equal-area cells and transfer control to the forward piece
  const origR = player.r;
  const newR = origR / Math.sqrt(2);
  const angle = lastAngle || 0;

  // compute forward (new controlled piece) position and back piece position
  const forwardX = player.x + Math.cos(angle)*(origR + newR + 4);
  const forwardY = player.y + Math.sin(angle)*(origR + newR + 4);

  // create back fragment representing the original cell (it will be autonomous)
  const backFrag = {
    x: player.x,
    y: player.y,
    r: newR,
    // give the back piece a small backward velocity so it keeps moving
    vx: Math.cos(angle + Math.PI) * 3,
    vy: Math.sin(angle + Math.PI) * 3,
    expire: 20,
    followTime: 8,
    _type: 'fragment',
    _owner: 'player'
  };
  fragments.push(backFrag);

  // make the player become the forward fragment (transfer control)
  player.x = forwardX + Math.cos(angle) * 2; // small extra shove
  player.y = forwardY + Math.sin(angle) * 2;
  player.r = newR;

  // disable return for 20s, then enable
  returnAvailable = false;
  if(returnBtn) returnBtn.disabled = true;
  setTimeout(()=>{ returnAvailable = true; if(returnBtn) returnBtn.disabled = false; }, 20000);
});

if(returnBtn) returnBtn.addEventListener('click', ()=>{
  if(!returnAvailable || fragments.length === 0) return;
  // merge all fragments back into player
  let area = Math.PI*player.r*player.r;
  for(const f of fragments) area += Math.PI*f.r*f.r;
  player.r = Math.sqrt(area/Math.PI);
  fragments.length = 0;
  returnAvailable = false;
  if(returnBtn) returnBtn.disabled = true;
});

if(ejectBtn) ejectBtn.addEventListener('click', ()=>{
  if(player.r <= 8) return;
  // eject a small mass (give cells)
  const angle = lastAngle || 0;
  // make ejected mass slightly larger so bots can eat them and grow
  const massR = 9;
  // remove area from player
  const area = Math.PI*player.r*player.r - Math.PI*massR*massR;
  player.r = Math.sqrt(Math.max(area/Math.PI, 6));
  // throw ejected mass further away
  ejected.push({ x: player.x + Math.cos(angle)*(player.r+massR+6), y: player.y + Math.sin(angle)*(player.r+massR+6), r: massR, vx: Math.cos(angle)*9, vy: Math.sin(angle)*9, color: '#fef3c7' });
});

function moveEntity(e, angle, speed){
  e.x += Math.cos(angle)*speed;
  e.y += Math.sin(angle)*speed;
  e.x = Math.max(e.r, Math.min(world.width - e.r, e.x));
  e.y = Math.max(e.r, Math.min(world.height - e.r, e.y));
}

function eat(big, small){
  const area = Math.PI*big.r*big.r + Math.PI*small.r*small.r;
  big.r = Math.sqrt(area/Math.PI);
  // if the eaten thing supports respawn (bots), set its respawn timer;
  // otherwise just remove it by setting radius to 0.
  if(small && Object.prototype.hasOwnProperty.call(small, 'respawn')){
    small.r = 0;
    small.respawn = 2 + Math.random()*3;
  } else {
    small.r = 0;
  }
  // spawn a small visual "taste" when something is eaten
  if(typeof spawnTaste === 'function') spawnTaste(big.x, big.y, small.color || big.color);
  // debug log
  try{
    const btype = big && big._type ? big._type : 'unknown';
    const stype = small && small._type ? small._type : 'unknown';
    console.log(`${btype} ate ${stype}`);
  }catch(e){}
}

function update(dt){
  // continuous movement (keeps last direction) only when started
  if(gameStarted){
    let slow = Math.min(player.r/200, 0.7);
    moveEntity(player, lastAngle, player.baseSpeed*(1 - slow));
    // update zoom based on player size (bigger = zoom out)
    if(isMobile){
      // mobile: keep camera closer to the controlled circle and reduce zoom-out sensitivity
      zoom = Math.max(0.7, Math.min(1.4, 1.05 - (player.r - 22) * 0.0018));
    } else {
      zoom = Math.max(0.35, Math.min(1, 1 - (player.r - 22) * 0.0025));
    }
  } else {
    // idle attract-mode zoom
    zoom = 1;
  }

  // bots AI & movement
  for(const b of bots){
    if(b.r <= 0){
      b.respawn -= dt;
      if(b.respawn <= 0){
        const nb = createBot();
        b.x = nb.x; b.y = nb.y; b.r = nb.r; b.baseSpeed = nb.baseSpeed; b.color = nb.color; b.angle = nb.angle; b.changeTimer = 0; b.respawn = 0;
      }
      continue;
    }

    const toPlayer = Math.hypot(player.x - b.x, player.y - b.y);
    let targetAngle = b.angle;

    // only aggressive bots will chase the player
    if(b.aggressive && b.r > player.r * 1.05 && toPlayer < Math.max(350, b.r * 6)){
      // Chase smaller player when nearby — use simple prediction of player's movement
      const predictDist = Math.min(300, Math.max(60, toPlayer * 0.25));
      const predictedX = player.x + Math.cos(lastAngle) * predictDist;
      const predictedY = player.y + Math.sin(lastAngle) * predictDist;
      targetAngle = Math.atan2(predictedY - b.y, predictedX - b.x);
    } else if(player.r > b.r * 1.05 && toPlayer < Math.max(400, player.r * 3)){
      // Flee from much larger player — bias away with a bit of jitter
      const angAway = Math.atan2(b.y - player.y, b.x - player.x);
      targetAngle = angAway + (Math.random() - 0.5) * 0.6;
    } else {
      // seek nearest pellet or ejected mass, prefer ejected mass if reasonably close
      let nearestPel = null, ndPel = Infinity;
      for(const p of pellets){
        const d = Math.hypot(p.x - b.x, p.y - b.y);
        if(d < ndPel){ ndPel = d; nearestPel = p; }
      }
      let nearestEject = null, ndEject = Infinity;
      for(const m of ejected){
        const d = Math.hypot(m.x - b.x, m.y - b.y);
        if(d < ndEject){ ndEject = d; nearestEject = m; }
      }
      let chosen = null;
      // prefer ejected mass if within 600px (bots will chase thrown cells)
      if(nearestEject && ndEject < 600){
        chosen = nearestEject;
        b._targetType = 'ejected';
      } else if(nearestPel){
        chosen = nearestPel;
        b._targetType = 'pellet';
      } else if(nearestEject){
        chosen = nearestEject;
        b._targetType = 'ejected';
      } else {
        b._targetType = null;
      }
      if(chosen) {
        targetAngle = Math.atan2(chosen.y - b.y, chosen.x - b.x);
        b._targetX = chosen.x; b._targetY = chosen.y;
      } else {
        b._targetX = b._targetY = undefined;
      }

      // occasional random wander
      b.changeTimer -= dt;
      if(b.changeTimer <= 0){
        b.changeTimer = 1 + Math.random()*2;
        if(Math.random() < 0.25) targetAngle = Math.random()*Math.PI*2;
      }
    }

    // smooth steering
    b.angle += (targetAngle - b.angle)*0.2;
    const speed = b.baseSpeed * (1 - Math.min(b.r/200,0.7));
    // Aggressive bots may occasionally split into a fragment and later recombine
    if(b.aggressive && b.r > 36 && Math.random() < 0.001){
      // split into two equal-area cells
      const newR = b.r / Math.sqrt(2);
      const angle = b.angle || 0;
      b.r = newR;
      const frag = {
        x: b.x + Math.cos(angle)*(b.r+newR+4),
        y: b.y + Math.sin(angle)*(b.r+newR+4),
        r: newR,
        vx: Math.cos(angle)*6,
        vy: Math.sin(angle)*6,
        expire: 20,
        _type: 'fragment',
        _owner: 'bot',
        followTime: 8,
        parentId: b.id
      };
      fragments.push(frag);
    }
    moveEntity(b, b.angle, speed);
  }

  // pellets collisions (player + bots)
  for(let i=0;i<pellets.length;i++){
    const p = pellets[i];
    if(p.r > 0){
      // player eats pellet
      if(Math.hypot(player.x-p.x, player.y-p.y) < player.r + p.r){
        eat(player, p);
        pellets[i] = spawnPellet();
        continue;
      }
      // bots eat pellet
      let eaten = false;
      for(const b of bots){
        if(b.r > 0 && Math.hypot(b.x-p.x, b.y-p.y) < b.r + p.r){
          eat(b, p);
          pellets[i] = spawnPellet();
          eaten = true;
          break;
        }
      }
      if(eaten) continue;
      // fragments can also eat pellets. If a fragment owned by player eats,
      // transfer the area to the player so other fragments stay in sync.
      for(let fi=0; fi<fragments.length; fi++){
        const f = fragments[fi];
        if(f.r > 0 && Math.hypot(f.x - p.x, f.y - p.y) < f.r + p.r){
          if(f._owner === 'player'){
            // transfer pellet to player (so other fragments benefit)
            eat(player, p);
            pellets[i] = spawnPellet();
            eaten = true;
            break;
          } else if(f._owner === 'bot'){
            // give pellet area to parent bot if present, otherwise convert fragment to bot
            const parent = bots.find(bt=>bt.id === f.parentId && bt.r>0);
            if(parent){
              eat(parent, p);
              pellets[i] = spawnPellet();
              eaten = true;
              break;
            } else {
              // no parent -> fragment becomes bot and consumes pellet
              const nb = { x: f.x, y: f.y, r: f.r, baseSpeed: 1.0 + Math.random()*1.8, color: randColor(), aggressive: Math.random() < 0.25, id: _botIdCounter++, _type: 'bot', angle: Math.random()*Math.PI*2, changeTimer:0, respawn:0 };
              bots.push(nb);
              fragments.splice(fi,1);
              eat(nb, p);
              pellets[i] = spawnPellet();
              eaten = true;
              break;
            }
          }
        }
      }
    }
  }

  // fragments movement & collisions
  for (let i = fragments.length - 1; i >= 0; i--) {
    const f = fragments[i];
    // simple physics (ensure vx/vy exist)
    f.vx = (f.vx || 0) * 0.98; f.vy = (f.vy || 0) * 0.98;
    f.x += f.vx; f.y += f.vy;

    if (f.followTime && f.followTime > 0) {
      // reduce followTime and gently pull toward the player
      f.followTime -= dt;
      const pullFactor = 0.12;
      const dx = player.x - f.x;
      const dy = player.y - f.y;
      const dist = Math.hypot(dx, dy) || 1;
      const desired = player.r + f.r + 6;
      if (dist > desired) {
        const moveAmt = Math.min((dist - desired) * pullFactor, 12) * (dt * 60);
        f.x += (dx / dist) * moveAmt;
        f.y += (dy / dist) * moveAmt;
        f.vx *= 0.92; f.vy *= 0.92;
      } else {
        const matchFactor = 0.06;
        f.x += (player.x - f.x) * matchFactor * (dt * 60);
        f.y += (player.y - f.y) * matchFactor * (dt * 60);
      }
    } else {
      // followTime expired: ensure fragment keeps moving instead of stopping
      if (f._owner === 'player') {
        const fragSpeed = Math.max(0.6, player.baseSpeed * (1 - Math.min(f.r / 200, 0.7))) * 0.45;
        moveEntity(f, lastAngle || 0, fragSpeed);
      } else if (f._owner === 'bot') {
        const parent = bots.find(bt => bt.id === f.parentId && bt.r > 0);
        if (parent) {
          const angToParent = Math.atan2(parent.y - f.y, parent.x - f.x);
          const nudgeSpeed = Math.max(0.4, parent.baseSpeed * 0.5);
          moveEntity(f, angToParent, nudgeSpeed);
        } else {
          f.x += (f.vx || 0) * 0.6;
          f.y += (f.vy || 0) * 0.6;
        }
      }

      // If velocity is nearly zero, give it a small push so it won't freeze
      const vel = Math.hypot(f.vx || 0, f.vy || 0);
      if (vel < 0.3) {
        if (f._owner === 'player') {
          const push = 2.2;
          f.vx = Math.cos(lastAngle || 0) * push;
          f.vy = Math.sin(lastAngle || 0) * push;
        } else if (f._owner === 'bot') {
          const parent = bots.find(bt => bt.id === f.parentId && bt.r > 0);
          if (parent) {
            const angToParent = Math.atan2(parent.y - f.y, parent.x - f.x);
            f.vx = Math.cos(angToParent) * 2.2;
            f.vy = Math.sin(angToParent) * 2.2;
          } else {
            const randAng = Math.random() * Math.PI * 2;
            f.vx = Math.cos(randAng) * 1.2;
            f.vy = Math.sin(randAng) * 1.2;
          }
        }
      }
    }

    // bounds
    f.x = Math.max(f.r, Math.min(world.width - f.r, f.x));
    f.y = Math.max(f.r, Math.min(world.height - f.r, f.y));
    f.expire -= dt;

    // eaten by player only (bots do not eat player's fragments)
    if (i < fragments.length) {
      const fd = Math.hypot(player.x - f.x, player.y - f.y);
      if (fd < player.r + f.r) {
        const pArea = Math.PI * player.r * player.r;
        const fArea = Math.PI * f.r * f.r;
        if (pArea >= fArea * 0.9) {
          eat(player, f);
          fragments.splice(i, 1);
          continue;
        } else {
          const ang = Math.atan2(f.y - player.y, f.x - player.x);
          moveEntity(f, ang, 4);
        }
      }
    }

    // If this fragment belongs to a bot, try to recombine it back into its parent
    if (f._owner === 'bot') {
      const parent = bots.find(bt => bt.id === f.parentId);
      if (parent && parent.r > 0) {
        const pd = Math.hypot(parent.x - f.x, parent.y - f.y);
        if (pd < parent.r + f.r + 8 || f.expire <= 0) {
          const area = Math.PI * parent.r * parent.r + Math.PI * f.r * f.r;
          parent.r = Math.sqrt(area / Math.PI);
          fragments.splice(i, 1);
          continue;
        } else {
          const angToParent = Math.atan2(parent.y - f.y, parent.x - f.x);
          const nudge = 0.5 * (dt * 60);
          f.x += Math.cos(angToParent) * nudge;
          f.y += Math.sin(angToParent) * nudge;
        }
      } else {
        const nb = { x: f.x, y: f.y, r: f.r, baseSpeed: 1.0 + Math.random() * 1.8, color: randColor(), aggressive: Math.random() < 0.25, id: _botIdCounter++, _type: 'bot', angle: Math.random() * Math.PI * 2, changeTimer: 0, respawn: 0 };
        bots.push(nb);
        fragments.splice(i, 1);
        continue;
      }
    }
  }

  // ejected mass movement & collisions
  for(let i=ejected.length-1;i>=0;i--){
    const m = ejected[i];
    m.vx *= 0.98; m.vy *= 0.98;
    m.x += m.vx; m.y += m.vy;
    m.x = Math.max(m.r, Math.min(world.width - m.r, m.x));
    m.y = Math.max(m.r, Math.min(world.height - m.r, m.y));
    // eaten by player
    if(Math.hypot(player.x-m.x, player.y-m.y) < player.r + m.r){
      eat(player, m);
      ejected.splice(i,1);
      continue;
    }
    let eaten = false;
    // bots can eat player's ejected mass to grow
    for(const b of bots){
      if(b.r > 0 && Math.hypot(b.x-m.x, b.y-m.y) < b.r + m.r){
        eat(b, m);
        ejected.splice(i,1);
        eaten = true;
        break;
      }
    }
    if(eaten) continue;
    // fragments can eat ejected mass — transfer to owner (player or parent bot)
    for(let fi=fragments.length-1; fi>=0; fi--){
      const f = fragments[fi];
      if(f.r > 0 && Math.hypot(f.x - m.x, f.y - m.y) < f.r + m.r){
        if(f._owner === 'player'){
          eat(player, m);
          ejected.splice(i,1);
          eaten = true;
          break;
        } else if(f._owner === 'bot'){
          const parent = bots.find(bt=>bt.id === f.parentId && bt.r>0);
          if(parent){
            eat(parent, m);
            ejected.splice(i,1);
            eaten = true;
            break;
          } else {
            // orphan -> convert to bot eating the mass
            const nb = { x: f.x, y: f.y, r: f.r, baseSpeed: 1.0 + Math.random()*1.8, color: randColor(), aggressive: Math.random() < 0.25, id: _botIdCounter++, _type: 'bot', angle: Math.random()*Math.PI*2, changeTimer:0, respawn:0 };
            bots.push(nb);
            fragments.splice(fi,1);
            eat(nb, m);
            ejected.splice(i,1);
            eaten = true;
            break;
          }
        }
      }
    }
  }

  // bots vs bots: they can eat each other and grow
  for(let i=0;i<bots.length;i++){
    for(let j=i+1;j<bots.length;j++){
      const a = bots[i], b = bots[j];
      if(a.r > 0 && b.r > 0){
        const d = Math.hypot(a.x - b.x, a.y - b.y);
        if(d < a.r + b.r){
          if(a.r > b.r * 1.05){
            eat(a, b);
            b.r = 0; b.respawn = 2 + Math.random()*3;
          } else if(b.r > a.r * 1.05){
            eat(b, a);
            a.r = 0; a.respawn = 2 + Math.random()*3;
          } else {
            // bounce apart
            const ang = Math.atan2(b.y - a.y, b.x - a.x);
            moveEntity(a, ang + Math.PI, 3);
            moveEntity(b, ang, 3);
          }
        }
      }
    }
  }

  // update particles
  for(let i=particles.length-1;i>=0;i--){
    const p = particles[i];
    p.life -= dt;
    p.r += dt*10;
    if(p.life <= 0) particles.splice(i,1);
  }

  // player vs bots
  for(const b of bots){
    if(b.r > 0){
      const d = Math.hypot(player.x - b.x, player.y - b.y);
      if(d < player.r + b.r){
        // determine eating by comparing areas (more reliable than radius fudge)
        const pArea = Math.PI*player.r*player.r;
        const bArea = Math.PI*b.r*b.r;
        // If player is sufficiently larger, player eats bot
        if(pArea >= bArea * 0.95){
          eat(player, b);
          b.r = 0;
          b.respawn = 2 + Math.random()*3;
        }
        // If bot is sufficiently larger, bot eats player
        else if(bArea >= pArea * 1.05){
          eat(b, player);
          player.r = 0;
        }
        else {
          // similar sizes — bounce apart
          const ang = Math.atan2(b.y - player.y, b.x - player.x);
          moveEntity(player, ang + Math.PI, 5);
          moveEntity(b, ang, 5);
        }
      }
    }
  }

  // If the player was eaten but fragments exist, promote the largest fragment
  // to be the new player so the user can continue playing the remaining piece.
  if(player.r <= 0 && fragments.length > 0){
    let idx = 0; let maxr = -Infinity;
    for(let i=0;i<fragments.length;i++){
      if(fragments[i].r > maxr){ maxr = fragments[i].r; idx = i; }
    }
    const frag = fragments.splice(idx,1)[0];
    player.x = frag.x; player.y = frag.y; player.r = frag.r;
    // clear any velocity from the fragment so control is stable
    lastAngle = 0;
  }

  // camera follow (account for zoom so player stays centered in scaled view)
  const viewHalfW = canvas.width / (2 * zoom);
  const viewHalfH = canvas.height / (2 * zoom);
  const lerp = gameStarted ? (isMobile ? 0.35 : 0.15) : 0.02;
  if(gameStarted){
    camera.x += ((player.x - viewHalfW) - camera.x) * lerp;
    camera.y += ((player.y - viewHalfH) - camera.y) * lerp;
  } else {
    // idle camera gently pans around the world center so bots are visible
    const targetX = world.width/2 - viewHalfW;
    const targetY = world.height/2 - viewHalfH;
    camera.x += (targetX - camera.x) * lerp;
    camera.y += (targetY - camera.y) * lerp;
  }
}

function draw(){
  ctx.clearRect(0,0,canvas.width,canvas.height);
  ctx.save();
  // apply zoom first, then translate world into view
  ctx.scale(zoom, zoom);
  ctx.translate(-camera.x, -camera.y);

  // pellets
  for(const p of pellets){
    ctx.fillStyle = p.color;
    ctx.beginPath();
    ctx.arc(p.x, p.y, p.r, 0, Math.PI*2);
    ctx.fill();
  }

  // bots
  for(const b of bots){
    if(b.r > 0){
      ctx.fillStyle = b.color;
      ctx.beginPath();
      ctx.arc(b.x, b.y, b.r, 0, Math.PI*2);
      ctx.fill();
      // draw a small outline/dot for aggressive bots so player can see who hunts them
      if(b.aggressive){
        ctx.strokeStyle = 'rgba(255,255,255,0.8)';
        ctx.lineWidth = Math.max(1, Math.min(3, b.r * 0.06));
        ctx.stroke();
      }
      // optionally draw a small indicator if the bot is targeting an ejected cell
      if(SHOW_BOT_TARGET_INDICATOR && b._targetType === 'ejected' && b._targetX !== undefined){
        ctx.strokeStyle = 'rgba(255,255,255,0.6)';
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(b.x, b.y);
        ctx.lineTo(b._targetX, b._targetY);
        ctx.stroke();
        ctx.beginPath();
        ctx.arc(b._targetX, b._targetY, 8, 0, Math.PI*2);
        ctx.stroke();
      }
    }
  }

  // player
  ctx.fillStyle = player.color;
  ctx.beginPath();
  ctx.arc(player.x, player.y, player.r, 0, Math.PI*2);
  ctx.fill();

  // fragments
  for(const f of fragments){
    ctx.fillStyle = '#9ca3af';
    ctx.beginPath();
    ctx.arc(f.x, f.y, f.r, 0, Math.PI*2);
    ctx.fill();
  }

  // ejected mass
  for(const m of ejected){
    ctx.fillStyle = m.color || '#fff';
    ctx.beginPath();
    ctx.arc(m.x, m.y, m.r, 0, Math.PI*2);
    ctx.fill();
  }

  // particles (taste)
  for(const p of particles){
    ctx.globalAlpha = Math.max(0, p.life/0.5);
    ctx.fillStyle = p.color || 'white';
    ctx.beginPath();
    ctx.arc(p.x, p.y, p.r, 0, Math.PI*2);
    ctx.fill();
    ctx.globalAlpha = 1;
  }

  ctx.restore();

  const alive = bots.filter(b=>b.r>0).length;
  const largestBot = Math.max(0, ...bots.map(b=>b.r));
  // Update scoreValue (top-left) if present
  const scoreEl = document.getElementById('scoreValue');
  if(scoreEl) scoreEl.textContent = 'Size: ' + Math.round(player.r);
  // Update leaderboard (top-right) if present: show top 5 by radius
  const leadersEl = document.getElementById('leaders');
  if(leadersEl){
    // include player as first entry for clarity
    const sorted = bots.slice().filter(b=>b.r>0).sort((a,b)=>b.r-a.r).slice(0,5);
    leadersEl.innerHTML = '';
    // show player at top if large enough
    leadersEl.insertAdjacentHTML('beforeend', `<li>You — ${Math.round(player.r)}</li>`);
    for(const b of sorted){
      leadersEl.insertAdjacentHTML('beforeend', `<li>Bot — ${Math.round(b.r)}</li>`);
    }
  }
}

// Debug UI: populate debug panel each frame
const debugTextEl = document.getElementById('debugText');
const debugPanel = document.getElementById('debugInfo');
const recenterBtn = document.getElementById('recenterBtn');
if(recenterBtn) recenterBtn.addEventListener('click', ()=>{
  // instantly recenter camera on player
  camera.x = player.x - canvas.width/(2*zoom);
  camera.y = player.y - canvas.height/(2*zoom);
});

function updateDebug(){
  // create a small mobile debug badge if not present so phone users can inspect runtime
  let mobileDebug = document.getElementById('mobileDebug');
  if(!mobileDebug){
    try{
      mobileDebug = document.createElement('div');
      mobileDebug.id = 'mobileDebug';
      mobileDebug.style.position = 'fixed';
      mobileDebug.style.right = '12px';
      mobileDebug.style.bottom = '12px';
      mobileDebug.style.padding = '8px 10px';
      mobileDebug.style.background = 'rgba(3,7,18,0.9)';
      mobileDebug.style.color = '#e6eef8';
      mobileDebug.style.fontSize = '12px';
      mobileDebug.style.borderRadius = '8px';
      mobileDebug.style.zIndex = 12000;
      mobileDebug.style.pointerEvents = 'none';
      document.body.appendChild(mobileDebug);
    }catch(e){}
  }
  if(mobileDebug){
    const orient = (screen && screen.orientation && screen.orientation.type) ? screen.orientation.type : (screen.orientation||'unknown');
    mobileDebug.textContent = `mobile:${isMobile} started:${gameStarted} touching:${touching} angle:${(lastAngle||0).toFixed(2)} orient:${orient}`;
  }
  if(debugTextEl) debugTextEl.innerHTML = '';
}

// Update start overlay displays while in idle (before start)
const overlayLeadersEl = document.getElementById('overlayLeaders');
const overlayScoreEl = document.getElementById('overlayScoreValue');
function updateStartOverlay(){
  if(gameStarted) return;
  if(overlayScoreEl) overlayScoreEl.textContent = 'Size: ' + Math.round(player.r);
  if(overlayLeadersEl){
    const sorted = bots.slice().filter(b=>b.r>0).sort((a,b)=>b.r-a.r).slice(0,5);
    overlayLeadersEl.innerHTML = '';
    overlayLeadersEl.insertAdjacentHTML('beforeend', `<li>You — ${Math.round(player.r)}</li>`);
    for(const b of sorted) overlayLeadersEl.insertAdjacentHTML('beforeend', `<li>Bot — ${Math.round(b.r)}</li>`);
  }
}

// Start overlay button
const startOverlay = document.getElementById('startOverlay');
const startBtn = document.getElementById('startBtn');
if(startBtn){
  const startHandler = (ev)=>{
    try{
      if(ev && typeof ev.preventDefault === 'function') ev.preventDefault();
    }catch(e){}
    // Try to lock orientation to portrait on mobile devices (must be in user gesture)
    try{
      const rn = document.getElementById('rotateNotice');
      if(window.screen && screen.orientation && typeof screen.orientation.lock === 'function'){
        screen.orientation.lock('portrait').catch(()=>{});
      } else if(typeof screen.lockOrientation === 'function'){
        try{ screen.lockOrientation('portrait'); }catch(e){}
      }
      if(rn) rn.style.display = 'none';
    }catch(e){}
    gameStarted = true;
    if(startOverlay) startOverlay.style.display = 'none';
    // recenter camera on player immediately
    camera.x = player.x - canvas.width/(2*zoom);
    camera.y = player.y - canvas.height/(2*zoom);
  };
  startBtn.addEventListener('click', startHandler);
  startBtn.addEventListener('pointerdown', startHandler);
  startBtn.addEventListener('touchstart', startHandler, {passive:false});
}

// Also allow tapping anywhere on the start overlay to begin (useful on some phones)
if(startOverlay){
  // make the whole overlay start the game on pointer/touch/click
  startOverlay.addEventListener('pointerdown', (ev)=>{
    if(!gameStarted){ ev.preventDefault && ev.preventDefault(); startBtn && startBtn.click(); }
  }, {passive:false});
  startOverlay.addEventListener('touchstart', (ev)=>{
    if(!gameStarted){ ev.preventDefault && ev.preventDefault(); startBtn && startBtn.click(); }
  }, {passive:false});
  startOverlay.addEventListener('click', (ev)=>{ if(!gameStarted){ startBtn && startBtn.click(); } });
}

// Document-level fallback: if overlay is visible and a tap/pointer happens, start the game.
// This helps in cases where some devices don't deliver events to the inner button.
const _docStartListener = (ev)=>{
  if(!gameStarted && startOverlay && startOverlay.style.display !== 'none'){
    try{ ev.preventDefault && ev.preventDefault(); }catch(e){}
    startBtn && startBtn.click();
  }
};
document.addEventListener('pointerdown', _docStartListener, {passive:false});
document.addEventListener('touchstart', _docStartListener, {passive:false});


function spawnTaste(x,y,color){
  particles.push({ x,y, r:4, life:0.5, color });
}

// Portrait button: try requestFullscreen + lock orientation
const portraitBtn = document.getElementById('portraitBtn');
if(portraitBtn){
  portraitBtn.addEventListener('click', async (ev)=>{
    try{ ev.preventDefault && ev.preventDefault(); }catch(e){}
    try{
      if(document.documentElement.requestFullscreen) await document.documentElement.requestFullscreen();
    }catch(e){}
    try{
      if(screen && screen.orientation && typeof screen.orientation.lock === 'function'){
        await screen.orientation.lock('portrait');
      }
    }catch(e){}
    const rn = document.getElementById('rotateNotice'); if(rn) rn.style.display = 'none';
  }, {passive:false});
}

// Mobile joystick handling: update lastAngle and touching when used
const mobileJoy = document.getElementById('mobileJoystick');
let _joyActive = false;
if(mobileJoy){
  const knob = mobileJoy.querySelector('.knob');
  function joyPointFromEvent(ev){
    const rect = mobileJoy.getBoundingClientRect();
    const clientX = ev.touches ? ev.touches[0].clientX : ev.clientX;
    const clientY = ev.touches ? ev.touches[0].clientY : ev.clientY;
    return { x: clientX - (rect.left + rect.width/2), y: clientY - (rect.top + rect.height/2), rect };
  }
  function updateKnob(dx,dy){
    const max = 28;
    const dist = Math.hypot(dx,dy);
    const nx = (Math.abs(dx) > 0.001) ? (dx / (dist || 1)) * Math.min(dist, max) : 0;
    const ny = (Math.abs(dy) > 0.001) ? (dy / (dist || 1)) * Math.min(dist, max) : 0;
    if(knob) knob.style.transform = `translate(${nx}px, ${ny}px)`;
  }
  mobileJoy.addEventListener('pointerdown', ev=>{ ev.preventDefault(); _joyActive = true; const p = joyPointFromEvent(ev); lastAngle = Math.atan2(p.y, p.x); touching = true; updateKnob(p.x,p.y); }, {passive:false});
  mobileJoy.addEventListener('pointermove', ev=>{ if(!_joyActive) return; ev.preventDefault(); const p = joyPointFromEvent(ev); lastAngle = Math.atan2(p.y, p.x); touching = true; updateKnob(p.x,p.y); }, {passive:false});
  document.addEventListener('pointerup', ev=>{ if(!_joyActive) return; _joyActive = false; touching = false; if(knob) knob.style.transform='translate(0,0)'; }, {passive:false});
  mobileJoy.addEventListener('touchstart', ev=>{ ev.preventDefault(); _joyActive = true; const p = joyPointFromEvent(ev); lastAngle = Math.atan2(p.y, p.x); touching = true; updateKnob(p.x,p.y); }, {passive:false});
  mobileJoy.addEventListener('touchmove', ev=>{ if(!_joyActive) return; ev.preventDefault(); const p = joyPointFromEvent(ev); lastAngle = Math.atan2(p.y, p.x); touching = true; updateKnob(p.x,p.y); }, {passive:false});
  document.addEventListener('touchend', ev=>{ if(!_joyActive) return; _joyActive = false; touching = false; if(knob) knob.style.transform='translate(0,0)'; }, {passive:false});
}

let last = performance.now();
function loop(now = performance.now()){
  const dt = (now - last)/1000;
  last = now;
  update(dt);
  draw();
  updateDebug();
  updateStartOverlay();
  requestAnimationFrame(loop);
}
loop();
