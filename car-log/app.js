// ---- Settings -------------------------------------------------------------
var DATA_URL   = 'https://ruthbloch.app.n8n.cloud/webhook/car-log-data';   // GET ?home=X -> {vehicles, staff, yps}
var SUBMIT_URL = 'https://ruthbloch.app.n8n.cloud/webhook/car-log-submit'; // POST one sign-out
var CHECKIN_URL = 'https://ruthbloch.app.n8n.cloud/webhook/car-log-checkin'; // POST {id, home} = "I'm back"
var FLEET_URL  = 'https://ruthbloch.app.n8n.cloud/webhook/fleet-data';     // fallback for the car list
var HOMES = ['Aurora','Cygnus','Leo','Lynx','Lyra','Orion'];
var NO_YP = 'No YP - errand';
var OTHER = '__other__';
var DONE_SECONDS = 4;
var VERSION = 'v0.7';

// ---- Helpers --------------------------------------------------------------
function el(id){ return document.getElementById(id); }
function esc(s){ return String(s==null?'':s).replace(/[&<>"]/g,function(c){return {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c];}); }
function store(k,v){ try{ if(v===undefined) return localStorage.getItem(k); if(v===null) localStorage.removeItem(k); else localStorage.setItem(k,v); }catch(e){ return null; } }
function show(id){ ['s0','s1','s2','s3'].forEach(function(s){ el(s).classList.toggle('on', s===id); }); window.scrollTo(0,0); }
function uid(){ return 'cl-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2,8); }
function fmtWhen(iso){ var d=new Date(iso); return d.toLocaleDateString('en-GB',{weekday:'short',day:'numeric',month:'short'}) + ' at ' + d.toLocaleTimeString('en-GB',{hour:'2-digit',minute:'2-digit'}); }
var COLOURS = { white:'#fff', silver:'#c0c4c8', grey:'#808890', gray:'#808890', black:'#111', red:'#d22', blue:'#2563eb', yellow:'#facc15', green:'#16a34a', orange:'#f97316', brown:'#7c4a1e' };
function colourDot(c){ var k=String(c||'').toLowerCase(); for(var n in COLOURS){ if(k.indexOf(n)>=0) return '<span class="dot" style="background:'+COLOURS[n]+'"></span>'; } return ''; }
function shortTime(iso){ var d=new Date(iso); if(isNaN(d)) return ''; var t=d.toLocaleTimeString('en-GB',{hour:'2-digit',minute:'2-digit'}); return (new Date().toDateString()===d.toDateString()) ? t : d.toLocaleDateString('en-GB',{weekday:'short',day:'numeric',month:'short'})+' '+t; }
function trackerBadge(t, ownHome){
  t = t || {};
  if (t.status === 'home') return '<br><span class="badge in">' + (ownHome ? 'At ' + esc(ownHome) : 'At home') + '</span>';
  if (t.status === 'away') return '<br><span class="badge warn">Tracker: not at ' + (ownHome ? esc(ownHome) : 'home') + (t.miles != null ? ' (' + t.miles + ' mi)' : '') + '</span>';
  if (t.status === 'moving') return '<br><span class="badge warn">Tracker: on the move</span>';
  return '';
}
function dayTxt(ymd){ var d=new Date(String(ymd)+'T12:00:00Z'); return isNaN(d) ? String(ymd) : d.toLocaleDateString('en-GB',{weekday:'short',day:'numeric',month:'short',timeZone:'UTC'}); }
function normHome(h){ h=String(h||'').trim().toLowerCase().replace(/\s*house$/,''); for(var i=0;i<HOMES.length;i++) if(HOMES[i].toLowerCase()===h) return HOMES[i]; return null; }

// ---- Which home? ----------------------------------------------------------
// Each home has its own page (car-log/aurora/ etc.) that sets window.CARLOG_HOME.
// The top car-log/ page is only a chooser that sends you to a home's page.
var BASE = window.CARLOG_BASE || './';           // path back to the car-log folder
var HOME = normHome(window.CARLOG_HOME);
function homeUrl(h){ return BASE + h.toLowerCase() + '/'; }

var DATA = { vehicles:[], otherVehicles:[], staff:[], yps:[] };
var car = null;

function start(){
  el('foot').textContent = 'Heart & Home Living - Car Log ' + VERSION;
  if (!HOME){
    var asked = normHome(new URLSearchParams(location.search).get('home'));
    if (asked){ location.replace(homeUrl(asked)); return; }   // old ?home= links still work
    el('homeList').innerHTML = HOMES.map(function(h){ return '<a class="homebtn" href="'+homeUrl(h)+'">'+h+'</a>'; }).join('');
    show('s0'); return;
  }
  el('homeTag').textContent = HOME;
  document.title = 'Car Log - ' + HOME;
  show('s1');
  load();
  flushQueue();
  pushBox();
}

// ---- Phone alerts (web push) ------------------------------------------------
// A home phone can turn on alerts: it then gets a notification when one of this
// home's cars leaves without being signed out.
var PUSH_URL = 'https://ruthbloch.app.n8n.cloud/webhook/car-log-push-sub';
var PUSH_KEY = 'BBEnjjH5uiTZLHR0Vvh8rXxg5KFUrRgVPKmHgyxgHUnUbJzO-g8z6UHZ69eWLkFF8gTe2I8ApfjzC5V4OBPFVSM';
function keyBytes(s){ s = s.replace(/-/g,'+').replace(/_/g,'/'); while (s.length % 4) s += '='; var r = atob(s), a = new Uint8Array(r.length); for (var i=0;i<r.length;i++) a[i] = r.charCodeAt(i); return a; }
function isIOS(){ return /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1); }
function isInstalled(){ return (window.matchMedia && window.matchMedia('(display-mode: standalone)').matches) || navigator.standalone === true; }
function pushSupported(){ return 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window; }
function pushBox(msg){
  var box = el('pushBox'); if (!box || !HOME) return;
  if (!pushSupported()){
    box.innerHTML = (isIOS() && !isInstalled()) ? '<div class="pushnote">To get car alerts on this iPhone, open the Car Log from its <b>Home Screen icon</b>.</div>' : '';
    return;
  }
  if (Notification.permission === 'denied'){ box.innerHTML = '<div class="pushnote">Car alerts are blocked on this phone. Allow notifications for this app in the phone settings to turn them on.</div>'; return; }
  navigator.serviceWorker.ready.then(function(reg){ return reg.pushManager.getSubscription(); }).then(function(sub){
    var on = sub && store('carlog_push_home') === HOME;
    box.innerHTML = on
      ? '<div class="pushnote on">&#128276; Car alerts are on for this phone' + (msg ? ' &ndash; ' + esc(msg) : '') + '. <button class="link" id="pushOff">Turn off</button></div>'
      : '<button class="pushbtn" id="pushOn">&#128276; Turn on car alerts on this phone</button>' + (msg ? '<div class="pushnote">' + esc(msg) + '</div>' : '');
    var b = el(on ? 'pushOff' : 'pushOn'); if (b) b.onclick = on ? pushOff : pushOn;
  }).catch(function(){ box.innerHTML = ''; });
}
function pushSend(action, sub){
  return fetch(PUSH_URL, { method:'POST', headers:{'Content-Type':'application/json'}, body: JSON.stringify({ home: HOME, action: action, sub: sub.toJSON ? sub.toJSON() : sub, device: navigator.userAgent.slice(0,120) }) })
    .then(function(r){ if (!r.ok) throw new Error('save failed'); });
}
function pushOn(){
  var b = el('pushOn'); if (b){ b.disabled = true; b.textContent = 'Turning on…'; }
  Notification.requestPermission().then(function(p){
    if (p !== 'granted') throw new Error('Notifications were not allowed.');
    return navigator.serviceWorker.ready;
  }).then(function(reg){
    return reg.pushManager.getSubscription().then(function(s){ return s || reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(PUSH_KEY) }); });
  }).then(function(sub){
    return pushSend('on', sub).then(function(){ store('carlog_push_home', HOME); pushBox('a test alert is on its way'); });
  }).catch(function(e){ pushBox((e && e.message === 'Notifications were not allowed.') ? e.message : 'Could not turn on alerts. Check the signal and try again.'); });
}
function pushOff(){
  navigator.serviceWorker.ready.then(function(reg){ return reg.pushManager.getSubscription(); }).then(function(sub){
    if (!sub) return;
    return pushSend('off', sub).catch(function(){}).then(function(){ return sub.unsubscribe(); });
  }).then(function(){ store('carlog_push_home', null); pushBox(); }).catch(function(){ pushBox(); });
}

// ---- Load cars, staff, YPs ------------------------------------------------
function load(){
  var cacheKey = 'carlog_data_' + HOME;
  var cached = store(cacheKey);
  if (cached){ try{ DATA = JSON.parse(cached); render(); }catch(e){} }
  fetch(DATA_URL + '?home=' + encodeURIComponent(HOME), {cache:'no-store'})
    .then(function(r){ if(!r.ok) throw new Error(r.status); return r.json(); })
    .then(function(j){ DATA = { vehicles:j.vehicles||[], otherVehicles:j.otherVehicles||[], lentAway:j.lentAway||[], staff:j.staff||[], yps:j.yps||[] }; store(cacheKey, JSON.stringify(DATA)); render(); })
    .catch(function(){
      // Main feed not ready / offline: fall back to the fleet feed for the cars.
      if (cached) return;
      fetch(FLEET_URL, {cache:'no-store'}).then(function(r){ return r.json(); }).then(function(j){
        DATA.vehicles = (j.vehicles||[]).map(function(v){ var c=v.compliance||{}; return { reg:v.Registration||c.vehicleName, home:c.home, make:c.make, model:c.model, colour:c.colour }; })
          .filter(function(v){ return normHome(v.home)===HOME; });
        render();
      }).catch(function(){ el('cars').innerHTML = '<div class="loading">Could not load the cars. Check the signal and pull down to refresh.</div>'; });
    });
}

// A car is "lent" when it is out and the trip was signed out by a different home from the car's own.
function lentTo(v){ return (v.out && !v.out.unlogged && v.out.home && v.out.home !== v.home) ? v.out.home : null; }

function render(){
  var byReg = function(a,b){ return String(a.reg).localeCompare(String(b.reg)); };
  // Other homes' cars that THIS home has out right now: show them first, in the main list, so staff can check them back in here.
  var borrowed = (DATA.otherVehicles||[]).filter(function(v){ return lentTo(v) === HOME; }).sort(byReg);
  var own = DATA.vehicles.slice().sort(byReg);
  var vs = borrowed.map(function(v){ v._borrowed = true; return v; }).concat(own);
  if (!vs.length){ el('cars').innerHTML = '<div class="loading">No cars are set up for '+esc(HOME)+'. Tell the office.</div>'; return; }
  el('cars').innerHTML = vs.map(function(v,i){ return carCard(v, i, !!v._borrowed); }).join('');
  el('cars').onclick = carClick(vs, false);

  // This home's own cars that another home is using: say so at the top.
  var lent = own.filter(function(v){ return lentTo(v); });
  var notes = lent.map(function(v){
    return '<div class="lent"><b>' + esc(v.reg) + '</b> is currently being used by <b>' + esc(lentTo(v)) + '</b>'
      + (v.out.driver ? ' (' + esc(v.out.driver) + ', since ' + esc(shortTime(v.out.since)) + ')' : '') + '. ' + esc(lentTo(v)) + ' will check it back in.</div>';
  });
  // This home's own cars the office has lent to another home for a while.
  (DATA.lentAway||[]).forEach(function(l){
    notes.push('<div class="lent"><b>' + esc(l.reg) + '</b> has been lent to <b>' + esc(l.to) + '</b> by the office' + (l.until ? ' until ' + esc(dayTxt(l.until)) : '') + '.</div>');
  });
  el('lentNote').innerHTML = notes.join('');

  // "Using another home's car?" - other homes' cars, grouped by home (not the ones already shown above)
  var os = (DATA.otherVehicles||[]).filter(function(v){ return lentTo(v) !== HOME; });
  el('otherToggle').style.display = os.length ? 'block' : 'none';
  el('otherHint').textContent = 'Only take another home’s car if that home has agreed. The trip is logged under ' + HOME + ', and the car’s own home can see it is out.';
  el('otherCars').innerHTML = os.map(function(v,i){ return carCard(v, i, true); }).join('');
  el('otherCars').onclick = carClick(os, true);

  var staff = (DATA.staff||[]).slice().sort();
  el('driver').innerHTML = '<option value="">Pick your name&hellip;</option>' + staff.map(function(n){ return '<option>'+esc(n)+'</option>'; }).join('') + '<option value="'+OTHER+'">Other (not listed)</option>';
  var yps = (DATA.yps||[]).slice().sort();
  el('yp').innerHTML = '<option value="">Pick one&hellip;</option>' + yps.map(function(n){ return '<option>'+esc(n)+'</option>'; }).join('') + '<option>'+NO_YP+'</option>';
}

// One car card. `other` = a car from another home (shown under "Using another home's car?").
function carCard(v, i, other){
  var tag = other ? '<span class="ownerTag">' + esc(v.home) + '’s car</span><br>' : '';
  if (v.lent && !other) tag = '<span class="ownerTag">Lent from ' + esc(v.lent.from) + (v.lent.until ? ' until ' + esc(dayTxt(v.lent.until)) : '') + '</span><br>';
  var desc = '<span class="desc">' + tag + '<b>'+colourDot(v.colour)+esc(v.colour||'')+'</b>'+esc([v.make,v.model].filter(Boolean).join(' '));
  if (v.outOfAction && !v.out){
    // Office has marked it Out of Action: show it, but it cannot be picked.
    return '<div class="car isout ooa"><span class="plate">'+esc(v.reg)+'</span>'+desc+'<br><span class="badge gone">Out of action'+(v.outOfAction.reason ? ' &ndash; '+esc(v.outOfAction.reason) : '')+'</span></span></div>';
  }
  if (v.out){
    var lent = lentTo(v);
    var who;
    if (v.out.unlogged) who = 'Left without being signed out';
    else if (lent && lent !== HOME) who = 'In use by ' + esc(lent) + ' &ndash; ' + esc(v.out.driver);   // our car, another home has it
    else who = 'Out with ' + esc(v.out.driver) + (other && lent !== HOME && v.out.home ? ' (' + esc(v.out.home) + ')' : '');
    // "I'm back" belongs to the home that signed the car out. (If nobody signed it out, the car's own home can check it in.)
    var canBack = v.out.unlogged ? !other : (v.out.home === HOME);
    var backTxt = (lent === HOME) ? 'I\'m back &ndash; car returned' :'I\'m back &ndash; car is home';
    return '<div class="car isout' + (lent === HOME ? ' borrowed' : '') + '"><span class="plate">'+esc(v.reg)+'</span>'+desc+'<br><span class="badge gone">'+who+' since '+esc(shortTime(v.out.since))+'</span></span>'
      + (canBack ? '<button class="backbtn" data-back="'+i+'">'+backTxt+'</button>' : '') + '</div>';
  }
  return '<button class="car" data-i="'+i+'"><span class="plate">'+esc(v.reg)+'</span>'+desc+trackerBadge(v.tracker, other ? v.home : null)+'</span></button>';
}
function carClick(list, other){
  return function(e){
    var bb = e.target.closest('[data-back]');
    if (bb){ imBack(list[+bb.getAttribute('data-back')], bb); return; }
    var b = e.target.closest('.car'); if(!b || b.classList.contains('isout')) return;
    pickCar(list[+b.getAttribute('data-i')], other);
  };
}
el('otherToggle').onclick = function(){
  var box = el('otherBox'), on = !box.classList.contains('on');
  box.classList.toggle('on', on);
  this.innerHTML = on ? 'Hide other homes&rsquo; cars &uarr;' : 'Using another home&rsquo;s car? &darr;';
};

// ---- Screen 2 -------------------------------------------------------------
function pickCar(v, borrowed){
  car = v; car.borrowed = !!borrowed;
  el('picked').innerHTML = '<span class="plate">'+esc(v.reg)+'</span><span class="desc">'+colourDot(v.colour)+esc([v.colour,v.make,v.model].filter(Boolean).join(' '))
    + (borrowed ? '<span class="ownerTag">' + esc(v.home) + '’s car</span>' : '') + '</span>';
  el('driver').value=''; el('yp').value=''; el('driverOther').value=''; el('otherWrap').style.display='none';
  el('driverErr').style.display='none'; el('ypErr').style.display='none';
  // A borrowed car is often parked here, away from its own home: let the server decide if we need to ask.
  setAway(borrowed ? {} : v.tracker);
  el('submit').disabled = false;
  showQ();
  show('s2');
}
// Tracker says the car is not at home: ask the driver to confirm it is really here.
var needHere = false;
function setAway(t){
  t = t || {};
  needHere = (t.status === 'away' || t.status === 'moving');
  el('hereChk').checked = false; el('hereErr').style.display = 'none';
  el('awayBox').style.display = needHere ? 'block' : 'none';
  if (needHere) el('awayText').textContent = 'The tracker shows this car ' + (t.status === 'moving' ? 'is on the move' : 'is not at home' + (t.miles != null ? ' (about ' + t.miles + ' miles away)' : '')) + '. Only carry on if the car is here with you. The office will be told.';
}
el('hereChk').onchange = function(){ el('hereErr').style.display = 'none'; };

// "I'm back" on a car that is out
function imBack(v, btn){
  if (!v || !v.out) return;
  if (!window.confirm('Mark ' + v.reg + ' as back at home now?')) return;
  btn.disabled = true; btn.textContent = 'Saving…';
  fetch(CHECKIN_URL, { method:'POST', headers:{'Content-Type':'application/json'}, body: JSON.stringify({ id: v.out.id, home: HOME, method: 'button' }) })
    .then(function(r){ return r.json().catch(function(){ return {}; }).then(function(j){ if (!r.ok || !j.ok) throw new Error('no'); return j; }); })
    .then(function(){ note('ok', v.reg + ' is checked back in. Thank you.'); load(); })
    .catch(function(){ btn.disabled = false; btn.textContent = 'I\'m back – car is home'; note('bad', 'Could not save that – check the signal and try again. If you forget, it is marked back automatically once the tracker sees the car at home.'); });
}
function note(kind, text){ var b = el('queueNote'); b.className = 'notice ' + kind; b.textContent = text; b.style.display = 'block'; window.scrollTo(0,0); clearTimeout(note.t); note.t = setTimeout(showQ, 8000); }
el('back').onclick = function(){ car=null; show('s1'); };
el('driver').onchange = function(){ var o=this.value===OTHER; el('otherWrap').style.display=o?'block':'none'; if(o) el('driverOther').focus(); el('driverErr').style.display='none'; };
el('yp').onchange = function(){ el('ypErr').style.display='none'; };

el('submit').onclick = function(){
  var d = el('driver').value, other = d===OTHER;
  var driver = other ? el('driverOther').value.trim() : d;
  var yp = el('yp').value, ok = true;
  if (!driver || (other && driver.length < 3)){ el('driverErr').style.display='block'; ok=false; }
  if (!yp){ el('ypErr').style.display='block'; ok=false; }
  if (needHere && !el('hereChk').checked){ el('hereErr').style.display='block'; ok=false; }
  if (!ok || !car) return;
  this.disabled = true;
  var rec = {
    id: uid(),
    home: HOME,
    registration: car.reg,
    vehicle: [car.colour, car.make, car.model].filter(Boolean).join(' '),
    driver: driver,
    driver_other: other,
    yp: yp === NO_YP ? '' : yp,
    no_yp_errand: yp === NO_YP,
    signed_out_at: new Date().toISOString(),
    override: needHere && el('hereChk').checked,
    borrowed: !!car.borrowed,
    app_version: VERSION
  };
  send(rec).then(function(){ done(rec, true); }).catch(function(e){
    if (e && e.rejected){ rejected(rec, e.errors, e.detail); return; }
    queue(rec); done(rec, false);
  });
};
function rejected(rec, errs, detail){
  errs = errs || []; detail = detail || {};
  el('submit').disabled = false;
  if (errs.indexOf('tracker_away') >= 0){
    // The tracker changed since the list loaded: ask the driver to confirm.
    setAway(detail.tracker); el('hereErr').style.display = 'block'; window.scrollTo(0,0); return;
  }
  var msg;
  if (errs.indexOf('already_out') >= 0) msg = rec.registration + ' is already signed out' + (detail.driver && !detail.unlogged ? ' by ' + detail.driver : '') + (detail.home && detail.home !== HOME ? ' (' + detail.home + ')' : '') + (detail.since ? ' since ' + shortTime(detail.since) : '') + '. It must be checked back in first. Please pick another car.';
  else if (errs.indexOf('out_of_action') >= 0) msg = rec.registration + ' has been marked out of action by the office' + (detail.reason ? ' (' + detail.reason + ')' : '') + '. Please pick another car.';
  else if (errs.indexOf('car not at this home') >= 0) msg = rec.registration + ' is no longer listed for ' + HOME + '. Please tell the office.';
  else msg = 'Not saved: ' + (errs.join(', ') || 'please check and try again') + '.';
  note('bad', msg);
  show('s1'); load();
}

// ---- Sending + offline queue ----------------------------------------------
function send(rec){
  return fetch(SUBMIT_URL, { method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify(rec) })
    .then(function(r){
      if (r.ok) return r;
      // 422 = server checked it and said no (e.g. car moved to another home). Retrying will not help.
      if (r.status === 422) return r.json().catch(function(){ return {}; }).then(function(j){ var e = new Error('rejected'); e.rejected = true; e.errors = j.errors; e.detail = j.detail; throw e; });
      throw new Error(r.status);
    });
}
function getQ(){ try{ return JSON.parse(store('carlog_queue')||'[]'); }catch(e){ return []; } }
function setQ(q){ store('carlog_queue', q.length ? JSON.stringify(q) : null); showQ(); }
function queue(rec){ var q=getQ(); q.push(rec); setQ(q); }
function showQ(){
  var n = getQ().length, b = el('queueNote');
  if (!n){ b.style.display='none'; return; }
  b.className='notice'; b.style.display='block';
  b.textContent = n + (n===1?' sign-out is':' sign-outs are') + ' saved on this phone and waiting for signal. They send by themselves. Times are kept as they were.';
}
var flushing = false;
function flushQueue(){
  if (flushing) return; var q=getQ(); if(!q.length){ showQ(); return; }
  flushing = true;
  var rec = q[0];
  var drop = function(){ var q2=getQ().filter(function(r){ return r.id!==rec.id; }); setQ(q2); flushing=false; if(q2.length) flushQueue(); };
  send(rec).then(drop).catch(function(e){ if (e && e.rejected) { drop(); return; } flushing=false; showQ(); });
}
window.addEventListener('online', flushQueue);
setInterval(flushQueue, 60000);
// Keep the In/Out list fresh while the phone sits on the car screen.
setInterval(function(){ if (HOME && el('s1').classList.contains('on') && document.visibilityState === 'visible') load(); }, 60000);
document.addEventListener('visibilitychange', function(){ if (HOME && document.visibilityState === 'visible' && el('s1').classList.contains('on')) load(); });

// ---- Screen 3 -------------------------------------------------------------
var doneTimer = null;
function done(rec, sent){
  el('tick').className = 'tick' + (sent ? '' : ' warn');
  el('tick').innerHTML = sent ? '&#10003;' : '!';
  el('doneTitle').textContent = sent ? 'Car signed out' : 'Saved on this phone';
  el('doneWhen').textContent = rec.registration + ' - ' + fmtWhen(rec.signed_out_at);
  el('doneText').textContent = sent
    ? (rec.driver + (rec.no_yp_errand ? ' - errand' : ' with ' + rec.yp) + '. Drive safely.')
    : 'No signal right now. It will send by itself when the phone is back online. You can go.';
  show('s3');
  clearTimeout(doneTimer);
  doneTimer = setTimeout(reset, DONE_SECONDS*1000);
}
function reset(){ car=null; show('s1'); load(); }
el('s3').onclick = reset;

if ('serviceWorker' in navigator) navigator.serviceWorker.register(BASE + 'service-worker.js', {scope: BASE}).catch(function(){});
start();
