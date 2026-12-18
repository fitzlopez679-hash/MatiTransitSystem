/* ============================================================
   Mati City Transit — frontend logic (ERD-backed)
   Talks to the Express API in server.js.
   ============================================================ */
const $ = id => document.getElementById(id);
const CFG = { CENTER: { lat: 6.9553, lng: 126.2167 } };
const store = {
  get(k, d) { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch { } }
};
let me = null, tok = store.get('tok', null), maps = {}, pos = CFG.CENTER, ROLE = 'client';
let uloc = store.get('uloc', null);
if (uloc && Number.isFinite(uloc.lat) && Number.isFinite(uloc.lng)) pos = { lat: uloc.lat, lng: uloc.lng };
let SK = ''; try { SK = sessionStorage.getItem('sk') || ''; } catch { }
let DTAB = 'home', DS = {}, ATAB = 'over', AU = [], AV = [], ART = [], ATA = [];

const ic = n => `<svg class="ic"><use href="#i-${n}"/></svg>`;
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const php = n => '₱' + Number(n || 0).toLocaleString();
const fd = t => t ? new Date(t).toLocaleDateString('en-PH', { month: 'short', day: 'numeric', year: 'numeric' }) : '-';
const ft = t => t ? new Date(t).toLocaleString('en-PH', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) : '-';
const thead = h => '<tr>' + h.map(x => `<th>${x}</th>`).join('') + '</tr>';
const box = h => `<div class="box">${h}</div>`;
const empty = t => `<div class="c" style="color:var(--mut)">${t}</div>`;

const api = async (p, o = {}) => {
  const r = await fetch('/api/' + p, {
    method: o.method || 'GET',
    headers: { 'Content-Type': 'application/json', ...(tok ? { Authorization: 'Bearer ' + tok } : {}), ...(SK ? { 'X-Staff-Key': SK } : {}) },
    body: o.body ? JSON.stringify(o.body) : undefined
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error || 'Request failed');
  return j;
};


/* ============================ navigation ============================ */
function go(id) {
  if (id === 'role') enter('client', 1);
  document.querySelectorAll('.s').forEach(s => s.classList.toggle('on', s.id === id));
  $('nav0').classList.toggle('on', ['home', 'plan', 'trip', 'ride', 'tickets', 'account'].includes(id));
  document.querySelectorAll('#nav0 button[data-g]').forEach(b => b.classList.toggle('a', b.dataset.g === (id === 'trip' ? 'plan' : id)));
  if (me && $('nvname')) { $('nvname').textContent = me.name || 'Account'; $('nvmail').textContent = me.email || ''; $('nvav').textContent = String(me.name || 'U').trim().charAt(0); }
  scrollTo(0, 0);
  if (id === 'home') { head(); initMap('map1'); near(); notes(); nextRide(); fareFinder(); }
  if (id === 'plan') initMap('map2');
  if (id === 'driver') { startDriverLiveUpdates(); dash(); } else stopDriverLiveUpdates();
  if (id === 'ride') ride();
  if (id === 'tickets') bookings();
  if (id === 'account') acct();
  if (id === 'admin') adm();
}
document.querySelectorAll('#nav0 button[data-g]').forEach(b => b.onclick = () => go(b.dataset.g));

function enter(r, skip) {
  ROLE = r; const d = r === 'driver';
  const t = (s, x) => { const e = document.querySelector(s); if (e) e.textContent = x; };
  t('#login .hero h2', d ? 'Driver & Operator Portal' : 'Welcome Aboard!');
  t('#login .hero p', d ? 'Register and manage your trips and vehicles.' : 'Your journey around Mati City starts here.');
  t('#register .hero h2', d ? 'Driver / Operator Sign Up' : 'Create Your Account');
  if (!skip) go('login');
}

/* ============================ auth ============================ */
async function reg(role) {
  const a = role === 'admin', v = i => $(i).value.trim(), E = $(a ? 'a_err' : 'r_err'); E.textContent = '';
  let b;
  if (a) b = { role: 'admin', name: v('an'), email: v('aem'), phone: v('ac'), password: v('aw'), inviteCode: v('aic') };
  else if (role === 'driver') b = { role: 'driver', name: [v('rf'), v('rm'), v('rl')].filter(Boolean).join(' '), address: v('raddr'), email: v('re'), phone: v('rp'), password: v('rw') };
  else b = { role: 'commuter', first: v('rf'), middle: v('rm'), last: v('rl'), address: v('raddr'), email: v('re'), phone: v('rp'), password: v('rw') };
  if (v(a ? 'aw' : 'rw') !== v(a ? 'aw2' : 'rc')) return E.textContent = 'Passwords do not match.';
  if (!$(a ? 'at' : 'rt').checked) return E.textContent = 'Please accept the agreement to continue.';
  try { await api('register', { method: 'POST', body: b }); toast('Registration successful. Please log in.'); go('login'); }
  catch (e) { E.textContent = e.message; }
}
let PENDING_LOGIN = null;

async function login(role = ROLE) {
  const loginRole = role === 'driver' ? 'driver' : 'client';
  const E = $('le_err');
  E.textContent = '';
  const credentials = {
    role: loginRole,
    id: $('le').value.trim(),
    password: $('lp').value
  };

  try {
    const r = await api('login', { method: 'POST', body: credentials });
    tok = r.token;
    me = r.user;
    PENDING_LOGIN = null;
    store.set('tok', tok);

    // The server determines the account role; never trust the selected screen for access.
    if (me.role === 'admin') go('admin');
    else if (me.role === 'driver') go('driver');
    else go('home');
  } catch (e) {
    E.textContent = e.message;
    if (/staff access key/i.test(e.message)) {
      PENDING_LOGIN = credentials;
      SK = '';
      go('skey');
    }
  }
}

function logout() {
  tok = me = null;
  PENDING_LOGIN = null;
  store.set('tok', null);
  go('role');
}

async function skeyGo() {
  SK = $('sk').value.trim();
  try {
    await api('staff/check', { method: 'POST', body: {} });
    try { sessionStorage.setItem('sk', SK); } catch { }
    $('sk_err').textContent = '';
  } catch (e) {
    SK = '';
    try { sessionStorage.removeItem('sk'); } catch { }
    $('sk_err').textContent = e.message;
    return;
  }

  // Retry the same login automatically after the staff key is verified.
  if (PENDING_LOGIN) {
    const credentials = PENDING_LOGIN;
    PENDING_LOGIN = null;
    try {
      const result = await api('login', { method: 'POST', body: credentials });
      tok = result.token;
      me = result.user;
      store.set('tok', tok);
      if (me.role === 'admin') go('admin');
      else if (me.role === 'driver') go('driver');
      else go('home');
    } catch (e) {
      $('le_err').textContent = e.message;
      go('login');
    }
  } else {
    go('login');
  }
}

/* ============================ home ============================ */
function head() {
  const h = new Date().getHours();
  const first = me?.first || String(me?.name || 'User').split(' ')[0];
  $('greet').textContent = (h < 12 ? 'Good morning' : h < 18 ? 'Good afternoon' : 'Good evening') + ', ' + first;
  $('dt').textContent = ('MATI CITY / ' + new Date().toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' })).toUpperCase();
}
let NOTES = [];
const nfd = t => t ? new Date(String(t).replace(' ', 'T')).toLocaleDateString('en-PH', { month: 'short', day: 'numeric' }) : '';
function badge(n) { const b = $('nbadge'); if (b) { b.hidden = !n; b.textContent = n > 9 ? '9+' : String(n); } }
function noteRow(x) {
  return `<div class="note ${x.is_read ? 'read' : 'unread'}" onclick="openNotification(${x.notification_id})" role="button" tabindex="0" onkeydown="if(event.key==='Enter'||event.key===' ')openNotification(${x.notification_id})"><span class="ndot"></span><div class="note-copy"><b>${esc(x.notification_title)}</b><small>${esc(x.notification_message)}</small><em>${nfd(x.date_sent)}</em></div></div>`;
}
function renderNotes() {
  const el = $('nlist'); if (!el) return;
  el.innerHTML = NOTES.length ? NOTES.map(noteRow).join('') : `<div class="nempty">No notifications yet.</div>`;
}
async function notes() {
  NOTES = await api('notifications').catch(() => []);
  badge(NOTES.filter(x => !x.is_read).length);
  renderNotes();
}
function toggleNotes() {
  const p = $('npanel'), b = $('bellBtn');
  const open = p.hidden;
  p.hidden = !open;
  b.setAttribute('aria-expanded', String(open));
  if (open) notes();
}
function closeNotes() {
  const p = $('npanel'); if (!p || p.hidden) return;
  p.hidden = true;
  $('bellBtn').setAttribute('aria-expanded', 'false');
}
let DNOTES = [], driverLiveTimer = null, driverLiveBusy = false, driverNotesBusy = false;
let driverKnownRequests = null, driverKnownNotifications = null;
function driverBadge(n) {
  const b = $('driverNbadge');
  if (b) { b.hidden = !n; b.textContent = n > 9 ? '9+' : String(n); }
}
function driverNoteRow(x) {
  return `<div class="note ${x.is_read ? 'read' : 'unread'}" onclick="openDriverNotification(${x.notification_id})" role="button" tabindex="0" onkeydown="if(event.key==='Enter'||event.key===' ')openDriverNotification(${x.notification_id})"><span class="ndot"></span><div class="note-copy"><b>${esc(x.notification_title)}</b><small>${esc(x.notification_message)}</small><em>${nfd(x.date_sent)}</em></div></div>`;
}
function renderDriverNotes() {
  const el = $('driverNlist'); if (!el) return;
  const signature = JSON.stringify(DNOTES.map(x => [x.notification_id, x.is_read, x.notification_title,
    x.notification_message, x.date_sent]));
  if (el.dataset.notificationSignature === signature) return;
  el.dataset.notificationSignature = signature;
  el.innerHTML = DNOTES.length ? DNOTES.map(driverNoteRow).join('') : '<div class="nempty">No notifications yet.</div>';
}
async function refreshDriverNotifications() {
  if (driverNotesBusy) return;
  driverNotesBusy = true;
  try {
    const items = await api('notifications');
    if (driverKnownNotifications) {
      const known = driverKnownNotifications;
      const fresh = items.filter(x => !known.has(x.notification_id) && !x.is_read
        && x.notification_title !== 'New ride request');
      if (fresh.length) {
        const latest = fresh[0];
        toast(`${latest.notification_title}: ${latest.notification_message}`);
      }
    }
    DNOTES = items;
    driverKnownNotifications = new Set(items.map(x => x.notification_id));
    driverBadge(DNOTES.filter(x => !x.is_read).length);
    renderDriverNotes();
  } finally {
    driverNotesBusy = false;
  }
}
async function toggleDriverNotes() {
  const p = $('driverNpanel'), b = $('driverBellBtn');
  if (!p || !b) return;
  const open = p.hidden;
  p.hidden = !open;
  b.setAttribute('aria-expanded', String(open));
  if (open) {
    try { await refreshDriverNotifications(); }
    catch (e) { toast(e.message, true); }
  }
}
function closeDriverNotes() {
  const p = $('driverNpanel'); if (!p || p.hidden) return;
  p.hidden = true;
  $('driverBellBtn').setAttribute('aria-expanded', 'false');
}
async function driverNoteRead(id) {
  const x = DNOTES.find(n => n.notification_id === id);
  if (!x || x.is_read) return;
  const previous = x.is_read;
  x.is_read = 1;
  driverBadge(DNOTES.filter(n => !n.is_read).length);
  renderDriverNotes();
  try { await api('notifications/' + id + '/read', { method: 'PATCH', body: {} }); }
  catch (e) {
    x.is_read = previous;
    driverBadge(DNOTES.filter(n => !n.is_read).length);
    renderDriverNotes();
    toast(e.message, true);
  }
}
async function openDriverNotification(id) {
  const x = DNOTES.find(n => n.notification_id === id);
  if (!x) return;
  await driverNoteRead(id);
  dlg(`<div class="dlg-h"><h3>${esc(x.notification_title || 'Notification')}</h3><button class="modal-x" onclick="closeDlg()" aria-label="Close">×</button></div>
    <div class="notification-modal"><em>${nfd(x.date_sent)}</em><p>${esc(x.notification_message || '')}</p></div>
    <div class="dlg-act"><button class="btn" onclick="closeDlg()">Close</button></div>`);
}
async function driverReadAll() {
  try {
    await api('notifications/read-all', { method: 'POST', body: {} });
    DNOTES.forEach(x => { x.is_read = 1; });
    driverBadge(0);
    renderDriverNotes();
  } catch (e) { toast(e.message, true); }
}
function renderDriverRideRequests(requests) {
  const el = $('driverRideRequests'); if (!el) return;
  const signature = JSON.stringify(requests.map(x => [x.request_id, x.request_status, x.request_origin,
    x.request_destination, x.request_service_area, x.request_estimated_fare, x.commuter_firstname,
    x.commuter_lastname, x.commuter_phone]));
  if (el.dataset.requestSignature === signature) return;
  el.dataset.requestSignature = signature;
  el.innerHTML = requests.length
    ? requests.map(driverRideRequestCard).join('')
    : empty('No active ride requests. Completed rides appear in History.');
}
async function pollDriverLiveUpdates() {
  if (!me || me.role !== 'driver' || driverLiveBusy) return;
  driverLiveBusy = true;
  const errors = [];
  try {
    const state = await api('driver/state');
    DS = state;
    const active = (state.ride_requests || []).filter(x => ['pending', 'accepted'].includes(x.request_status));
    if (driverKnownRequests) {
      const fresh = active.filter(x => x.request_status === 'pending' && !driverKnownRequests.has(x.request_id));
      if (fresh.length) {
        const request = fresh[0];
        toast(`New ride request from ${request.commuter_firstname} ${request.commuter_lastname}.`);
      }
    }
    driverKnownRequests = new Set(active.map(x => x.request_id));
    if (DTAB === 'home') renderDriverRideRequests(active);
  } catch (e) { errors.push(`ride requests: ${e.message}`); }
  try { await refreshDriverNotifications(); }
  catch (e) { errors.push(`notifications: ${e.message}`); }
  const status = $('driverLiveStatus');
  if (status) {
    status.textContent = errors.length ? `Live updates retrying · ${errors.join('; ')}` : 'Live updates active';
    status.classList.toggle('error', errors.length > 0);
  }
  driverLiveBusy = false;
}
function startDriverLiveUpdates() {
  if (driverLiveTimer) return;
  driverKnownRequests = null;
  driverKnownNotifications = null;
  pollDriverLiveUpdates();
  driverLiveTimer = setInterval(pollDriverLiveUpdates, 2500);
}
function stopDriverLiveUpdates() {
  if (driverLiveTimer) clearInterval(driverLiveTimer);
  driverLiveTimer = null;
  driverLiveBusy = false;
  driverKnownRequests = null;
  driverKnownNotifications = null;
  closeDriverNotes();
}
async function noteRead(id) {
  const x = NOTES.find(n => n.notification_id === id); if (!x || x.is_read) return;
  x.is_read = 1; badge(NOTES.filter(n => !n.is_read).length); renderNotes();
  await api('notifications/' + id + '/read', { method: 'PATCH', body: {} }).catch(() => { });
}
async function openNotification(id) {
  const x = NOTES.find(n => n.notification_id === id);
  if (!x) return;
  await noteRead(id);
  dlg(`<div class="dlg-h"><h3>${esc(x.notification_title || 'Notification')}</h3><button class="modal-x" onclick="closeDlg()" aria-label="Close">×</button></div>
    <div class="notification-modal"><em>${nfd(x.date_sent)}</em><p>${esc(x.notification_message || '')}</p></div>
    <div class="dlg-act"><button class="btn" onclick="closeDlg()">Close</button></div>`);
}
async function readAll() { await api('notifications/read-all', { method: 'POST', body: {} }).catch(() => { }); notes(); }
document.addEventListener('click', e => { if (e.target.isConnected && !e.target.closest('.notif-wrap')) { closeNotes(); closeDriverNotes(); } });
document.addEventListener('keydown', e => { if (e.key === 'Escape') { closeNotes(); closeDriverNotes(); } });

/* ============================ maps: Leaflet + OpenStreetMap (keyless) ============================ */
let mapDots = {}, routeLayers = {}, locBusy = false, locErr = '', locArea = '';
const metres = (a, b) => {
  const R = 6371000, r = Math.PI / 180;
  const dLat = (b.lat - a.lat) * r, dLng = (b.lng - a.lng) * r;
  const x = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * r) * Math.cos(b.lat * r) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(x));
};
function initMap(id) {
  const el = $(id); if (!el) return;
  if (!window.L) { el.innerHTML = '<div class="ph2">Map library unavailable. Check your internet connection.</div>'; return; }
  if (maps[id]) { setTimeout(() => maps[id].invalidateSize(), 40); return; }
  const m = L.map(el, { zoomControl: false }).setView(pos, 14);
  L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19, attribution: '&copy; OpenStreetMap contributors' }).addTo(m);
  mapDots[id] = L.circleMarker(pos, { radius: 7, weight: 3, color: '#fff', fillColor: '#2f7f95', fillOpacity: 1 }).addTo(m);
  maps[id] = m;
  setTimeout(() => m.invalidateSize(), 60);
}
addEventListener('resize', () => Object.values(maps).forEach(m => m.invalidateSize()));
function locate() {
  const el = $('near');
  if (!navigator.geolocation) { near(); return; }
  if (locBusy) return;
  locBusy = true; locErr = '';
  store.set('locAsked', 1);
  if (el) el.innerHTML = nearAsk('Getting your location…', 'Allow location access when your browser asks.');
  navigator.geolocation.getCurrentPosition(onFix, onFail, { enableHighAccuracy: true, timeout: 12000, maximumAge: 60000 });
}
function onFix(p) {
  locBusy = false; locErr = '';
  pos = { lat: p.coords.latitude, lng: p.coords.longitude };
  uloc = { ...pos, at: Date.now() };
  store.set('uloc', uloc);
  Object.values(maps).forEach(m => m.setView(pos, 16));
  Object.values(mapDots).forEach(d => d.setLatLng(pos));
  if (maps.map1) setTimeout(() => maps.map1.invalidateSize(), 60);
  near(); areaLabel();
}
function onFail(e) {
  locBusy = false;
  locErr = e && e.code === 1 ? 'denied' : e && e.code === 3 ? 'timeout' : 'error';
  near();
}
function drawRoute(id, geo) {
  const m = maps[id]; if (!m || !geo) return;
  if (routeLayers[id]) m.removeLayer(routeLayers[id]);
  routeLayers[id] = L.geoJSON(geo, { style: { color: '#2f7f95', weight: 5, opacity: .85 } }).addTo(m);
  const b = routeLayers[id].getBounds();
  if (b.isValid()) m.fitBounds(b, { padding: [26, 26] });
}
const opCache = new Map();
const capTag = s => String(s || '').replace(/_/g, ' ').replace(/\b\w/g, c => c.toUpperCase());
function placeMeta(t) {
  const A = t.amenity, L = t.leisure, N = t.natural;
  if (t.highway === 'bus_stop' || t.public_transport === 'platform') return ['bus', 'Transit stop'];
  if (t.tourism) return ['star', capTag(t.tourism)];
  if (t.historic) return ['flag', 'Historic site'];
  if (A === 'place_of_worship') return ['pin', 'Place of worship'];
  if (A === 'marketplace') return ['pin', 'Market'];
  if (A === 'hospital') return ['plus', 'Hospital'];
  if (A === 'police') return ['shield', 'Police station'];
  if (A === 'townhall') return ['pin', 'City hall'];
  if (A === 'library') return ['pin', 'Library'];
  if (A === 'theatre' || A === 'cinema') return ['pin', capTag(A)];
  if (A === 'university' || A === 'college') return ['pin', 'School'];
  if (L) return [L === 'stadium' || L === 'sports_centre' ? 'flag' : 'pin', capTag(L)];
  if (N) return ['pin', N === 'water' ? 'Water feature' : capTag(N)];
  return ['pin', 'Place'];
}
function nearQuery(p, r) {
  const a = `(around:${r},${p.lat.toFixed(6)},${p.lng.toFixed(6)})`;
  const tags = [
    '["highway"="bus_stop"]',
    '["public_transport"="platform"]',
    '["tourism"~"^(attraction|museum|gallery|viewpoint|artwork|zoo|theme_park)$"]',
    '["historic"]',
    '["amenity"~"^(place_of_worship|marketplace|hospital|police|townhall|library|theatre|cinema|university|college)$"]',
    '["leisure"~"^(park|garden|playground|stadium|sports_centre)$"]',
    '["natural"~"^(beach|peak|bay|spring|water)$"]'
  ];
  return '(' + tags.map(t => `node${a}${t};`).join('') + tags.map(t => `way${a}${t};`).join('') + ');';
}
async function overpassNear(p) {
  const key = p.lat.toFixed(3) + ',' + p.lng.toFixed(3);
  const hit = opCache.get(key);
  if (hit?.promise) return hit.promise;
  if (hit && Date.now() - hit.at < 6e5) return hit.elements;
  const job = (async () => {
    const q = '[out:json][timeout:12];' + nearQuery(p, 900) + 'out center 60;';
    const urls = [
      'https://maps.mail.ru/osm/tools/overpass/api/interpreter',
      'https://overpass-api.de/api/interpreter',
      'https://overpass.kumi.systems/api/interpreter'
    ];
    let last;
    for (const u of urls) {
      try {
        const ctrl = new AbortController();
        const timer = setTimeout(() => ctrl.abort(), 25000);
        const r = await fetch(u, { method: 'POST', body: 'data=' + encodeURIComponent(q), headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, signal: ctrl.signal });
        clearTimeout(timer);
        if (!r.ok) throw new Error('Overpass ' + r.status);
        const j = await r.json();
        if (!Array.isArray(j.elements)) throw new Error('Overpass returned no elements');
        return j.elements;
      } catch (e) { last = e; }
    }
    throw last || new Error('Overpass unavailable');
  })();
  opCache.set(key, { promise: job });
  try {
    const els = await job;
    opCache.set(key, { at: Date.now(), elements: els });
    return els;
  } catch (e) {
    opCache.delete(key);
    throw e;
  }
}
function toPlace(e, p) {
  const t = e.tags || {}, name = t.name || t['name:en'];
  if (!name) return null;
  const lat = e.lat ?? e.center?.lat, lng = e.lon ?? e.center?.lon;
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
  const [icon, label] = placeMeta(t);
  return { name, label, icon, d: metres(p, { lat, lng }) };
}
async function nearbyPlaces(p) {
  const els = await overpassNear(p);
  const seen = new Set(), list = [];
  els.map(e => toPlace(e, p)).filter(Boolean).sort((a, b) => a.d - b.d).forEach(x => {
    const k = x.name.toLowerCase();
    if (seen.has(k)) return;
    seen.add(k); list.push(x);
  });
  return list.slice(0, 8);
}
const dist = d => d < 950 ? Math.max(10, Math.round(d / 10) * 10) + ' m' : (d / 1000).toFixed(1) + ' km';
const walk = d => Math.max(1, Math.round(d / 80));
const nearAsk = (t, s) => `<div class="card nearcta">
                           <div class="stop">${ic('locate')} ${t}</div>
                           <div class="nearhint">${s}</div>
                           </div>`;
const nearRow = x => `<div class="land">
                     <span class="lb">${ic(x.icon)}</span>
                     <div class="m">
                     <b>${esc(x.name)}</b>
                     <small>${esc(x.label)}${x.d <= 1500 ? ' · ' + walk(x.d) + ' min walk' : ''}</small>
                     </div>
                     <em>${dist(x.d)}</em>
                     </div>`;
function nearGate() {
  if (locErr === 'denied') return `<div class="card nearcta">
                                   <div class="stop">${ic('no')} Location is blocked</div>
                                   <div class="nearhint">Allow location for this site in your browser settings, then try again.</div><button class="mini" onclick="locate()">Try again</button>
                                   </div>`;
  if (locErr) return `<div class="card nearcta"><div class="stop">${ic('locate')} Location is off</div><div class="nearhint">${locErr === 'timeout' ? 'Your device took too long to find you.' : 'We could not read your location.'} Retry to pinpoint yourself, or browse landmarks around the city center.</div><button class="mini" onclick="locate()">Turn on location</button></div>`;
  return '';
}
async function near() {
  const el = $('near'); if (!el) return;
  const tag = $('nearArea');
  if (locBusy) { el.innerHTML = nearAsk('Getting your location…', 'Allow location access when your browser asks.'); return; }
  if (!navigator.geolocation) {
    if (tag) tag.innerHTML = '<i class="dot"></i>Mati City center';
    await showNear(el, CFG.CENTER, 'Around Mati City center', `<div class="card nearcta"><div class="stop">${ic('no')} Location unavailable</div><div class="nearhint">This browser does not support location. Here are landmarks around Mati City center.</div></div>`);
    return;
  }
  if (!uloc && !locErr && navigator.permissions?.query) {
    try {
      const st = (await navigator.permissions.query({ name: 'geolocation' })).state;
      if (st === 'denied') locErr = 'denied';
      else if (st === 'granted') { locate(); return; }
    } catch { }
  }
  if (!uloc && !locErr && !store.get('locAsked', 0)) { locate(); return; }
  if (tag) tag.innerHTML = `<i class="dot"></i>${uloc && locArea ? esc(locArea) + ' · Live' : uloc ? 'Live nearby' : 'Mati City center'}`;
  if (uloc && !locArea) areaLabel();
  const fallback = !uloc;
  await showNear(el, fallback ? CFG.CENTER : pos, fallback ? 'Around Mati City center' : 'Nearest to you', nearGate());
}
async function showNear(el, p, label, gate) {
  const token = el._nt = (el._nt || 0) + 1;
  const live = () => el.isConnected && el._nt === token;
  el.innerHTML = gate + `<div class="card"><div class="stop">${ic('pin')} ${label} · searching…</div></div>`;
  let done = 0, anyOk = false, shownSrc = '';
  const paint = (list, src) => {
    if (!live() || !list.length) return;
    if (shownSrc === 'OpenStreetMap' || shownSrc === src) return;
    shownSrc = src;
    el.innerHTML = gate + `<div class="card"><div class="stop">${ic('pin')} ${label} · ${src}</div>${list.map(nearRow).join('')}</div>`;
  };
  const finish = (ok, list, src) => {
    done++;
    if (ok) anyOk = true;
    if (ok) paint(list, src);
    if (done < 2 || !live() || shownSrc) return;
    el.innerHTML = gate + `<div class="card">${anyOk
      ? 'Nothing is mapped within range yet. OpenStreetMap and Wikipedia have no landmarks here — use Plan to search for a destination.'
      : 'Nearby places are unavailable right now. Check your connection or try again soon.'}</div>`;
  };
  nearbyPlaces(p).then(l => finish(true, l, 'OpenStreetMap'), () => finish(false, [], ''));
  wikiNear(p).then(l => finish(true, l, 'Wikipedia'), () => finish(false, [], ''));
}
const wikiCache = new Map();
async function wikiNear(p) {
  const key = p.lat.toFixed(3) + ',' + p.lng.toFixed(3);
  if (wikiCache.has(key)) return wikiCache.get(key);
  const u = `https://en.wikipedia.org/w/api.php?action=query&list=geosearch&gscoord=${p.lat.toFixed(4)}%7C${p.lng.toFixed(4)}&gsradius=5000&gslimit=12&format=json&origin=*`;
  const j = await (await fetch(u, { headers: { Accept: 'application/json' } })).json();
  const list = (j.query?.geosearch || [])
    .filter(x => x.title !== 'Mati, Davao Oriental')
    .map(x => ({ name: x.title, label: 'Landmark', icon: 'star', d: x.dist }))
    .sort((a, b) => a.d - b.d).slice(0, 8);
  wikiCache.set(key, list);
  return list;
}
const areaCache = {};
async function areaLabel() {
  const key = pos.lat.toFixed(3) + ',' + pos.lng.toFixed(3);
  if (key in areaCache) { locArea = areaCache[key]; paintArea(); return; }
  try {
    const r = await fetch(`https://nominatim.openstreetmap.org/reverse?format=jsonv2&zoom=16&addressdetails=1&lat=${pos.lat}&lon=${pos.lng}`, { headers: { Accept: 'application/json' } });
    const j = await r.json(), a = j.address || {};
    areaCache[key] = a.suburb || a.neighbourhood || a.quarter || a.village || a.town || a.city_district || a.city || '';
  } catch { areaCache[key] = ''; }
  if (key === pos.lat.toFixed(3) + ',' + pos.lng.toFixed(3)) { locArea = areaCache[key]; paintArea(); }
}
function paintArea() {
  const el = $('nearArea'); if (!el) return;
  el.innerHTML = `<i class="dot"></i>${locArea ? esc(locArea) + ' · Live' : 'Live nearby'}`;
}
function swap() { [$('from').value, $('to').value] = [$('to').value, $('from').value]; }
async function geocode(q) {
  const u = `https://nominatim.openstreetmap.org/search?format=json&limit=1&countrycodes=ph&q=${encodeURIComponent(q)}`;
  const j = await (await fetch(u, { headers: { Accept: 'application/json' } })).json();
  if (!j.length) throw new Error('Address not found: ' + q + '. Try a nearby landmark or street name.');
  const x = j[0];
  return { lat: +x.lat, lng: +x.lon, label: x.display_name.split(',').slice(0, 3).join(',') };
}
async function findRoutes(fromText, toText) {
  const o = fromText ? await geocode(fromText) : { ...pos, label: uloc ? 'Your location' : 'Mati City center' };
  const d = await geocode(toText);
  const u = `https://router.project-osrm.org/route/v1/driving/${o.lng},${o.lat};${d.lng},${d.lat}?overview=full&geometries=geojson&alternatives=true&steps=true`;
  const j = await (await fetch(u, { headers: { Accept: 'application/json' } })).json();
  if (!j.routes?.length) throw new Error('No driving route found between those points.');
  return j.routes.slice(0, 3).map(x => ({ ...x, _o: o, _d: d }));
}
async function search() {
  const to = $('to').value.trim(), R = $('routes'); if (!to) return R.innerHTML = '<div class="c">Enter a destination.</div>';
  R.innerHTML = '<div class="c">Searching…</div>';
  try {
    window._res = await findRoutes($('from').value.trim(), to);
    R.innerHTML = window._res.map((x, i) => `<div class="rt-card${i === 0 ? ' best' : ''}" onclick="pick(${i})"><div class="rt-top"><div><b class="rt-min">${Math.ceil(x.duration / 60)}<small>min</small></b>${i === 0 ? '<span class="chip ok">Fastest</span>' : ''}</div><span class="rt-km">${(x.distance / 1000).toFixed(1)} km</span></div><div class="rt-via">${ic('nav')}<span>by road · ${x.legs[0].steps.length} turns</span></div><div class="rt-go">View directions ${ic('right')}</div></div>`).join('');
    drawRoute('map2', window._res[0].geometry);
  } catch (e) { R.innerHTML = '<div class="c">' + esc(e.message) + '</div>'; }
}
function pick(i) {
  const x = window._res[i], l = x.legs[0];
  go('trip'); initMap('map3');
  setTimeout(() => drawRoute('map3', x.geometry), 80);
  $('tt').textContent = 'Trip guidance'; $('tsum').textContent = Math.ceil(x.duration / 60) + ' min · ' + (x.distance / 1000).toFixed(1) + ' km';
  $('steps').innerHTML = l.steps.slice(0, 25).map(s => `<div class="step"><i>${ic('nav')}</i><div>${esc(capTag(s.name || s.maneuver?.type || 'continue'))}<small>${esc(capTag(s.maneuver?.type || 'continue'))}</small></div><em>${s.distance ? Math.round(s.distance) + ' m' : ''}</em></div>`).join('') + `<div class="step"><i>${ic('flag')}</i><div>Arrive at ${esc(x._d.label || 'destination')}</div></div>`;
  $('nav').href = `https://www.openstreetmap.org/directions?engine=fossgis_osrm_car&route=${x._o.lat},${x._o.lng};${x._d.lat},${x._d.lng}`;
}

/* ============================ shared UI: dialog + toast ============================ */
function dlg(html, cls) {
  let o = $('dlg');
  if (!o) {
    o = document.createElement('div'); o.id = 'dlg'; o.className = 'dlg';
    o.innerHTML = '<div class="dlg-box" role="dialog" aria-modal="true"></div>';
    o.addEventListener('click', e => { if (e.target === o) closeDlg(); });
    document.body.appendChild(o);
  }
  o.firstChild.className = 'dlg-box' + (cls ? ' ' + cls : '');
  o.firstChild.innerHTML = html; o.classList.add('on');
}
function closeDlg() { const o = $('dlg'); if (o) o.classList.remove('on'); }
document.addEventListener('keydown', e => { if (e.key === 'Escape') closeDlg(); });
let _tt;
function toast(msg, bad) {
  let t = $('toast');
  if (!t) { t = document.createElement('div'); t.id = 'toast'; t.className = 'toast'; t.setAttribute('role', 'status'); document.body.appendChild(t); }
  t.textContent = msg; t.classList.toggle('bad', !!bad); t.classList.add('on');
  clearTimeout(_tt); _tt = setTimeout(() => t.classList.remove('on'), 3200);
}
const clock = t => t ? new Date(t).toLocaleTimeString('en-PH', { hour: 'numeric', minute: '2-digit' }) : '-';
const dayLabel = t => {
  if (!t) return '-';
  const d = new Date(t), n = new Date(), s = x => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const diff = Math.round((s(d) - s(n)) / 864e5);
  return diff === 0 ? 'Today' : diff === 1 ? 'Tomorrow' : d.toLocaleDateString('en-PH', { month: 'short', day: 'numeric' });
};

/* rider (driver) profile shown to commuters */
const RID = new Map();
const initial = s => String(s || '?').trim().charAt(0).toUpperCase();
function phoneHref(value) {
  const phone = String(value || '').replace(/[^\d+]/g, '');
  return phone.startsWith('+') ? '+' + phone.slice(1).replace(/\+/g, '') : phone.replace(/\+/g, '');
}
const until = t => {
  const m = Math.round((new Date(t) - Date.now()) / 6e4);
  if (!Number.isFinite(m)) return '';
  if (m < -5) return 'Departed';
  if (m <= 5) return 'Departing now';
  if (m < 60) return 'in ' + m + ' min';
  if (m < 1440) return 'in ' + Math.round(m / 60) + ' h';
  return dayLabel(t);
};
function riderDlg(key) {
  const x = RID.get(key); if (!x) return;
  const rows = [
    ['bus', 'Vehicle', [x.vehicle_type, x.plate_number].filter(Boolean).join(' · ') || '—'],
    x.vehicle_registration_number ? ['ok', 'Registration no.', x.vehicle_registration_number] : null,
    x.operator_name ? ['user', 'Operator', x.operator_name] : null,
    x.assoc_name ? ['building', 'Association', x.assoc_name] : null,
    x.licence_valid != null ? ['id', 'Driver’s licence', x.licence_valid ? 'Valid' : 'Expired'] : null,
    x.driver_since ? ['calendar', 'With Mati City Transit since', fd(String(x.driver_since).replace(' ', 'T'))] : null
  ].filter(Boolean);
  const verified = x.driver_status === 'active' && x.licence_valid !== 0;
  const book = key[0] === 't' && x.regular_fare != null;
  dlg(`<div class="dlg-h"><h3>Your rider</h3><button class="modal-x" onclick="closeDlg()" aria-label="Close">×</button></div>
  <div class="rd-hero"><div class="rd-av">${esc(initial(x.driver_name))}</div><div><b>${esc(x.driver_name || 'Rider')}</b><div class="rd-tags">${verified ? `<span class="chip ok">Verified rider</span>` : `<span class="chip mu">Unverified</span>`}${x.vehicle_registration_number ? '<span class="chip ok">Approved vehicle</span>' : ''}</div></div></div>
  <div class="stats rd-stats"><div class="stat"><b>${x.trips_done ?? 0}</b><small>Trips done</small></div><div class="stat"><b>${x.passenger_capacity ?? '—'}</b><small>Seats</small></div><div class="stat"><b>${esc(x.vehicle_type || '—')}</b><small>Vehicle</small></div></div>
  <div class="rd-list">${rows.map(r => `<div class="rd-row"><span class="rd-ic">${ic(r[0])}</span><span><small>${r[1]}</small><b>${esc(r[2])}</b></span></div>`).join('')}</div>
  <div class="dlg-act">${book ? `<button class="btn" onclick="closeDlg();bookTrip(${x.trip_id})">Book this trip</button>` : `<button class="btn" onclick="closeDlg()">Close</button>`}</div>`);
}
const cdBox = h => `<div class="cd2">${h}</div>`;
const cdEmpty = (icon, title, text, extra = '') => `<div class="cd2 emptystate">${ic(icon)}<div><b>${title}</b></div><div>${text}</div>${extra}</div>`;

/* ============================ commuter: ride lookup ============================ */

/* ---- passenger location -> which routes operate here ---- */
let RLOC = null, RLOC_ST = 'idle', RMODE = 'near', RROUTES = [], RVIS = [];
let RIDE_FROM = '', RIDE_TO = '', RIDE_ROUTE = '', RIDE_STOP = '';
let RIDE_QUOTE = null, RIDE_QUOTE_PENDING = false, RIDE_QUOTE_ERROR = '', RIDE_QUOTE_SEQ = 0;
const RIDE_SUGGESTIONS = { from: -1, to: -1 };
const RIDE_FARE_BENCHMARK = { fare: 30, distanceMeters: 7178, minimumFare: 9 };
const routeIn = (r, p) => r.area_lat == null || !p || metres(p, { lat: r.area_lat, lng: r.area_lng }) <= r.area_radius_m;
const routeStops = route => String(route && route.route_destination || '').split(',').map(x => x.trim()).filter(Boolean);
const routePlaceKey = place => String(place || '').trim().toLocaleLowerCase();
function rideOsmData() { return window.MATI_OSM_PLACES || { barangays: [], streets: [], landmarks: [] }; }
function allRoutePlaces() {
  return [...new Set(RROUTES.flatMap(r => [r.route_origin, ...routeStops(r)]).filter(Boolean))]
    .sort((a, b) => a.localeCompare(b));
}
function allRidePlaces() {
  const osm = rideOsmData();
  const names = [
    ...allRoutePlaces(),
    ...(window._availableDrivers || []).flatMap(driver => driver.service_areas || []),
    ...(osm.barangays || []).map(x => x.name),
    ...(osm.streets || []).map(x => x.name),
    ...(osm.landmarks || []).flatMap(x => [x.name, ...(x.aliases || [])])
  ].filter(Boolean);
  return [...new Map(names.map(name => [routePlaceKey(name), name])).values()]
    .sort((a, b) => a.localeCompare(b));
}
function rideOsmPoint(place) {
  const key = routePlaceKey(place), osm = rideOsmData();
  const candidates = [
    ...(osm.landmarks || []),
    ...(osm.barangays || []),
    ...(osm.streets || [])
  ];
  const item = candidates.find(x => routePlaceKey(x.name) === key
    || (x.aliases || []).some(alias => routePlaceKey(alias) === key));
  return item ? { lat: Number(item.lat), lng: Number(item.lng), label: item.name } : null;
}
function nearestServiceArea(point) {
  if (!point || !Number.isFinite(point.lat) || !Number.isFinite(point.lng)) return null;
  const areas = (rideOsmData().barangays || []).filter(area => Number.isFinite(Number(area.lat)) && Number.isFinite(Number(area.lng)));
  if (!areas.length) return null;
  return areas.reduce((closest, area) => {
    const distance = metres(point, { lat: Number(area.lat), lng: Number(area.lng) });
    return !closest || distance < closest.distance ? { area, distance } : closest;
  }, null)?.area || null;
}
function rideDriverArea() {
  if (RIDE_FROM) {
    const serviceArea = (window._availableDrivers || [])
      .flatMap(driver => driver.service_areas || [])
      .find(area => routePlaceKey(area) === routePlaceKey(RIDE_FROM));
    if (serviceArea) return { name: serviceArea };
    const barangays = rideOsmData().barangays || [];
    const exact = barangays.find(area => routePlaceKey(area.name) === routePlaceKey(RIDE_FROM));
    if (exact) return exact;
    const point = rideOsmPoint(RIDE_FROM);
    return point ? nearestServiceArea(point) : null;
  }
  return RLOC ? nearestServiceArea(RLOC) : null;
}
function rideRoutesForFrom() {
  if (!RIDE_FROM) return RVIS;
  const place = routePlaceKey(RIDE_FROM);
  return RROUTES.filter(r => routePlaceKey(r.route_origin) === place
    || routeStops(r).some(stop => routePlaceKey(stop) === place));
}
function routeDestinationsHTML(destination) {
  const stops = routeStops({ route_destination: destination });
  if (stops.length <= 1) return esc(stops[0] || '—');
  return `<details class="route-stops"><summary>${stops.length} destinations</summary><ul>${stops.map(stop => `<li>${esc(stop)}</li>`).join('')}</ul></details>`;
}
function officialFareRow(route) {
  const origin = (window.DRIVER_FARE_MATRIX || []).find(x => x.label === route.route_origin);
  return origin && origin.destinations.find(row => row[0] === route.route_destination);
}
function rideScheduledFares(route) {
  const fares = (window._trips || []).filter(t => t.trip_route_id === route.route_id && t.regular_fare != null)
    .map(t => ({ vehicleType: t.vehicle_type, regular: t.regular_fare, discounted: t.discounted_fare }));
  return [...new Map(fares.map(fare => [fare.vehicleType, fare])).values()];
}
function routeFareSummaryHTML(route) {
  const row = officialFareRow(route);
  if (row) return `<details class="route-fare"><summary>4 fuel rates</summary><ul>${row.slice(1).map((fare, i) => `<li>${esc(DRIVER_FUEL_BANDS[i])}: <b>${php(fare)}</b> · discounted ${php(fare * 0.8)}</li>`).join('')}</ul></details>`;
  const today = new Date().toISOString().slice(0, 10);
  const tariffs = ATA.filter(t => t.tariff_route_id === route.route_id && t.tariff_status === 'active'
    && t.effective_date <= today && (!t.expiration_date || t.expiration_date >= today));
  if (!tariffs.length) return '<span class="route-fare-none">Not set</span>';
  return `<details class="route-fare"><summary>${tariffs.length} vehicle fare${tariffs.length === 1 ? '' : 's'}</summary><ul>${tariffs.map(t => `<li>${esc(t.vehicle_type)}: <b>${php(t.regular_fare)}</b> · discounted ${php(t.discounted_fare)}</li>`).join('')}</ul></details>`;
}
function rideFareHTML(route) {
  const row = route && routePlaceKey(route.route_origin) === routePlaceKey(RIDE_FROM)
    ? officialFareRow(route) : null;
  if (row) {
    const origin = (window.DRIVER_FARE_MATRIX || []).find(x => x.label === route.route_origin);
    return `<div class="rd-fare"><div class="rd-fare-head"><b>Official fare</b><small>Per passenger · ${esc(origin.ordinance)}</small></div>
      <div class="rd-fare-bands">${row.slice(1).map((fare, i) => `<div><small>${esc(DRIVER_FUEL_BANDS[i])}</small><b>${php(fare)}</b><small>−20% ${php(fare * 0.8)}</small></div>`).join('')}</div>
      <small>Students, seniors and PWDs: 20% discount. Official matrix rate for this destination category.</small></div>`;
  }
  const scheduledFares = route && routePlaceKey(route.route_origin) === routePlaceKey(RIDE_FROM)
    ? rideScheduledFares(route) : [];
  if (scheduledFares.length) {
    return `<div class="rd-fare"><b>Scheduled-trip fares</b>${scheduledFares.map(fare => `<div class="rd-fare-head"><small>${esc(fare.vehicleType)}</small><b>${php(fare.regular)}</b></div>${fare.discounted != null ? `<small>Discounted fare: ${php(fare.discounted)}</small>` : ''}`).join('')}
      <small>Fare shown from current trip listings. Confirm with the operator before travel.</small></div>`;
  }
  if (RIDE_QUOTE_PENDING) return `<div class="rd-fare"><b>Calculating fare estimate…</b><small>Finding a drivable route between the selected mapped locations.</small></div>`;
  if (RIDE_QUOTE_ERROR) return `<div class="rd-fare rd-fare-error"><b>Could not calculate the fare</b><small>${esc(RIDE_QUOTE_ERROR)}</small></div>`;
  if (RIDE_QUOTE && RIDE_QUOTE.from === RIDE_FROM && RIDE_QUOTE.to === RIDE_TO) {
    return `<div class="rd-fare"><div class="rd-fare-head"><b>Estimated fare · ${php(RIDE_QUOTE.fare)}</b><small>${(RIDE_QUOTE.distance / 1000).toFixed(1)} km by road</small></div>
      <div class="rd-fare-bands"><div><small>Regular · per passenger</small><b>${php(RIDE_QUOTE.fare)}</b><small>Distance estimate</small></div><div><small>With 20% discount</small><b>${php(RIDE_QUOTE.discountedFare)}</b><small>Student, senior, or PWD</small></div></div>
      <small>Estimate scaled by road distance from DORSU to ER Super Mall (₱30 over 7.178 km), rounded to the nearest peso with a ₱9 minimum. The estimate and minimum are not an official universal ordinance fare; actual fare may differ.</small></div>`;
  }
  if (!RIDE_FROM || !RIDE_TO) return `<div class="rd-fare"><b>Fare</b><small>Choose a pickup and destination to view the applicable official fare or calculate a distance estimate.</small></div>`;
  return `<div class="rd-fare"><b>Ready to calculate</b><small>Calculate the road distance and estimate the fare for this street-to-street trip.</small></div>`;
}
function rideStopChoices() {
  if (!RIDE_FROM) return [];
  return rideRoutesForFrom()
    .flatMap(r => routeStops(r).map((stop, index) => ({ route: r, stop, value: `${r.route_id}:${index}` })))
    .filter(x => routePlaceKey(x.stop) !== routePlaceKey(RIDE_FROM));
}
function ridePickFrom(value) {
  RIDE_FROM = String(value || '').trim();
  RIDE_TO = '';
  RIDE_ROUTE = '';
  RIDE_STOP = '';
  RIDE_QUOTE = null;
  RIDE_QUOTE_PENDING = false;
  RIDE_QUOTE_ERROR = '';
  RIDE_QUOTE_SEQ++;
  if ($('rideTo')) $('rideTo').value = '';
  renderRideFare();
  $('locbar').innerHTML = locBar();
  renderAvailableDrivers();
}
function ridePickTo(value) {
  RIDE_TO = String(value || '').trim();
  const choice = rideStopChoices().find(x => routePlaceKey(x.stop) === routePlaceKey(RIDE_TO));
  RIDE_ROUTE = choice ? String(choice.route.route_id) : '';
  RIDE_STOP = choice ? choice.stop : '';
  RIDE_QUOTE = null;
  RIDE_QUOTE_PENDING = false;
  RIDE_QUOTE_ERROR = '';
  RIDE_QUOTE_SEQ++;
  renderRideFare();
  renderAvailableDrivers();
}
function rideClearFrom() {
  RIDE_FROM = '';
  RIDE_TO = '';
  RIDE_ROUTE = '';
  RIDE_STOP = '';
  RIDE_QUOTE = null;
  RIDE_QUOTE_PENDING = false;
  RIDE_QUOTE_ERROR = '';
  RIDE_QUOTE_SEQ++;
  renderRideRoute();
  $('locbar').innerHTML = locBar();
  renderAvailableDrivers();
}
function renderRideFare() {
  const choices = rideStopChoices();
  const selected = choices.find(x => routePlaceKey(x.stop) === routePlaceKey(RIDE_TO));
  if (selected) {
    RIDE_ROUTE = String(selected.route.route_id);
    RIDE_STOP = selected.stop;
  } else {
    RIDE_ROUTE = '';
    RIDE_STOP = '';
  }
  const fare = $('rideFare');
  if (fare) fare.innerHTML = rideFareHTML(selected && selected.route);
}
function renderRideRoute() {
  const from = $('rideFrom'), to = $('rideTo');
  if (!from || !to) return;
  from.value = RIDE_FROM;
  to.value = RIDE_TO;
  renderRideFare();
}
function hideRideSuggestions(which) {
  const list = $('ride' + (which === 'from' ? 'From' : 'To') + 'Suggestions');
  const input = $('ride' + (which === 'from' ? 'From' : 'To'));
  if (list) list.hidden = true;
  if (input) input.setAttribute('aria-expanded', 'false');
  RIDE_SUGGESTIONS[which] = -1;
}
function renderRideSuggestions(which, query) {
  const list = $('ride' + (which === 'from' ? 'From' : 'To') + 'Suggestions');
  const input = $('ride' + (which === 'from' ? 'From' : 'To'));
  if (!list || !input) return;
  const term = String(query || '').trim().toLocaleLowerCase();
  const matches = allRidePlaces().filter(place => !term || place.toLocaleLowerCase().includes(term));
  const starts = matches.filter(place => term && place.toLocaleLowerCase().startsWith(term));
  const choices = [...starts, ...matches.filter(place => !starts.includes(place))].slice(0, 10);
  list.innerHTML = choices.map((place, index) => `<button type="button" role="option" aria-selected="${index === RIDE_SUGGESTIONS[which]}" class="rd-suggestion${index === RIDE_SUGGESTIONS[which] ? ' active' : ''}" data-place="${esc(place)}" onmousedown="event.preventDefault();rideChooseSuggestion(event,'${which}')">${esc(place)}</button>`).join('');
  list.hidden = !choices.length;
  input.setAttribute('aria-expanded', choices.length ? 'true' : 'false');
}
function renderAvailableDrivers() {
  const listEl = $('availableDrivers'), countEl = $('availableDriverCount');
  if (!listEl || !Array.isArray(window._availableDrivers)) return;
  if (window._availableDriversErr) {
    if (countEl) countEl.textContent = '';
    listEl.innerHTML = cdBox(esc(window._availableDriversErr));
    return;
  }
  const area = rideDriverArea();
  if (!area) {
    if (countEl) countEl.textContent = RIDE_FROM ? 'Pickup area not found' : 'Location needed';
    listEl.innerHTML = RIDE_FROM
      ? cdEmpty('locate', 'Choose a listed pickup area', 'Select a suggested street, barangay, or driver service area to find drivers serving that location.')
      : cdEmpty('locate', 'Find drivers near you', 'Allow device location or choose a pickup area to see nearby available drivers.');
    return;
  }
  const drivers = window._availableDrivers.filter(driver =>
    driver.service_areas.some(serviceArea => routePlaceKey(serviceArea) === routePlaceKey(area.name)));
  const areaLabel = RIDE_FROM ? `serving ${area.name}` : `near ${area.name}`;
  if (countEl) countEl.textContent = `${drivers.length} driver${drivers.length === 1 ? '' : 's'} ${areaLabel}`;
  listEl.innerHTML = drivers.length ? drivers.map(driver => {
    const reviews = Array.isArray(driver.reviews) ? driver.reviews : [];
    const reviewCount = Number(driver.review_count) || 0;
    const rating = driver.average_rating == null ? null : Number(driver.average_rating);
    const hasRoute = !!(RIDE_FROM && RIDE_TO);
    const requestPending = !!driver.pending_request_id;
    const activeRides = Number(driver.active_rides) || 0;
    return `<article class="available-driver">
      <div class="available-driver-head">
        <button type="button" class="available-driver-avatar avd-open" onclick="driverModal(${driver.driver_id})" aria-label="View ${esc(driver.driver_name)}’s profile">${driver.profile_photo ? `<img src="${esc(driver.profile_photo)}" alt="">` : esc(initial(driver.driver_name))}</button>
        <div class="available-driver-info"><button type="button" class="avd-open avd-name" onclick="driverModal(${driver.driver_id})" aria-label="View ${esc(driver.driver_name)}’s profile"><b>${esc(driver.driver_name)}</b></button><small>${esc(driver.assoc_name)}</small>
          <small>Service areas: ${esc(driver.service_areas.join(', '))}</small></div>
        <span class="available-pill${activeRides ? ' carrying' : ''}"><i></i>${activeRides ? `Online · ${activeRides} active ride${activeRides === 1 ? '' : 's'}` : 'Available'}</span>
      </div>
      <div class="available-driver-reviews">
        <div class="driver-review-summary">${rating == null || !Number.isFinite(rating) ? 'No ratings yet' : `<span aria-label="${esc(rating)} out of 5 stars">★</span> ${esc(rating)} / 5`}
          <small>${reviewCount} review${reviewCount === 1 ? '' : 's'}</small></div>
        ${reviews.length ? reviews.map(review => `<div class="driver-review">
          <div><b>${esc(review.reviewer_name)}</b><span aria-label="${review.rating} out of 5 stars">${'★'.repeat(review.rating)}</span></div>
          <p>${esc(review.comment)}</p>
        </div>`).join('') : '<small class="driver-no-reviews">No comments yet.</small>'}
      </div>
      <div class="driver-card-actions">
        <button class="btn book-driver-btn" type="button" aria-label="Book driver ${esc(driver.driver_name)}"
          ${hasRoute && !requestPending ? '' : 'disabled'} onclick="bookAvailableDriver(${driver.driver_id})">
          ${requestPending ? 'Request pending' : 'Book'}
        </button>
        <small>${requestPending ? 'See request status in Bookings.' : activeRides ? 'This driver is online and accepting additional requests.' : hasRoute ? 'The driver will confirm your request.' : 'Choose From and Where to first.'}</small>
      </div>
    </article>`;
  }).join('') : cdEmpty('bus', `No available drivers ${areaLabel}`, 'No drivers are available in this service area right now.');
}
function driverModal(driverId) {
  const d = (window._availableDrivers || []).find(x => x.driver_id === driverId);
  if (!d) { toast('This driver is no longer listed. Refresh and try again.', true); return; }
  const reviews = Array.isArray(d.reviews) ? d.reviews : [], areas = Array.isArray(d.service_areas) ? d.service_areas : [];
  const rating = d.average_rating == null ? null : Number(d.average_rating), count = Number(d.review_count) || 0, active = Number(d.active_rides) || 0;
  const hasRoute = !!(RIDE_FROM && RIDE_TO), pending = !!d.pending_request_id, first = String(d.driver_name || 'driver').split(' ')[0];
  const ok = rating != null && Number.isFinite(rating);
  const cta = pending ? ['Request pending', true] : hasRoute ? [`Book ${esc(first)}`, false] : ['Choose pickup & destination', false];
  dlg(`<div class="drv-top"><span class="drv-grab" aria-hidden="true"></span><button class="drv-x" onclick="closeDlg()" aria-label="Close">×</button>
      <div class="drv-photo-wrap"><div class="drv-photo">${d.profile_photo ? `<img src="${esc(d.profile_photo)}" alt="${esc(d.driver_name)}">` : esc(initial(d.driver_name))}</div><i class="drv-online" title="Online"></i></div>
      <h3 class="drv-name">${esc(d.driver_name)}</h3>
      <div class="drv-rate">${ok ? `<span aria-hidden="true">★</span> ${esc(rating.toFixed(1))}<small>${count} review${count === 1 ? '' : 's'}</small>` : 'New driver'}</div>
      <div class="drv-sub">${active ? `Online · carrying ${active} ride${active === 1 ? '' : 's'}` : 'Available now'}</div></div>
    <div class="drv-body">
      <div class="drv-stats"><div><b>${ok ? esc(rating.toFixed(1)) : '—'}</b><small>Rating</small></div><div><b>${count}</b><small>Reviews</small></div><div><b>${areas.length}</b><small>Service areas</small></div></div>
      <div class="drv-sec"><h4>About</h4>
        <div class="drv-row"><span class="drv-ic">${ic('shield')}</span><span><small>Association</small><b>${esc(d.assoc_name || '—')}</b></span></div>
        ${d.operator_name ? `<div class="drv-row"><span class="drv-ic">${ic('user')}</span><span><small>Operator</small><b>${esc(d.operator_name)}</b></span></div>` : ''}
      </div>
      <div class="drv-sec"><h4>Where they drive</h4><div class="drv-areas">${areas.length ? areas.map(a => `<span>${esc(a)}</span>`).join('') : '<small>Not listed yet.</small>'}</div></div>
      <div class="drv-sec"><h4>What riders say</h4>${reviews.length ? reviews.map(r => `<div class="drv-review"><div><b>${esc(r.reviewer_name)}</b><span class="drv-stars" aria-label="${r.rating} out of 5 stars">${'★'.repeat(r.rating)}<i>${'★'.repeat(5 - r.rating)}</i></span></div>${r.comment ? `<p>${esc(r.comment)}</p>` : ''}</div>`).join('') : '<small class="drv-none">No comments yet. Be the first to ride and review.</small>'}</div>
    </div>
    <div class="drv-foot">${hasRoute || pending ? '' : '<small class="drv-hint">Tell us where you’re going to request this driver.</small>'}<button class="btn" type="button" ${cta[1] ? 'disabled' : ''} onclick="driverModalBook(${d.driver_id})">${cta[0]}</button></div>`, 'drv-sheet');
}
function driverModalBook(driverId) {
  closeDlg();
  if (!RIDE_FROM || !RIDE_TO) {
    const el = $(RIDE_FROM ? 'rideTo' : 'rideFrom');
    if (el) { el.scrollIntoView({ behavior: 'smooth', block: 'center' }); setTimeout(() => el.focus({ preventScroll: true }), 350); }
    toast('Choose your pickup and destination first.');
    return;
  }
  bookAvailableDriver(driverId);
}
function bookAvailableDriver(driverId) {
  const driver = (window._availableDrivers || []).find(item => item.driver_id === driverId);
  const area = rideDriverArea();
  if (!driver || !area) { toast('Nearby driver information is no longer available. Refresh and try again.', true); return; }
  if (!RIDE_FROM || !RIDE_TO) { toast('Choose your pickup and destination first.', true); return; }
  if (driver.pending_request_id) { toast('You already have a pending request for this driver.', true); return; }
  const estimatedFare = RIDE_QUOTE && RIDE_QUOTE.from === RIDE_FROM && RIDE_QUOTE.to === RIDE_TO
    ? RIDE_QUOTE.fare : null;
  dlg(`<div class="dlg-h"><h3>Request this driver?</h3><button class="modal-x" onclick="closeDlg()" aria-label="Close">×</button></div>
    <div class="ride-request-summary"><b>${esc(driver.driver_name)}</b><small>${esc(area.name)} · ${esc(driver.assoc_name)}</small>
      <div><span>From</span><b>${esc(RIDE_FROM)}</b></div><div><span>Where to</span><b>${esc(RIDE_TO)}</b></div>
      <div><span>Fare</span><b>${estimatedFare == null ? 'Confirm with driver' : 'Estimated ' + php(estimatedFare)}</b></div>
    </div>
    <p class="dlg-p">This sends a ride request. Your ride is booked only after the driver accepts. Any fare shown is an estimate; confirm the final fare with the driver.</p>
    <div class="err" id="rideRequestError"></div>
    <div class="dlg-act"><button class="ghost" onclick="closeDlg()">Cancel</button><button class="btn" id="rideRequestSubmit" onclick="submitRideRequest(${driverId})">Send request</button></div>`);
}
async function submitRideRequest(driverId) {
  const button = $('rideRequestSubmit'), error = $('rideRequestError');
  button.disabled = true;
  error.textContent = '';
  const area = rideDriverArea();
  const estimatedFare = RIDE_QUOTE && RIDE_QUOTE.from === RIDE_FROM && RIDE_QUOTE.to === RIDE_TO
    ? RIDE_QUOTE.fare : null;
  try {
    await api('ride-requests', {
      method: 'POST',
      body: {
        driver_id: driverId,
        origin: RIDE_FROM,
        destination: RIDE_TO,
        service_area: area && area.name,
        fare_estimate: estimatedFare
      }
    });
    closeDlg();
    toast('Ride request sent. Track it in Bookings.');
    try {
      window._availableDrivers = await api('available-drivers');
      window._availableDriversErr = '';
    } catch (e) { window._availableDriversErr = e.message; }
    renderAvailableDrivers();
  } catch (e) {
    error.textContent = e.message;
    button.disabled = false;
  }
}
function rideSearch(which, value) {
  if (which === 'from') ridePickFrom(value);
  else ridePickTo(value);
  RIDE_SUGGESTIONS[which] = -1;
  renderRideSuggestions(which, value);
}
function rideFocusSearch(which) {
  const input = $('ride' + (which === 'from' ? 'From' : 'To'));
  if (input) renderRideSuggestions(which, input.value);
}
function rideBlurSearch(which) {
  setTimeout(() => hideRideSuggestions(which), 120);
}
function rideKeydown(event, which) {
  const list = $('ride' + (which === 'from' ? 'From' : 'To') + 'Suggestions');
  const options = list ? list.querySelectorAll('.rd-suggestion') : [];
  if (event.key === 'Escape') {
    hideRideSuggestions(which);
    return;
  }
  if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
    if (!options.length) return;
    event.preventDefault();
    const direction = event.key === 'ArrowDown' ? 1 : -1;
    const current = RIDE_SUGGESTIONS[which];
    RIDE_SUGGESTIONS[which] = current < 0
      ? (direction > 0 ? 0 : options.length - 1)
      : (current + direction + options.length) % options.length;
    const input = $('ride' + (which === 'from' ? 'From' : 'To'));
    renderRideSuggestions(which, input.value);
    const active = list.querySelectorAll('.rd-suggestion')[RIDE_SUGGESTIONS[which]];
    if (active) active.scrollIntoView({ block: 'nearest' });
    return;
  }
  if (event.key === 'Enter' && options.length) {
    event.preventDefault();
    const index = RIDE_SUGGESTIONS[which] >= 0 ? RIDE_SUGGESTIONS[which] : 0;
    rideSelectPlace(which, options[index].dataset.place);
  }
}
function rideChooseSuggestion(event, which) {
  rideSelectPlace(which, event.currentTarget.dataset.place);
}
function rideSelectPlace(which, place) {
  const input = $('ride' + (which === 'from' ? 'From' : 'To'));
  if (!input) return;
  input.value = place;
  if (which === 'from') ridePickFrom(place);
  else ridePickTo(place);
  hideRideSuggestions(which);
  if (which === 'from') hideRideSuggestions('to');
}
let rideGeocodeLastAt = 0;
async function geocodeRidePlace(place) {
  const wait = Math.max(0, 1000 - (Date.now() - rideGeocodeLastAt));
  if (wait) await new Promise(resolve => setTimeout(resolve, wait));
  rideGeocodeLastAt = Date.now();
  const query = `${place}, Mati, Davao Oriental, Philippines`;
  const url = `https://nominatim.openstreetmap.org/search?format=jsonv2&limit=1&countrycodes=ph&viewbox=126.1063%2C7.0838%2C126.4882%2C6.1341&bounded=1&q=${encodeURIComponent(query)}`;
  const response = await fetch(url, { headers: { Accept: 'application/json' } });
  if (!response.ok) throw new Error(`OpenStreetMap search failed (${response.status}).`);
  const results = await response.json();
  if (!Array.isArray(results) || !results.length) throw new Error(`Could not find “${place}” in Mati. Try a mapped street, barangay, or nearby landmark.`);
  const point = { lat: Number(results[0].lat), lng: Number(results[0].lon), label: results[0].display_name };
  if (!Number.isFinite(point.lat) || !Number.isFinite(point.lng)) throw new Error(`OpenStreetMap returned no coordinates for “${place}”.`);
  return point;
}
async function rideQuote() {
  const from = RIDE_FROM.trim(), to = RIDE_TO.trim();
  if (!from || !to) {
    RIDE_QUOTE_ERROR = 'Enter both a pickup and destination.';
    renderRideRoute();
    return;
  }
  const matched = rideStopChoices().find(x => routePlaceKey(x.stop) === routePlaceKey(to));
  if (matched && routePlaceKey(matched.route.route_origin) === routePlaceKey(from)
      && (officialFareRow(matched.route) || rideScheduledFares(matched.route).length)) {
    RIDE_QUOTE = null;
    RIDE_QUOTE_ERROR = '';
    renderRideRoute();
    return;
  }
  const token = ++RIDE_QUOTE_SEQ;
  RIDE_QUOTE = null;
  RIDE_QUOTE_ERROR = '';
  RIDE_QUOTE_PENDING = true;
  renderRideRoute();
  try {
    const start = rideOsmPoint(from) || await geocodeRidePlace(from);
    const end = rideOsmPoint(to) || await geocodeRidePlace(to);
    const url = `https://router.project-osrm.org/route/v1/driving/${start.lng},${start.lat};${end.lng},${end.lat}?overview=false&steps=false`;
    const response = await fetch(url, { headers: { Accept: 'application/json' } });
    if (!response.ok) throw new Error(`Road-distance service failed (${response.status}).`);
    const result = await response.json();
    if (result.code !== 'Ok' || !result.routes || !result.routes.length) throw new Error('No drivable route was found between those locations.');
    const distance = Number(result.routes[0].distance);
    if (!Number.isFinite(distance) || distance <= 0) throw new Error('The road-distance service returned an invalid distance.');
    if (token !== RIDE_QUOTE_SEQ || from !== RIDE_FROM || to !== RIDE_TO) return;
    const fare = Math.max(RIDE_FARE_BENCHMARK.minimumFare,
      Math.round(RIDE_FARE_BENCHMARK.fare * distance / RIDE_FARE_BENCHMARK.distanceMeters));
    RIDE_QUOTE = { from, to, distance, fare, discountedFare: Math.round(fare * 0.8 * 100) / 100 };
  } catch (e) {
    if (token === RIDE_QUOTE_SEQ) RIDE_QUOTE_ERROR = e.message || 'Unable to calculate this fare.';
  } finally {
    if (token === RIDE_QUOTE_SEQ) {
      RIDE_QUOTE_PENDING = false;
      renderRideRoute();
    }
  }
}
function getFix(force) {
  return new Promise(res => {
    if (!force && uloc && Date.now() - uloc.at < 6e5) return res({ lat: uloc.lat, lng: uloc.lng });
    if (!navigator.geolocation) { RLOC_ST = 'error'; return res(null); }
    navigator.geolocation.getCurrentPosition(
      p => { onFix(p); res({ lat: p.coords.latitude, lng: p.coords.longitude }); },
      e => { RLOC_ST = e && e.code === 1 ? 'denied' : 'error'; res(null); },
      { enableHighAccuracy: true, timeout: 10000, maximumAge: 60000 });
  });
}
function locBar() {
  const bar = (cls, icon, t, s, btn) => `<div class="loc-bar ${cls}"><span class="lb-i">${ic(icon)}</span><div><b>${t}</b><small>${s}</small></div>${btn || ''}</div>`;
  const hidden = RROUTES.length - RVIS.length;
  if (RIDE_FROM) {
    const matches = rideRoutesForFrom().length;
    const driverArea = rideDriverArea();
    return bar(matches ? 'all' : 'warn', 'pin', 'Pickup location selected',
      `${matches ? `${matches} route${matches === 1 ? '' : 's'} start at or pass this place.` : 'No listed route matches this location yet.'} ${driverArea ? `Drivers serving ${driverArea.name} are shown.` : 'Select a listed pickup area to find drivers that serve it.'}`,
      `<button class="mini" onclick="rideClearFrom()">Clear pickup</button>`);
  }
  if (RMODE === 'all') return bar('all', 'pin', 'Showing all areas', 'Trips from every route in Mati City.', `<button class="mini" onclick="rideNear()">Use my location</button>`);
  if (RLOC_ST === 'busy') return bar('', 'locate', 'Finding your location…', 'Allow location access if your browser asks.');
  if (RLOC) return bar('', 'locate', 'Trips near you', `${RVIS.length} route${RVIS.length === 1 ? ' serves' : 's serve'} your current location${hidden ? ' · ' + hidden + ' in other areas hidden' : ''}.`, `<button class="mini" onclick="rideAll()">Show all areas</button>`);
  return bar('warn', 'no', 'Location is off', (RLOC_ST === 'denied' ? 'Allow location or choose a pickup area to find nearby drivers.' : 'We could not read your location. Choose a pickup area to find nearby drivers.') + ' Showing all routes for now.', `<button class="mini" onclick="rideNear(true)">Try again</button>`);
}
async function rideNear(force) {
  RMODE = 'near'; RLOC_ST = 'busy'; applyArea();
  RLOC = await getFix(force);
  if (RLOC) RLOC_ST = 'ok';
  if (RLOC_ST === 'busy') RLOC_ST = 'error';
  applyArea();
}
function rideAll() { RMODE = 'all'; applyArea(); }
function applyArea() {
  if (!$('rideFrom')) return;
  RVIS = RMODE === 'all' || !RLOC ? RROUTES.slice() : RROUTES.filter(r => routeIn(r, RLOC));
  $('locbar').innerHTML = locBar();
  renderRideRoute();
  renderAvailableDrivers();
}
async function ride() {
  const P = $('rpane'); let routes = [];
  try { routes = await api('routes'); } catch (e) { P.innerHTML = cdBox(esc(e.message)); return; }
  RROUTES = routes;
  P.innerHTML = `<div id="locbar"></div><div class="rd-cols"><div class="rd-left">
  <div class="cd2 rd-pick"><div class="rd-fields">
    <div class="rd-search-wrap"><label for="rideFrom">From</label><input id="rideFrom" type="search" role="combobox" aria-autocomplete="list" aria-expanded="false" aria-controls="rideFromSuggestions" placeholder="Search street or barangay" autocomplete="off" oninput="rideSearch('from',this.value)" onfocus="rideFocusSearch('from')" onblur="rideBlurSearch('from')" onkeydown="rideKeydown(event,'from')"><div id="rideFromSuggestions" class="rd-suggestions" role="listbox" hidden></div></div>
    <div class="rd-search-wrap"><label for="rideTo">Where to</label><input id="rideTo" type="search" role="combobox" aria-autocomplete="list" aria-expanded="false" aria-controls="rideToSuggestions" placeholder="Search street or barangay" autocomplete="off" oninput="rideSearch('to',this.value)" onfocus="rideFocusSearch('to')" onblur="rideBlurSearch('to')" onkeydown="rideKeydown(event,'to')"><div id="rideToSuggestions" class="rd-suggestions" role="listbox" hidden></div></div>
    <div class="rd-fare-action"><button class="btn" type="button" onclick="rideQuote()">Calculate distance &amp; fare</button></div>
    <div id="rideFare" class="rd-fare-wrap"></div>
  </div></div><small class="rd-source">Location data © <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap contributors</a>.</small></div>
    <div class="rd-right"><div class="sec rd-sec"><h2>Available drivers</h2><span id="availableDriverCount">Loading…</span></div><div id="availableDrivers" class="available-driver-list"><div class="emptystate">Loading available drivers…</div></div></div></div>`;
  window._trips = null;
  window._availableDrivers = null;
  window._availableDriversErr = '';
  const tripsP = api('trips').then(t => (window._trips = t), e => { window._trips = []; window._tripsErr = e.message; });
  const driversP = api('available-drivers').then(d => { window._availableDrivers = d; }, e => { window._availableDrivers = []; window._availableDriversErr = e.message; });
  if (RMODE === 'near' && !RLOC) { RLOC_ST = 'busy'; applyArea(); RLOC = await getFix(); if (RLOC) RLOC_ST = 'ok'; else if (RLOC_ST === 'busy') RLOC_ST = 'error'; }
  await Promise.all([tripsP, driversP]);
  applyArea();
  renderAvailableDrivers();
}

let BK = null;
function bookHTML() {
  const t = BK.t, fare = BK.d && t.discounted_fare != null ? t.discounted_fare : t.regular_fare, total = fare * BK.n;
  return `<div class="dlg-h"><h3>Book a seat</h3><button class="modal-x" onclick="closeDlg()" aria-label="Close">×</button></div>
  <div class="bk-sum"><b>${esc(t.route_origin)} → ${esc(t.route_destination)}</b><small>${esc(t.vehicle_type)} · ${esc(t.plate_number)}</small><small class="bk-rider">${ic('user')} Rider: <b>${esc(t.driver_name)}</b> · <a href="#" onclick="riderDlg('t${t.trip_id}');return false">View profile</a></small></div>
  <div class="bk-row"><div><b>Passengers</b><small>${t.available_seats} seat${t.available_seats === 1 ? '' : 's'} available</small></div>
    <div class="stepper"><button onclick="bkStep(-1)" ${BK.n <= 1 ? 'disabled' : ''} aria-label="Fewer passengers">${ic('minus')}</button><output>${BK.n}</output><button onclick="bkStep(1)" ${BK.n >= t.available_seats ? 'disabled' : ''} aria-label="More passengers">${ic('plus')}</button></div></div>
  ${t.discounted_fare != null ? `<label class="bk-row bk-disc"><div><b>Discounted fare</b><small>Student, senior or PWD · ${php(t.discounted_fare)} each</small></div><span class="sw"><input type="checkbox" ${BK.d ? 'checked' : ''} onchange="bkDisc(this.checked)"><i></i></span></label>` : ''}
  <div class="bk-total"><span>${BK.n} × ${php(fare)}</span><b>${php(total)}</b></div>
  <div class="err" id="bkerr"></div>
  <div class="dlg-act"><button class="ghost" onclick="closeDlg()">Cancel</button><button class="btn" id="bkgo" onclick="bkConfirm()">Confirm booking</button></div>`;
}
function bookTrip(id) {
  const t = (window._trips || []).find(x => x.trip_id === id); if (!t) return;
  BK = { t, n: 1, d: false }; dlg(bookHTML());
}
function bkStep(d) { BK.n = Math.min(BK.t.available_seats, Math.max(1, BK.n + d)); dlg(bookHTML()); }
function bkDisc(on) { BK.d = !!on; dlg(bookHTML()); }
async function bkConfirm() {
  const b = $('bkgo'), E = $('bkerr'); b.disabled = true; b.textContent = 'Booking…'; E.textContent = '';
  try {
    const r = await api('bookings', { method: 'POST', body: { trip_id: BK.t.trip_id, passengers: BK.n, discount: BK.d } });
    dlg(`<div class="dlg-ok"><span class="okc">${ic('ok')}</span><h3>You’re booked!</h3><p>${BK.n} seat${BK.n === 1 ? '' : 's'} reserved · Total <b>${php(r.total_fare)}</b></p><button class="btn" onclick="closeDlg();go('tickets')">View my bookings</button><button class="ghost" onclick="closeDlg();loadTrips()">Done</button></div>`);
    BK = null;
  } catch (e) { E.textContent = e.message; b.disabled = false; b.textContent = 'Confirm booking'; }
}

/* ============================ commuter: my bookings ============================ */
const BST = { confirmed: ['ok', 'Confirmed'], cancelled: ['no', 'Cancelled'], completed: ['mu', 'Completed'] };
let BKD = [], RQ = [], BKTAB = 'active';
async function bookings() {
  const P = $('bklist');
  try {
    const [bookings, requests] = await Promise.all([api('bookings'), api('ride-requests')]);
    BKD = bookings;
    RQ = requests;
  } catch (e) { P.innerHTML = cdBox(esc(e.message)); return; }
  renderBookings();
}
function bkTab(t) { BKTAB = t; renderBookings(); }
function bkCard(x) {
  const s = BST[x.booking_status] || ['mu', x.booking_status], n = x.number_of_passengers;
  RID.set('b' + x.booking_id, x);
  const foot = [x.plate_number, x.driver_name].filter(Boolean).map(esc).join(' · ');
  const review = x.booking_status === 'completed'
    ? x.review_id
      ? `<div class="booking-review"><b>Your driver review</b><div class="booking-review-stars" aria-label="${x.review_rating} out of 5 stars">${'★'.repeat(x.review_rating)} <span>${x.review_rating}/5</span></div>${x.review_comment ? `<p>${esc(x.review_comment)}</p>` : ''}</div>`
      : `<button class="mini" style="margin-top:10px" onclick="reviewBooking(${x.booking_id})">Review driver</button>`
    : '';
  return `<article class="tk2 st-${s[0]}"><div class="tk2-main">
    <div class="tk2-head"><b>${esc(x.route_name)}</b><span class="chip ${s[0]}">${esc(s[1])}</span></div>
    <div class="tk2-path"><span><i class="pl-dot"></i>${esc(x.route_origin)}</span><span class="tk2-line"></span><span><i class="pl-pin"></i>${esc(x.route_destination)}</span></div>
    <div class="tk2-info"><span>${ic('clock')} ${ft(x.departure_time)}</span><span>${ic('users')} ${n} passenger${n === 1 ? '' : 's'}</span></div></div>
    <div class="tk2-stub"><small>Total fare</small><b>${php(x.total_fare)}</b>${x.booking_status === 'confirmed' ? `<button class="mini d" onclick="cancelBooking(${x.booking_id})">Cancel</button>` : ''}</div>
    ${foot ? `<div class="tk2-foot">${ic('bus')}<span>${foot}</span><button class="mini" onclick="riderDlg('b${x.booking_id}')">Rider info</button></div>` : ''}${review}</article>`;
}
function renderBookings() {
  const P = $('bklist');
  const requestsHTML = RQ.length ? `<section class="ride-requests-section">
    <div class="ride-requests-heading"><h3>Ride requests</h3><button class="mini" onclick="bookings()">Refresh status</button></div>
    <div class="ride-request-list">${RQ.map(rideRequestCard).join('')}</div>
  </section>` : '';
  if (!BKD.length) {
    P.innerHTML = requestsHTML + (requestsHTML ? '<div class="bk-right">' : '') + cdEmpty('ticket', 'No trip bookings yet', 'Choose From and Where to in Ride to request an available driver.', `<button class="btn" style="max-width:220px;margin:14px auto 0" onclick="go('ride')">Find a driver</button>`) + (requestsHTML ? '</div>' : '');
    return;
  }
  const act = BKD.filter(x => x.booking_status === 'confirmed'), his = BKD.filter(x => x.booking_status !== 'confirmed'), list = BKTAB === 'active' ? act : his;
  P.innerHTML = requestsHTML + `<div class="bk-right"><div class="seg" role="tablist"><button class="${BKTAB === 'active' ? 'a' : ''}" onclick="bkTab('active')">Active <em>${act.length}</em></button><button class="${BKTAB === 'history' ? 'a' : ''}" onclick="bkTab('history')">History <em>${his.length}</em></button></div>`
    + (list.length ? `<div class="tlist">${list.map(bkCard).join('')}</div>` : cdEmpty('ticket', BKTAB === 'active' ? 'No active bookings' : 'No past bookings yet', BKTAB === 'active' ? 'Your confirmed seats will show up here.' : 'Cancelled and completed trips will appear here.')) + `</div>`;
}
function rideRequestCard(request) {
  const status = {
    pending: ['mu', 'Waiting for driver'],
    accepted: ['ok', 'Accepted'],
    declined: ['no', 'Declined'],
    cancelled: ['no', 'Cancelled'],
    completed: ['ok', 'Completed']
  }[request.request_status] || ['mu', request.request_status];
  const fare = request.request_estimated_fare == null ? 'Confirm with driver' : 'Estimated ' + php(request.request_estimated_fare);
  const canCancel = ['pending', 'accepted'].includes(request.request_status);
  const review = request.request_status === 'completed'
    ? request.review_id
      ? `<div class="booking-review"><b>Your driver review</b><div class="booking-review-stars" aria-label="${request.review_rating} out of 5 stars">${'★'.repeat(request.review_rating)} <span>${request.review_rating}/5</span></div>${request.review_comment ? `<p>${esc(request.review_comment)}</p>` : ''}</div>`
      : `<button class="mini" style="margin-top:4px" onclick="reviewRideRequest(${request.request_id})">Review driver</button>`
    : '';
  return `<article class="ride-request-card">
    <div class="ride-request-head"><b>${esc(request.driver_name)}</b><span class="chip ${status[0]}">${status[1]}</span></div>
    <small>${esc(request.assoc_name || 'Driver')} · ${esc(request.request_service_area)}</small>
    <div class="ride-request-route"><span><small>FROM</small><b>${esc(request.request_origin)}</b></span><i>→</i><span><small>WHERE TO</small><b>${esc(request.request_destination)}</b></span></div>
    <div class="ride-request-foot"><span>${fare}</span>${canCancel ? `<button class="mini d" onclick="cancelRideRequest(${request.request_id})">Cancel request</button>` : ''}</div>
    ${review}
  </article>`;
}
function cancelRideRequest(id) {
  dlg(`<div class="dlg-h"><h3>Cancel ride request?</h3><button class="modal-x" onclick="closeDlg()" aria-label="Close">×</button></div>
    <p class="dlg-p">The driver will be notified that you cancelled this request.</p><div class="err" id="rideRequestCancelError"></div>
    <div class="dlg-act"><button class="ghost" onclick="closeDlg()">Keep request</button><button class="btn dng" id="rideRequestCancelButton" onclick="doCancelRideRequest(${id})">Cancel request</button></div>`);
}
async function doCancelRideRequest(id) {
  const button = $('rideRequestCancelButton'), error = $('rideRequestCancelError');
  button.disabled = true;
  try {
    await api('ride-requests/' + id + '/cancel', { method: 'POST', body: {} });
    closeDlg();
    toast('Ride request cancelled.');
    await bookings();
  } catch (e) { error.textContent = e.message; button.disabled = false; }
}
function reviewBooking(id) {
  const booking = BKD.find(x => x.booking_id === id);
  if (!booking || booking.booking_status !== 'completed' || booking.review_id) return;
  driverReviewDialog(booking.driver_name, booking.route_name, 'submitDriverReview', id);
}
function reviewRideRequest(id) {
  const request = RQ.find(x => x.request_id === id);
  if (!request || request.request_status !== 'completed' || request.review_id) return;
  driverReviewDialog(request.driver_name, `${request.request_origin} → ${request.request_destination}`, 'submitRideRequestReview', id);
}
function driverReviewDialog(driverName, details, submitAction, id) {
  dlg(`<div class="dlg-h"><h3>Review your driver</h3><button class="modal-x" onclick="closeDlg()" aria-label="Close">×</button></div>
    <p class="dlg-p">${esc(driverName)} · ${esc(details)}</p>
    <label for="driverReviewRating">Your rating</label><select id="driverReviewRating">${[5, 4, 3, 2, 1].map(n => `<option value="${n}">${'★'.repeat(n)} (${n}/5)</option>`).join('')}</select>
    <label for="driverReviewComment">Brief comment <small>(optional, 280 characters max)</small></label><textarea class="review-comment" id="driverReviewComment" maxlength="280" placeholder="How was your ride?"></textarea>
    <small id="driverReviewCount">0 / 280</small><div class="err" id="driverReviewError"></div>
    <div class="dlg-act"><button class="ghost" onclick="closeDlg()">Cancel</button><button class="btn" id="driverReviewSubmit" onclick="${submitAction}(${id})">Post review</button></div>`);
  $('driverReviewComment').addEventListener('input', event => { $('driverReviewCount').textContent = `${event.target.value.length} / 280`; });
}
async function submitReview(id, path) {
  const button = $('driverReviewSubmit'), error = $('driverReviewError');
  button.disabled = true;
  error.textContent = '';
  try {
    await api(path + '/' + id + '/review', {
      method: 'POST',
      body: { rating: Number($('driverReviewRating').value), comment: $('driverReviewComment').value }
    });
    closeDlg();
    toast('Review posted.');
    await bookings();
  } catch (e) {
    error.textContent = e.message;
    button.disabled = false;
  }
}
function submitDriverReview(id) { return submitReview(id, 'bookings'); }
function submitRideRequestReview(id) { return submitReview(id, 'ride-requests'); }
function cancelBooking(id) {
  dlg(`<div class="dlg-h"><h3>Cancel this booking?</h3><button class="modal-x" onclick="closeDlg()" aria-label="Close">×</button></div><p class="dlg-p">Your seats will be released for other commuters.</p><div class="err" id="cxerr"></div><div class="dlg-act"><button class="ghost" onclick="closeDlg()">Keep booking</button><button class="btn dng" id="cxgo" onclick="doCancel(${id})">Yes, cancel</button></div>`);
}
async function doCancel(id) {
  const b = $('cxgo'); b.disabled = true;
  try { await api('bookings/' + id + '/cancel', { method: 'POST', body: {} }); closeDlg(); toast('Booking cancelled'); bookings(); }
  catch (e) { $('cxerr').textContent = e.message; b.disabled = false; }
}

/* ============================ home: next ride card ============================ */
async function nextRide() {
  const el = $('nextride'); if (!el) return;
  let b = []; try { b = await api('bookings'); } catch { el.innerHTML = ''; return; }
  const up = b.filter(x => x.booking_status === 'confirmed' && new Date(x.departure_time) > Date.now() - 36e5)
    .sort((p, q) => new Date(p.departure_time) - new Date(q.departure_time))[0];
  if (!up) { el.innerHTML = `<div class="nr nr-empty"><div><b>No upcoming rides</b><small>Request a ride from an available driver.</small></div><button class="mini" onclick="go('ride')">Find a driver</button></div>`; return; }
  RID.set('b' + up.booking_id, up);
  el.innerHTML = `<div class="nr"><div class="nr-h"><span>Your next ride</span><em>${esc(until(up.departure_time))}</em></div>
    <b class="nr-r">${esc(up.route_origin)} <i>→</i> ${esc(up.route_destination)}</b>
    <div class="nr-m"><span>${ic('clock')} ${esc(dayLabel(up.departure_time))}, ${esc(clock(up.departure_time))}</span><span>${ic('users')} ${up.number_of_passengers} passenger${up.number_of_passengers === 1 ? '' : 's'}</span></div>
    <button class="nr-rider" onclick="riderDlg('b${up.booking_id}')"><span class="av">${esc(initial(up.driver_name))}</span><span><b>${esc(up.driver_name)}</b><small>${esc(up.vehicle_type)} · ${esc(up.plate_number)}</small></span><span class="tc-rv">Rider info ${ic('right')}</span></button></div>`;
}

/* ============================ home: fare finder (tariff prices) ============================ */
let TAR = null; const FF = { from: '', to: '' };
async function fareFinder() {
  const el = $('fare'); if (!el) return;
  if (!TAR) {
    el.innerHTML = `<div class="ff-h"><span class="ff-i">${ic('ticket')}</span><div><b>Fare finder</b><small>Loading posted fares…</small></div></div>`;
    try { TAR = await api('tariffs'); } catch (e) { el.innerHTML = `<div class="ff-h"><span class="ff-i">${ic('ticket')}</span><div><b>Fare finder</b><small>${esc(e.message)}</small></div></div>`; return; }
  }
  paintFare();
}
function ffLinks(from) {
  const s = new Set();
  TAR.forEach(t => { if (t.route_origin === from) s.add(t.route_destination); if (t.route_destination === from) s.add(t.route_origin); });
  return [...s].sort();
}
function ffSet(k, v) { FF[k] = v; if (k === 'from') FF.to = ''; paintFare(); }
function ffSwap() { if (!FF.to) return; [FF.from, FF.to] = [FF.to, FF.from]; paintFare(); }
function paintFare() {
  const el = $('fare'); if (!el || !TAR) return;
  const head = `<div class="ff-h"><span class="ff-i">${ic('ticket')}</span><div><b>Fare finder</b><small>Posted tariff prices for your trip</small></div></div>`;
  if (!TAR.length) { el.innerHTML = head + `<div class="emptystate">No fares have been published yet.</div>`; return; }
  const points = [...new Set(TAR.flatMap(t => [t.route_origin, t.route_destination]))].sort();
  if (!points.includes(FF.from)) FF.from = points[0];
  const links = ffLinks(FF.from);
  if (!links.includes(FF.to)) FF.to = links[0] || '';
  const seen = new Set(), rows = TAR.filter(t => (t.route_origin === FF.from && t.route_destination === FF.to) || (t.route_origin === FF.to && t.route_destination === FF.from))
    .filter(t => !seen.has(t.vehicle_type) && seen.add(t.vehicle_type));
  const opt = (arr, cur) => arr.map(p => `<option${p === cur ? ' selected' : ''}>${esc(p)}</option>`).join('');
  el.innerHTML = head + `<div class="ff-f">
      <div class="ff-fld"><label for="ffFrom">From</label><div class="sel"><select id="ffFrom" onchange="ffSet('from',this.value)">${opt(points, FF.from)}</select></div></div>
      <button class="pl-swap" onclick="ffSwap()" aria-label="Swap from and to" ${FF.to ? '' : 'disabled'}>${ic('swap')}</button>
      <div class="ff-fld"><label for="ffTo">To</label><div class="sel"><select id="ffTo" onchange="ffSet('to',this.value)">${links.length ? opt(links, FF.to) : '<option>No linked place</option>'}</select></div></div></div>
    <div class="ff-res">${rows.length ? rows.map(t => `<div class="ff-row"><span class="ff-vt"><i>${ic('bus')}</i><b>${esc(t.vehicle_type)}</b></span><span class="ff-p"><b>${php(t.regular_fare)}</b><small>Discounted ${php(t.discounted_fare)}</small></span></div>`).join('') : `<div class="emptystate">No posted fare for this trip yet.</div>`}</div>
    <div class="ff-note">Per passenger · discounted fare is for students, seniors and PWD.</div>`;
}

/* ============================ account + complaints ============================ */
let AVAIL = [];
/* ============================ account: collapsible sections ============================ */
const ACOPEN = new Set();
const acd = (key, icon, title, sub, badge, body) => `<section class="acd${ACOPEN.has(key) ? ' open' : ''}" data-k="${key}">
  <button class="acd-h" onclick="acdTog('${key}')" aria-expanded="${ACOPEN.has(key)}" aria-controls="acd-${key}"><span class="acd-i">${ic(icon)}</span><span class="acd-t"><b>${title}</b><small>${sub}</small></span>${badge != null ? `<em class="acd-b">${badge}</em>` : ''}<span class="acd-c">${ic('chev')}</span></button>
  <div class="acd-body" id="acd-${key}"><div class="acd-in"><div class="acd-pad">${body}</div></div></div></section>`;
function acdTog(k, force) {
  const open = force != null ? force : !ACOPEN.has(k);
  open ? ACOPEN.add(k) : ACOPEN.delete(k);
  const s = document.querySelector(`.acd[data-k="${k}"]`); if (!s) return;
  s.classList.toggle('open', open); s.querySelector('.acd-h').setAttribute('aria-expanded', String(open));
}
async function acct() {
  const [cl, bk] = await Promise.all([api('complaints').catch(() => []), api('bookings').catch(() => [])]);
  $('acc').className = 'profile';
  $('acc').innerHTML = `<div class="av">${esc((me.name || 'U').trim().charAt(0))}</div><div><b>${esc(me.name)}</b><small>${esc(me.email)}</small></div><span class="rolechip">${esc(me.role || 'commuter')}</span>`;
  const spent = bk.filter(b => b.booking_status !== 'cancelled').reduce((s, b) => s + (+b.total_fare || 0), 0);
  $('acstats').innerHTML = `<div class="stat"><b>${bk.length}</b><small>Bookings</small></div><div class="stat"><b>${php(spent)}</b><small>Total fares</small></div><div class="stat"><b>${cl.length}</b><small>Complaints</small></div>`;
  const seen = new Set(), drvOpts = [];
  bk.forEach(b => { if (b.driver_id && !seen.has(b.driver_id)) { seen.add(b.driver_id); drvOpts.push(`<option value="${b.driver_id}">${esc(b.driver_name)} · ${esc(b.plate_number)}</option>`); } });
  const kv = (i, k, v) => `<div class="rd-row"><span class="rd-ic">${ic(i)}</span><span><small>${k}</small><b>${esc(v || '—')}</b></span></div>`;
  const sel = (id, inner) => `<div class="sel"><select id="${id}">${inner}</select></div>`;
  const complaintList = cl.length ? cl.map(c => `<div class="cmt"><div class="ci">${ic('shield')}</div><div class="cm"><b>${esc(c.complaint_type)}</b><small>${esc(c.complaint_description || '')}</small><div class="meta"><span>${fd(c.complaint_date_submitted)}</span><span>·</span><span>Driver: ${c.driver_name ? esc(c.driver_name) : '—'}</span>${c.plate_number ? `<span>·</span><span>${esc(c.plate_number)}</span>` : ''}<span class="chip ${c.complaint_status === 'open' ? 'mu' : 'ok'}">${esc(c.complaint_status)}</span></div></div></div>`).join('') : `<div class="emptystate">${ic('ok')}<div>No complaints filed.</div></div>`;
  $('acct2').innerHTML =
    acd('me', 'user', 'Personal details', 'Your name, contact number and account type', null,
      kv('user', 'Full name', me.name) + kv('shield', 'Email', me.email) + kv('id', 'Account type', capTag(me.role || 'commuter')) + `
      <div class="contact-edit"><label for="commuterContactPhone">Mobile number</label><input id="commuterContactPhone" type="tel" autocomplete="tel" value="${esc(me.phone || '')}" placeholder="09XX XXX XXXX">
        <small>Shown to your driver as soon as you send a ride request or confirm a booking. Driver contact numbers are not shared with clients.</small>
        <div class="err" id="commuterContactPhoneError"></div><button class="mini" onclick="saveContactPhone('commuter')">Save contact number</button></div>`)
    + acd('new', 'edit', 'File a complaint', 'Report a problem with a rider or vehicle', null, `<div class="sub">Attach the rider if it was about a specific trip.</div>
      <label>Rider (optional)</label>${sel('cdrv', `<option value="">— No specific rider —</option>${drvOpts.join('')}`)}
      <label>Type</label>${sel('ct', '<option>Driver behavior</option><option>Overcharging</option><option>Reckless driving</option><option>Vehicle condition</option><option>Other</option>')}
      <label>Details</label><textarea id="cd" placeholder="Tell us what happened…"></textarea>
      <div class="err" id="ce"></div><button class="btn" onclick="fileComplaint()">SUBMIT COMPLAINT</button>`)
    + acd('drivers', 'bus', 'Available riders', 'Riders on upcoming scheduled trips', '…', '<div id="drvlist"><div class="emptystate">Loading riders…</div></div>')
    + acd('mine', 'ticket', 'My complaints', 'Track the status of your reports', cl.length, complaintList)
    + acd('logout', 'out', 'Log out', 'End your current session', null, `<div class="sub">Sign out of your Mati City Transit account.</div><button class="lo-btn" onclick="logout()">Log out</button>`);
  loadDrivers();
}
async function saveContactPhone(role) {
  const field = $(role === 'driver' ? 'driverContactPhone' : 'commuterContactPhone');
  const error = $(role === 'driver' ? 'driverContactPhoneError' : 'commuterContactPhoneError');
  if (!field || !error) return;
  error.textContent = '';
  try {
    const result = await api('profile/contact', { method: 'PATCH', body: { phone: field.value } });
    me = { ...me, phone: result.phone };
    toast('Contact number updated.');
    if (role === 'driver') await dprofile();
    else { ACOPEN.add('me'); await acct(); }
  } catch (e) { error.textContent = e.message; }
}
async function loadDrivers() {
  const el = $('drvlist'); if (!el) return;
  const badge = document.querySelector('.acd[data-k="drivers"] .acd-b');
  let trips = [];
  try { trips = await api('trips'); } catch { el.innerHTML = `<div class="emptystate">Could not load riders right now.</div>`; if (badge) badge.textContent = '–'; return; }
  const seen = new Set(); AVAIL = [];
  trips.forEach(t => { if (!seen.has(t.driver_id)) { seen.add(t.driver_id); AVAIL.push(t); } });
  if (badge) badge.textContent = AVAIL.length;
  if (!AVAIL.length) { el.innerHTML = `<div class="emptystate">${ic('bus')}<div>No riders on scheduled trips yet.</div></div>`; return; }
  el.innerHTML = AVAIL.slice(0, 8).map(t => { RID.set('t' + t.trip_id, t); return `<div class="drv"><div class="av">${esc(initial(t.driver_name))}</div><div class="dm"><b>${esc(t.driver_name)}</b><small>${esc(t.route_name)} · departs ${ft(t.departure_time)}</small><small>${esc(t.plate_number)} · ${esc(t.vehicle_type)} · ${t.available_seats} seat${t.available_seats === 1 ? '' : 's'} left</small></div><div class="drv-a"><button class="mini" onclick="riderDlg('t${t.trip_id}')">Info</button><button class="mini d" onclick="prefillComplaint(${t.driver_id})">Report</button></div></div>`; }).join('');
}
function prefillComplaint(id) {
  acdTog('new', true);
  const sel = $('cdrv'); if (!sel) return;
  if (![...sel.options].some(o => o.value === String(id))) {
    const t = AVAIL.find(x => x.driver_id === id);
    if (t) sel.insertAdjacentHTML('beforeend', `<option value="${id}">${esc(t.driver_name)} · ${esc(t.plate_number)}</option>`);
  }
  sel.value = String(id);
  setTimeout(() => { $('cd').scrollIntoView({ behavior: 'smooth', block: 'center' }); $('cd').focus({ preventScroll: true }); }, 320);
}

async function fileComplaint() {
  const E = $('ce'); E.textContent = '';
  try {
    const drv = $('cdrv').value;
    await api('complaints', { method: 'POST', body: { complaint_type: $('ct').value, complaint_description: $('cd').value.trim(), driver_id: drv ? +drv : null } });
    ACOPEN.add('mine'); $('cd').value = ''; acct(); toast('Complaint submitted. Thank you.');
  } catch (e) { E.textContent = e.message; }
}

/* ============================ driver portal ============================ */
const VS = { pending: ['mu', 'Under review'], approved: ['ok', 'Approved'], rejected: ['no', 'Needs changes'] };
const DOCS = [['d_or', 'Official Receipt (OR)'], ['d_cr', 'Certificate of Registration (CR)'], ['d_dl', 'Driver’s license'], ['d_fr', 'Franchise / CPC / MTOP'], ['d_ins', 'CTPL insurance'], ['d_em', 'Emission / PMVIC certificate'], ['d_ph', 'Vehicle photo']];
const VTYPES = ['BAO2', 'Tricycle', 'Van', 'Motor Cycle', 'Traditional jeepney', 'Modern jeepney (PUV)', 'UV Express', 'Mini-bus', 'Bus'];

/* Profile button beside the bell: the driver's uploaded photo, or their initial */
function dProfileBtn() {
  const b = $('driverProfileBtn'); if (!b) return;
  const photo = DS && DS.driver && DS.driver.driver_profile_photo;
  const name = (DS && DS.profile && DS.profile.name) || (me && me.name) || 'Driver';
  b.innerHTML = photo ? `<img src="${esc(photo)}" alt="">` : `<span>${esc(initial(name))}</span>`;
  b.classList.toggle('on', DTAB === 'profile');
  b.setAttribute('aria-label', `${name}: open your profile`);
  b.setAttribute('aria-current', DTAB === 'profile' ? 'page' : 'false');
}

/* Revenue per day (last 7 days). Earned = completed rides; "still to come" = today's confirmed bookings + accepted on-demand rides. */
function dRevenueDays(s) {
  const parse = v => { if (!v) return null; const t = String(v); const d = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}(:\d{2})?$/.test(t) ? new Date(t.replace(' ', 'T') + 'Z') : new Date(t); return isNaN(d) ? null : d; };
  const key = d => d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
  const todayKey = key(new Date());
  const days = [...Array(7)].map((_, i) => { const d = new Date(); d.setHours(12, 0, 0, 0); d.setDate(d.getDate() - (6 - i)); return { key: key(d), date: d, sched: 0, od: 0, rides: 0, soon: 0, soonCount: 0 }; });
  const by = Object.fromEntries(days.map(x => [x.key, x]));
  (s.bookings || []).forEach(b => {
    const d = parse(b.departure_time), day = d && by[key(d)]; if (!day) return;
    const fare = Number(b.total_fare) || 0;
    if (b.booking_status === 'completed') { day.sched += fare; day.rides++; }
    else if (b.booking_status === 'confirmed' && day.key === todayKey) { day.soon += fare; day.soonCount++; }
  });
  (s.ride_requests || []).forEach(r => {
    const d = parse(r.request_updated_at), day = d && by[key(d)]; if (!day) return;
    const fare = Number(r.request_estimated_fare) || 0;
    if (r.request_status === 'completed') { day.od += fare; day.rides++; }
    else if (r.request_status === 'accepted' && day.key === todayKey) { day.soon += fare; day.soonCount++; }
  });
  return days;
}
function dRevenueHTML(s) {
  const days = dRevenueDays(s), today = days[days.length - 1];
  const total = d => d.sched + d.od, week = days.reduce((n, d) => n + total(d), 0), max = Math.max(1, ...days.map(total));
  const dateLabel = today.date.toLocaleDateString('en-PH', { weekday: 'long', month: 'long', day: 'numeric' });
  return `<div class="box rev-box"><div class="rev-head"><div><small>Today’s revenue</small><b class="rev-total">${php(total(today))}</b><span class="rev-date">${esc(dateLabel)}</span></div>
      <div class="rev-split"><span><i></i>Scheduled trips <b>${php(today.sched)}</b></span><span><i class="od"></i>On-demand rides <b>${php(today.od)}</b></span></div></div>
    <div class="rev-chart" role="img" aria-label="Revenue for the last 7 days">${days.map(d => { const v = total(d), h = Math.max(v ? 8 : 3, Math.round(v / max * 100)); return `<div class="rev-col${d === today ? ' today' : ''}"><span class="rev-val">${v ? php(v) : ''}</span><div class="rev-bar" style="height:${h}%"></div><small>${d === today ? 'Today' : esc(d.date.toLocaleDateString('en-PH', { weekday: 'short' }))}</small></div>`; }).join('')}</div>
    <div class="rev-note">Revenue counts completed rides. On-demand amounts are the estimated fares shown on each request.</div></div>
  <div class="kpis"><div class="kpi"><i>${ic('ok')}</i><small>Completed rides today</small><b>${today.rides}</b></div><div class="kpi"><i>${ic('clock')}</i><small>Still to come today</small><b>${php(today.soon)}</b><em>${today.soonCount} ride${today.soonCount === 1 ? '' : 's'} booked or accepted</em></div><div class="kpi"><i>${ic('chart')}</i><small>Last 7 days</small><b>${php(week)}</b></div></div>`;
}

function dash(t) {
  if (t) DTAB = t;
  if (me && $('dnm')) { $('dnm').textContent = me.name || 'Account'; $('dml').textContent = me.email || ''; $('dav').textContent = String(me.name || 'U').trim().charAt(0); }
  dProfileBtn();
  if (!(DS && DS.driver)) api('driver/state').then(s => { DS = s; dProfileBtn(); }).catch(() => {});
  $('dtabs').innerHTML = [['home', 'chart', 'Dashboard'], ['loc', 'pin', 'Location'], ['veh', 'bus', 'Vehicles'], ['hist', 'ticket', 'History']].map(x => `<button class="${x[0] === DTAB ? 'a' : ''}" onclick="dash('${x[0]}')"><i>${ic(x[1])}</i><span>${x[2]}</span></button>`).join('');
  if (DTAB === 'home') dhome(); else if (DTAB === 'loc') dloc(); else if (DTAB === 'veh') dveh(); else if (DTAB === 'hist') dhist(); else dprofile();
}

const DRIVER_FUEL_BANDS = ['₱40.00–49.99 / Liter', '₱50.00–69.99 / Liter', '₱70.00–89.99 / Liter', '₱90.00–99.99 / Liter'];
let DLOC_ROUTES = [];
function dloc() {
  const P = $('dpane');
  P.innerHTML = `<div class="adm-top"><div><h1>Location</h1><small>Plan a route and estimate the official fare</small></div></div>
    <div class="box dloc-box"><h3>Route planner</h3>
      <div class="dloc-fields"><label>Starting point<input id="dlocFrom" placeholder="Leave blank to use Mati City center" onkeydown="if(event.key==='Enter')dlocSearch()"></label><label>Destination<input id="dlocTo" placeholder="Enter a destination or landmark" onkeydown="if(event.key==='Enter')dlocSearch()"></label></div>
      <div class="dloc-actions"><button class="ghost" onclick="dlocUseLocation()">${ic('locate')} Use my location</button><button class="btn" onclick="dlocSearch()">${ic('search')} Find route</button></div>
      <div class="err" id="dlocError"></div><div class="map dloc-map" id="dlocMap"></div><div id="dlocRoutes"><div class="c">Enter a destination to see the driving distance and route.</div></div><div id="dlocDirections"></div>
    </div>
    <div class="box dfare-box"><div class="dloc-title"><div><h3>Fare calculator &amp; fare list</h3><small>Official Mati City tricycle fare matrices</small></div><span class="chip mu">20% discount</span></div>
      <p class="dloc-note">Choose the fare origin and fuel-price band. The map shows driving distance; the ordinance sets fares by origin and destination category rather than per kilometer.</p>
      <div class="dloc-fields dloc-fare-fields"><label>Fare origin<select id="dFareOrigin" onchange="dFareRender()">${window.DRIVER_FARE_MATRIX.map(x => `<option value="${x.id}">${esc(x.label)}</option>`).join('')}</select></label><label>Fuel price per liter<select id="dFareBand" onchange="dFareRender()"><option value="">Select current band</option>${DRIVER_FUEL_BANDS.map((x, i) => `<option value="${i}">${x}</option>`).join('')}</select></label><label>Destination category<select id="dFareDestination" onchange="dFareRender()"><option value="">Select destination category</option></select></label><label>Passengers<input id="dFarePassengers" type="number" min="1" max="99" value="1" oninput="dFareRender()"></label></div>
      <label class="dloc-discount"><input id="dFareDiscount" type="checkbox" onchange="dFareRender()"> Apply 20% student, senior citizen, or PWD discount</label>
      <div id="dFareEstimate" class="dFareEstimate"></div><div id="dFareTable" class="dFareTable"></div>
    </div>`;
  initMap('dlocMap');
  dFareRender();
}
async function dlocUseLocation() {
  const E = $('dlocError');
  if (!navigator.geolocation) { E.textContent = 'This browser does not support location access.'; return; }
  E.textContent = 'Getting your location…';
  navigator.geolocation.getCurrentPosition(p => {
    pos = { lat: p.coords.latitude, lng: p.coords.longitude };
    uloc = { ...pos, at: Date.now() }; store.set('uloc', uloc);
    $('dlocFrom').value = 'My current location';
    E.textContent = 'Current location set as the starting point.';
    if (maps.dlocMap) { maps.dlocMap.setView(pos, 16); mapDots.dlocMap.setLatLng(pos); }
  }, e => {
    E.textContent = e.code === 1 ? 'Location permission was denied. You can enter a starting point instead.' : 'Could not get your location. You can enter a starting point instead.';
  }, { enableHighAccuracy: true, timeout: 12000, maximumAge: 60000 });
}
async function dlocSearch() {
  const from = $('dlocFrom').value.trim(), to = $('dlocTo').value.trim(), R = $('dlocRoutes'), E = $('dlocError');
  E.textContent = '';
  if (!to) { R.innerHTML = '<div class="c">Enter a destination.</div>'; return; }
  R.innerHTML = '<div class="c">Finding a driving route…</div>';
  try {
    DLOC_ROUTES = await findRoutes(from === 'My current location' ? '' : from, to);
    R.innerHTML = DLOC_ROUTES.map((x, i) => `<button class="dloc-route${i === 0 ? ' best' : ''}" onclick="dlocSelectRoute(${i})"><span><b>${i === 0 ? 'Fastest route' : 'Alternative route'}</b><small>${Math.ceil(x.duration / 60)} min · ${x.legs[0].steps.length} turns</small></span><strong>${(x.distance / 1000).toFixed(1)} km</strong></button>`).join('');
    dlocSelectRoute(0);
  } catch (e) { R.innerHTML = `<div class="c">${esc(e.message)}</div>`; }
}
function dlocSelectRoute(i) {
  const x = DLOC_ROUTES[i]; if (!x) return;
  drawRoute('dlocMap', x.geometry);
  document.querySelectorAll('.dloc-route').forEach((el, n) => el.classList.toggle('best', n === i));
  const directions = $('dlocDirections');
  if (!directions) return;
  directions.innerHTML = `<div class="dloc-directions"><div class="dloc-summary"><b>${Math.ceil(x.duration / 60)} min</b><span>${(x.distance / 1000).toFixed(1)} km · ${x.legs[0].steps.length} turns</span></div><ol>${x.legs[0].steps.slice(0, 25).map(s => `<li>${esc(capTag(s.name || s.maneuver?.type || 'Continue'))}<small>${esc(capTag(s.maneuver?.type || 'Continue'))}${s.distance ? ` · ${Math.round(s.distance)} m` : ''}</small></li>`).join('')}</ol><a class="btn dloc-start" id="dlocStart" target="_blank" rel="noopener">${ic('nav')} Start navigation</a></div>`;
  $('dlocStart').href = `https://www.openstreetmap.org/directions?engine=fossgis_osrm_car&route=${x._o.lat},${x._o.lng};${x._d.lat},${x._d.lng}`;
}
function dFareRender() {
  const originEl = $('dFareOrigin'), bandEl = $('dFareBand'), destEl = $('dFareDestination'), tableEl = $('dFareTable'), estimateEl = $('dFareEstimate');
  if (!originEl || !bandEl || !destEl || !tableEl || !estimateEl) return;
  const origin = window.DRIVER_FARE_MATRIX.find(x => x.id === originEl.value);
  const selectedDestination = destEl.value;
  destEl.innerHTML = '<option value="">Select destination category</option>' + origin.destinations.map((x, i) => `<option value="${i}">${esc(x[0])}</option>`).join('');
  if (selectedDestination !== '') destEl.value = selectedDestination;
  const band = bandEl.value === '' ? -1 : Number(bandEl.value);
  const count = Math.max(1, Math.min(99, Number($('dFarePassengers').value) || 1));
  $('dFarePassengers').value = count;
  const fareRow = band >= 0 && destEl.value !== '' ? origin.destinations[Number(destEl.value)] : null;
  if (fareRow) {
    const regular = fareRow[band + 1], perPassenger = $('dFareDiscount').checked ? regular * 0.8 : regular;
    estimateEl.innerHTML = `<b>Estimated ${$('dFareDiscount').checked ? 'discounted ' : ''}fare: ${php(perPassenger * count)}</b><small>${php(perPassenger)} per passenger · ${count} passenger${count === 1 ? '' : 's'} · ${esc(fareRow[0])}</small>`;
  } else {
    estimateEl.innerHTML = '<span>Select a fuel-price band and destination category to calculate the fare.</span>';
  }
  tableEl.innerHTML = `<div class="dFareTable-scroll"><table><thead><tr><th>Destination category</th>${DRIVER_FUEL_BANDS.map(x => `<th>${x}</th>`).join('')}</tr></thead><tbody>${origin.destinations.map((x, i) => `<tr class="${destEl.value === String(i) ? 'selected' : ''}" onclick="dFareChoose(${i})"><td>${esc(x[0])}</td>${x.slice(1).map((v, j) => `<td>${php(v)}${$('dFareDiscount').checked ? `<small>${php(v * 0.8)} discounted</small>` : ''}</td>`).join('')}</tr>`).join('')}</tbody></table></div><small class="dFareSource">${esc(origin.ordinance)} · Rates shown per fare matrix. Select a row to estimate the total.</small>`;
}
function dFareChoose(i) {
  const destEl = $('dFareDestination');
  if (destEl) { destEl.value = String(i); dFareRender(); }
}
async function dprofile() {
  const P = $('dpane');
  let p = me || {};
  try {
    const state = await api('driver/state');
    DS = state; dProfileBtn();
    p = state.profile || p;
  } catch (e) { P.innerHTML = box(esc(e.message)); return; }
  const row = (icon, label, value) => `<div class="rd-row"><span class="rd-ic">${ic(icon)}</span><span><small>${label}</small><b>${esc(value || '—')}</b></span></div>`;
  const photo = DS.driver && DS.driver.driver_profile_photo;
  const profile = `<div class="profile"><div class="av d-profile-avatar">${photo ? `<img src="${esc(photo)}" alt="">` : esc(initial(p.name || 'D'))}</div><div><b>${esc(p.name || 'Driver')}</b><small>${esc(p.email || '')}</small></div><span class="rolechip">Driver</span></div>
      <div class="driver-photo-tools"><input id="dProfilePhoto" type="file" accept="image/*"><button class="mini" onclick="dPhotoUpload()">Upload photo</button>${photo ? '<button class="mini d" onclick="dPhotoRemove()">Remove photo</button>' : ''}</div>
      <small>Optional JPEG, PNG, or WebP profile photo (up to 500 KB after compression).</small><div class="err" id="dProfilePhotoError"></div>
      ${row('user','Full name',p.name)}${row('mail','Email address',p.email)}
      <div class="contact-edit"><label for="driverContactPhone">Contact number</label><input id="driverContactPhone" type="tel" autocomplete="tel" value="${esc(p.phone || '')}" placeholder="09XX XXX XXXX">
        <small>Your contact number is kept private from clients; your name and public driver profile remain visible.</small>
        <div class="err" id="driverContactPhoneError"></div><button class="mini" onclick="saveContactPhone('driver')">Save contact number</button></div>
      ${row('map-pin','Address',p.address)}${row('id','Driver licence number',p.licence)}${row('calendar','Licence expiry',p.licence_expiry)}${row('bus','Operator',p.operator_name)}${row('shield','Account status',p.status)}${row('clock','Date registered',p.created)}`;
  const password = `<div class="fg"><div><label>Current password</label><input id="dpw_current" type="password" autocomplete="current-password"></div><div><label>New password</label><input id="dpw_new" type="password" autocomplete="new-password"></div><div><label>Confirm new password</label><input id="dpw_confirm" type="password" autocomplete="new-password"></div></div><div class="err" id="dpw_error"></div><button class="btn" onclick="dpassword()">UPDATE PASSWORD</button>`;
  const logoutSection = `<div class="sub">Sign out of your Mati City Transit driver account.</div><button class="lo-btn" onclick="logout()">Log out</button>`;
  P.innerHTML = `<div class="adm-top"><div><h1>Profile</h1><small>Manage your photo, details, password, and session</small></div></div>
    ${acd('driver-profile', 'user', 'Profile', 'Your personal and driver details', null, profile)}
    ${acd('driver-password', 'shield', 'Password', 'Change your sign-in password', null, password)}
    ${acd('driver-logout', 'out', 'Log out', 'End your current session', null, logoutSection)}`;
}
async function dPhotoUpload() {
  const error = $('dProfilePhotoError'), file = $('dProfilePhoto').files[0];
  error.textContent = '';
  if (!file) { error.textContent = 'Choose a photo first.'; return; }
  if (!file.type.startsWith('image/')) { error.textContent = 'Choose an image file.'; return; }
  if (file.size > 12 * 1024 * 1024) { error.textContent = 'Choose an image smaller than 12 MB.'; return; }
  try {
    const photo = await readDoc(file);
    if (photo.data.length > 500000) { error.textContent = 'The compressed photo is too large. Choose a smaller image.'; return; }
    await api('driver/profile-photo', { method: 'PATCH', body: { photo: photo.data } });
    toast('Profile photo updated.');
    await dprofile();
  } catch (e) { error.textContent = e.message; }
}
async function dPhotoRemove() {
  try {
    await api('driver/profile-photo', { method: 'PATCH', body: { photo: null } });
    toast('Profile photo removed.');
    await dprofile();
  } catch (e) { toast(e.message, true); }
}
async function dpassword() {
 const error = $('dpw_error');
 error.textContent = '';
 const current_password = $('dpw_current').value, new_password = $('dpw_new').value;
 if (new_password !== $('dpw_confirm').value) { error.textContent = 'New passwords do not match.'; return; }
 try {
   await api('driver/password', { method: 'PATCH', body: { current_password, new_password } });
   ['dpw_current', 'dpw_new', 'dpw_confirm'].forEach(id => { $(id).value = ''; });
   toast('Password updated.');
 } catch (e) { error.textContent = e.message; }
}
function tripButtons(t) {
  const b = [];
  if (t.trip_status === 'scheduled') b.push(`<button class="mini" onclick="setTrip(${t.trip_id},'ongoing')">Start trip</button>`);
  if (t.trip_status === 'ongoing') b.push(`<button class="mini" onclick="setTrip(${t.trip_id},'completed')">Complete</button>`);
  if (['scheduled', 'ongoing'].includes(t.trip_status)) b.push(`<button class="mini d" onclick="setTrip(${t.trip_id},'cancelled')">Cancel</button>`);
  return b.join('');
}
function driverRideRequestCard(request) {
  const status = {
    pending: ['mu', 'Needs your response'],
    accepted: ['ok', 'Accepted'],
    declined: ['no', 'Declined'],
    cancelled: ['no', 'Cancelled'],
    completed: ['ok', 'Completed']
  }[request.request_status] || ['mu', request.request_status];
  const fare = request.request_estimated_fare == null ? 'Confirm fare with commuter' : 'Estimated ' + php(request.request_estimated_fare);
  const commuterPhone = phoneHref(request.commuter_phone);
  const actions = request.request_status === 'pending'
    ? `<div class="ride-request-actions"><button class="mini" onclick="setRideRequestStatus(${request.request_id},'accepted')">Accept</button><button class="mini d" onclick="setRideRequestStatus(${request.request_id},'declined')">Decline</button></div>`
    : request.request_status === 'accepted'
      ? `<div class="ride-request-actions"><button class="mini" onclick="setRideRequestStatus(${request.request_id},'completed')">Mark completed</button></div>` : '';
  return `<article class="ride-request-card">
    <div class="ride-request-head"><b>${esc(request.commuter_firstname + ' ' + request.commuter_lastname)}</b><span class="chip ${status[0]}">${status[1]}</span></div>
    <small>Pickup area: ${esc(request.request_service_area)}</small>
    <div class="ride-request-route"><span><small>FROM</small><b>${esc(request.request_origin)}</b></span><i>→</i><span><small>WHERE TO</small><b>${esc(request.request_destination)}</b></span></div>
    <div class="ride-request-foot"><span>${fare}</span>${actions}</div>
    <div class="ride-request-contact">
      ${commuterPhone ? `<a class="mini" href="tel:${esc(commuterPhone)}">Call passenger · ${esc(request.commuter_phone)}</a>` : '<small>Passenger has not added a contact number.</small>'}
    </div>
  </article>`;
}
async function setRideRequestStatus(id, status) {
  try {
    await api('ride-requests/' + id + '/status', { method: 'PATCH', body: { status } });
    if (status === 'completed') {
      toast('Ride completed. Added to History.');
      dash('hist');
    } else await dhome();
  } catch (e) { toast(e.message, true); }
}
async function dhome() {
  const P = $('dpane');
  let s;
  try { s = await api('driver/state'); } catch (e) { P.innerHTML = box(esc(e.message)); return; }
  DS = s; dProfileBtn();
  const areas = s.association?.service_areas || [];
  const rideRequests = Array.isArray(s.ride_requests) ? s.ride_requests : [];
  const activeRequests = rideRequests.filter(request => ['pending', 'accepted'].includes(request.request_status));
  const available = !!(s.driver && s.driver.driver_available);
  const canToggle = !!(s.association && s.association.registration_status === 'active' && areas.length);
  const canChangeAvailability = !!(s.driver && s.driver.driver_status === 'active');
  const availabilityActionDisabled = !canChangeAvailability || (!available && !canToggle);
  P.innerHTML = `<div class="adm-top"><div><h1>Dashboard</h1><small>Your earnings today and your availability</small></div></div>
  <div class="op-hero"><div class="op-av">${esc(String(s.operator?.operator_name || me.name || 'D').trim().charAt(0))}</div><div class="op-t"><b>${esc(me.name || 'Driver')}</b><small>${esc(s.association?.assoc_name || s.operator?.operator_name || 'No TODA assigned')}</small></div><span class="rolechip">Driver</span></div>
  <div class="dash-grid"><div class="dash-main">${dRevenueHTML(s)}</div><div class="dash-side">
  <div class="box"><div class="availability-row"><div><h3>Driver availability</h3><div class="availability-state${available ? ' on' : ''}"><i></i>${available ? 'Available to commuters now' : 'Not currently visible to commuters'}</div></div>
    <button id="driverAvailabilityAction" class="availability-action${available ? ' pause' : ' online'}" onclick="dAvailability(${!available})"${availabilityActionDisabled ? ' disabled' : ''}>${available ? 'Pause requests' : 'Go online'}</button></div>
    <div class="availability-hint">Stay online to receive additional requests while carrying passengers. Turn this off to hide from commuters.</div>
    ${areas.length ? `<div class="availability-areas"><b>${esc(s.association.assoc_name)} activity areas:</b> ${esc(areas.join(', '))}</div>` : `<div class="err">An administrator must assign you to an active TODA with service areas before you can appear to commuters.</div>`}
    ${!canToggle && areas.length ? `<div class="err">Your TODA must be active before you can appear to commuters.</div>` : ''}
  </div>
  <div class="box"><div class="ride-requests-heading"><h3>On-demand ride requests</h3><small class="driver-live-status" id="driverLiveStatus" role="status" aria-live="polite">Connecting to live updates…</small><button class="mini" onclick="pollDriverLiveUpdates()">Refresh</button></div>
    ${activeRequests.length ? `<div class="ride-request-list" id="driverRideRequests">${activeRequests.map(driverRideRequestCard).join('')}</div>` : `<div id="driverRideRequests">${empty('No active ride requests. Completed rides appear in History.')}</div>`}</div></div></div>`;
}
async function dAvailability(available) {
  const control = $('driverAvailabilityAction');
  if (control) control.disabled = true;
  try {
    await api('driver/availability', { method: 'PATCH', body: { available } });
    await dhome();
  } catch (e) {
    if (control) control.disabled = false;
    toast(e.message, true);
  }
}
async function addTrip() {
  const E = $('tr_e'); E.textContent = '';
  const dep = $('tr_dep').value, arr = $('tr_arr').value;
  if (!dep) return E.textContent = 'Choose a departure time.';
  try { await api('trips', { method: 'POST', body: { route_id: +$('tr_route').value, vehicle_id: +$('tr_veh').value, departure_time: dep, arrival_time: arr || null, available_seats: +$('tr_seats').value } }); toast('Trip scheduled'); dhome(); }
  catch (e) { E.textContent = e.message; }
}
async function setTrip(id, st) {
  try {
    await api('trips/' + id + '/status', { method: 'PATCH', body: { status: st } });
    if (st === 'completed') {
      toast('Trip completed. Added to History.');
      dash('hist');
    } else await dhome();
  } catch (e) { toast(e.message, true); }
}
async function dhist() {
  const P = $('dpane'); let t = [], rides = [];
  try {
    const [trips, state] = await Promise.all([api('driver/trips'), api('driver/state')]);
    t = trips;
    rides = (state.ride_requests || []).filter(x => ['completed', 'cancelled', 'declined'].includes(x.request_status));
  } catch (e) { P.innerHTML = box(esc(e.message)); return; }
  const rideStatus = { completed: ['ok', 'Completed'], cancelled: ['no', 'Cancelled'], declined: ['mu', 'Declined'] };
  P.innerHTML = `<div class="adm-top"><div><h1>History</h1><small>Your completed and cancelled rides and trips</small></div></div>
    <div class="box"><h3>On-demand rides</h3>${rides.length ? `<table>${thead(['Date', 'Passenger', 'From', 'Where to', 'Service area', 'Fare', 'Status'])}${rides.map(x => { const status = rideStatus[x.request_status]; return `<tr><td>${ft(x.request_updated_at)}</td><td>${esc(x.commuter_firstname + ' ' + x.commuter_lastname)}</td><td>${esc(x.request_origin)}</td><td>${esc(x.request_destination)}</td><td>${esc(x.request_service_area)}</td><td>${x.request_estimated_fare == null ? '—' : php(x.request_estimated_fare)}</td><td><span class="chip ${status[0]}">${status[1]}</span></td></tr>`; }).join('')}</table>` : empty('No completed or cancelled on-demand rides yet.')}</div>
    <div class="box"><h3>Scheduled trips</h3>${t.length ? `<table>${thead(['Departure', 'Route', 'Vehicle', 'Bookings', 'Status'])}${t.map(x => `<tr><td>${ft(x.departure_time)}</td><td>${esc(x.route_name)}</td><td>${esc(x.plate_number)}</td><td>${x.bookings}</td><td><span class="chip ${x.trip_status === 'completed' ? 'ok' : x.trip_status === 'cancelled' ? 'no' : 'mu'}">${esc(x.trip_status)}</span></td></tr>`).join('')}</table>` : empty('No trips yet.')}</div>`;
}

async function dveh() {
  const P = $('dpane'); let v = [];
  try { v = await api('vehicles'); } catch (e) { P.innerHTML = box(esc(e.message)); return; }
  DS.vehicles = v;
  P.innerHTML = `<div class="adm-top"><div><h1>My vehicles</h1><small>Register and renew your vehicles</small></div><button class="btn" style="width:auto;margin:0;padding:0 20px" onclick="vform()">${ic('plus')} Register vehicle</button></div>` + (v.map(x => { const s = VS[x.status] || ['mu', x.status]; return `<div class="vc2"><div class="vc2-i">${ic('bus')}</div><div class="vc2-m"><div class="row"><b>${esc(x.plate)}</b><span class="chip ${s[0]}">${s[1]}</span></div><small>${esc(x.vtype)} · ${x.capacity} seat${x.capacity === 1 ? '' : 's'}</small>${x.regno ? `<div class="vc2-r">${ic('ok')} Registration no. <b>${esc(x.regno)}</b></div>` : ''}<button class="mini" onclick="vform(${x.id})">${x.status === 'rejected' ? 'Fix & resubmit' : 'Edit / renew'}</button></div></div>`; }).join('') || box('No vehicles registered yet. Press “Register vehicle” to begin.'));
}
function vform(id) {
  const v = id ? DS.vehicles.find(x => x.id === id) : null, d = v || {};
  $('dpane').innerHTML = `<div class="adm-top"><h1>${v ? 'Edit' : 'Register'} vehicle</h1><button class="lnk" onclick="dash('veh')">Cancel</button></div>
  <div class="box"><h3>Vehicle</h3><div class="fg"><div><label>Vehicle type *</label><select id="v_type">${VTYPES.map(t => `<option${d.vtype === t ? ' selected' : ''}>${t}</option>`).join('')}</select></div><div><label>Plate number *</label><input id="v_plate" value="${esc(d.plate || '')}"></div><div><label>Passenger capacity *</label><input id="v_cap" type="number" min="1" max="80" value="${d.capacity || ''}"></div>${me.role === 'driver' ? `<div><label>Driver’s licence no.</label><input id="v_lic" value="${esc(me.licence || '')}"></div><div><label>Licence expiry</label><input id="v_licx" type="date" value="${esc(me.licence_expiry || '')}"></div>` : ''}</div>
    <div class="vehicle-photo-upload"><label for="d_ph">Vehicle picture ${v ? '' : '*'}</label><input type="file" id="d_ph" accept="image/*" onchange="previewVehiclePhoto(this)">${v?.docs?.includes('d_ph') ? `<small>Photo already on file. <button class="lnk" type="button" onclick="viewDoc(${v.id},'d_ph')">View current photo</button></small>` : '<small>Upload a clear photo of the vehicle.</small>'}<div id="vPhotoPreview"></div></div>
  </div>
  <div class="box"><h3>Documents <small style="font-weight:400;color:var(--mut)">(photo or PDF, PDFs up to 1 MB)</small></h3><div class="fg">${DOCS.filter(([k]) => k !== 'd_ph').map(([k, l]) => `<div><label>${l}${v ? '' : ' *'}</label><input type="file" id="${k}" accept="image/*,.pdf">${v?.docs?.includes(k) ? '<small style="color:var(--green)">On file. Choose a new file to replace.</small>' : ''}</div>`).join('')}</div></div>
  <label style="font-weight:400"><input type="checkbox" id="v_ok"> I declare that the details above are true.</label><div class="err" id="v_e"></div><button class="btn" onclick="vsave(${id || 0})">${v ? 'RESUBMIT FOR REVIEW' : 'SUBMIT REGISTRATION'}</button>`;
  scrollTo(0, 0);
}
const readDoc = f => new Promise((res, rej) => {
  const r = new FileReader(); r.onerror = () => rej(new Error('Could not read ' + f.name)); r.onload = () => {
    if (!f.type.startsWith('image/')) { if (f.type !== 'application/pdf') return rej(new Error(f.name + ': use a photo or PDF.')); if (f.size > 1e6) return rej(new Error(f.name + ': PDF must be under 1 MB.')); return res({ name: f.name, data: r.result }); }
    const im = new Image(); im.onload = () => { const s = Math.min(1, 1400 / Math.max(im.width, im.height)), c = document.createElement('canvas'); c.width = Math.round(im.width * s); c.height = Math.round(im.height * s); c.getContext('2d').drawImage(im, 0, 0, c.width, c.height); res({ name: f.name, data: c.toDataURL('image/jpeg', .72) }); }; im.onerror = () => rej(new Error(f.name + ' is not a valid image.')); im.src = r.result;
  }; r.readAsDataURL(f);
});
async function previewVehiclePhoto(input) {
  const preview = $('vPhotoPreview'), file = input.files[0];
  if (!preview) return;
  preview.innerHTML = '';
  if (!file) return;
  if (!file.type.startsWith('image/')) {
    preview.innerHTML = '<div class="err">Choose an image file for the vehicle picture.</div>';
    input.value = '';
    return;
  }
  try {
    const photo = await readDoc(file);
    preview.innerHTML = `<img src="${esc(photo.data)}" alt="Vehicle photo preview">`;
  } catch (e) { preview.innerHTML = `<div class="err">${esc(e.message)}</div>`; }
}
async function vsave(id) {
  const E = $('v_e'); E.textContent = '';
  const body = { vehicle_type: $('v_type').value, plate_number: $('v_plate').value, passenger_capacity: +$('v_cap').value, docs: {} };
  if ($('v_lic')) body.driver_licence_number = $('v_lic').value;
  if ($('v_licx')) body.driver_licence_expiration = $('v_licx').value;
  for (const [k] of DOCS) { const f = $(k).files[0]; if (f) try { body.docs[k] = await readDoc(f); } catch (e) { return E.textContent = e.message; } }
  if (!id && DOCS.some(([k]) => !body.docs[k])) return E.textContent = 'Please attach all 7 documents.';
  if (!$('v_ok').checked) return E.textContent = 'Please tick the declaration.';
  try { await api(id ? 'vehicles/' + id : 'vehicles', { method: id ? 'PUT' : 'POST', body }); DTAB = 'veh'; dash('veh'); } catch (e) { E.textContent = e.message; }
}
async function viewDoc(id, k) { try { const r = await api('vehicles/' + id + '/doc/' + k), b = await (await fetch(r.data)).blob(); window.open(URL.createObjectURL(b)); } catch (e) { toast(e.message, true); } }

/* ============================ admin portal ============================ */
const ASUB = { over: 'Who is on the platform and what needs your attention', veh: 'Review vehicle registrations and documents', routes: 'Routes, service areas and fares', ops: 'Associations and operators', profile: 'Your account, users, staff, complaints and notifications' };
const AT = [['over', 'chart', 'Overview'], ['veh', 'bus', 'Vehicles'], ['routes', 'route', 'Routes & Fares'], ['ops', 'shield', 'Associations'], ['profile', 'user', 'Profile']];
let APROFILE_SECTION = 'account';
async function adm(tab) {
  if (tab === 'comp' || tab === 'notif') { APROFILE_SECTION = 'inbox'; tab = 'profile'; }
  if (tab) ATAB = tab;
  $('ame').textContent = me.name;
  $('atitle').textContent = (AT.find(t => t[0] === ATAB) || AT[0])[2];
  $('asub').textContent = ASUB[ATAB] || '';
  if ($('anm')) { $('anm').textContent = me.name || 'Administrator'; $('aml').textContent = me.email || ''; $('aav').textContent = String(me.name || 'A').trim().charAt(0); }
  $('atabs').innerHTML = AT.map(t => `<button class="${t[0] === ATAB ? 'a' : ''}" onclick="adm('${t[0]}')"><i>${ic(t[1])}</i><span>${t[2]}</span></button>`).join('');
  if (window.matchMedia('(max-width: 899px)').matches) {
    const tabs = $('atabs'), active = tabs.querySelector('.a');
    if (active && active.offsetLeft + active.offsetWidth > tabs.scrollLeft + tabs.clientWidth)
      tabs.scrollLeft = active.offsetLeft + active.offsetWidth - tabs.clientWidth;
    else if (active && active.offsetLeft < tabs.scrollLeft) tabs.scrollLeft = active.offsetLeft;
  }
  const P = $('apane');
  try {
    if (ATAB === 'over') return aover(P);
    if (ATAB === 'veh') return aveh(P);
    if (ATAB === 'routes') return aroutes(P);
    if (ATAB === 'ops') return aops(P);
    if (ATAB === 'comp') return acomps(P);
    if (ATAB === 'notif') return anotif(P);
    if (ATAB === 'profile') return await aprofile(P);
  } catch (e) { P.innerHTML = box(esc(e.message)); }
}
async function aprofile(P) {
  const sections = [['account', 'Account'], ['users', 'Users'], ['staff', 'Staff'], ['inbox', 'Complaints & Notifications']];
  P.innerHTML = `<div class="admin-profile-tabs" role="tablist" aria-label="Profile sections">${sections.map(([key, label]) => `<button role="tab" aria-selected="${APROFILE_SECTION === key}" class="${APROFILE_SECTION === key ? 'active' : ''}" onclick="adminProfileSection('${key}')">${label}</button>`).join('')}</div><div id="admin-profile-content"></div>`;
  const content = $('admin-profile-content');
  if (APROFILE_SECTION === 'users') return await ausers(content);
  if (APROFILE_SECTION === 'staff') return await astaff(content);
  if (APROFILE_SECTION === 'inbox') return await ainbox(content);
  const row = (icon, label, value) => `<div class="rd-row"><span class="rd-ic">${ic(icon)}</span><span><small>${label}</small><b>${esc(value || '—')}</b></span></div>`;
  content.innerHTML = `<div class="box"><div class="profile"><div class="av">${esc(String(me.name || 'A').trim().charAt(0))}</div><div><b>${esc(me.name || 'Administrator')}</b><small>${esc(me.email || '')}</small></div><span class="rolechip">Administrator</span></div>
    ${row('user','Full name',me.name)}${row('id','Admin name',me.admin_name)}${row('mail','Email address',me.email)}${row('shield','Account status',me.status)}${row('clock','Date registered',me.created)}
  </div>
  <div class="box" style="margin-top:14px"><h3>Log out</h3><small style="display:block;color:var(--mut);margin-bottom:12px">End your current administrator session</small><button class="lo-btn" onclick="logout()">Log out</button></div>`;
}
/* Complaints from commuters + broadcast notifications, together in one place inside Profile */
async function ainbox(P) {
  P.innerHTML = '<div id="inbox-comps"></div><div id="inbox-notif" style="margin-top:16px"></div>';
  await Promise.all([acomps($('inbox-comps')), anotif($('inbox-notif'))]);
}
async function adminProfileSection(section) {
  APROFILE_SECTION = section;
  await adm('profile');
}
async function aover(P) {
  const o = await api('admin/overview'), k = o.kpi;
  const todo = [
    ['veh', 'bus', 'Vehicle registrations to review', k.pendingVehicles, 'Review'],
    ['comp', 'flag', 'Open complaints', k.openComplaints, 'Handle']
  ];
  const pending = todo.filter(t => t[3] > 0);
  const quick = [['routes', 'route', 'Routes & fares'], ['ops', 'shield', 'Associations'], ['notif', 'bell', 'Send a notification'], ['profile', 'user', 'Users & staff']];
  P.innerHTML = `<div class="kpis"><div class="kpi"><i>${ic('users')}</i><small>Commuters</small><b>${k.commuters}</b></div><div class="kpi"><i>${ic('bus')}</i><small>Drivers / operators</small><b>${k.drivers} / ${k.operators}</b></div><div class="kpi"><i>${ic('route')}</i><small>Active routes</small><b>${k.routes}</b></div><div class="kpi"><i>${ic('shield')}</i><small>Vehicles</small><b>${k.vehicles}</b><em>${k.pendingVehicles} awaiting review</em></div></div>
  <div class="grid2"><div class="box"><h3>Needs your attention</h3>${pending.length ? pending.map(t => `<div class="row" style="padding:9px 0"><span>${t[2]}</span><span style="display:flex;align-items:center;gap:10px"><span class="chip wa">${t[3]}</span><button class="mini" onclick="adm('${t[0]}')">${t[4]}</button></span></div>`).join('') : `<div class="emptystate">${ic('ok')}<div>All clear. Nothing needs your attention right now.</div></div>`}</div>
  <div class="box"><h3>Quick actions</h3><div class="qa-list">${quick.map(q => `<button class="qa-btn" onclick="adm('${q[0]}')"><i>${ic(q[1])}</i>${q[2]}</button>`).join('')}</div></div></div>`;
}
async function ausers(P) { AU = (await api('admin/users')).users; P.innerHTML = `<div class="box"><input id="uq" placeholder="Search by name or email" oninput="ufilter()"><table id="ut"></table></div>`; ufilter(); }
function ufilter() {
  const q = ($('uq')?.value || '').toLowerCase();
  $('ut').innerHTML = thead(['Name', 'Role', 'Email', 'Joined', 'Bookings', 'Status', '']) + AU.filter(u => (u.name + u.email).toLowerCase().includes(q)).map(u => `<tr><td>${esc(u.name)}</td><td>${esc(u.role)}</td><td>${esc(u.email)}</td><td>${fd(u.created)}</td><td>${u.bookings}</td><td><span class="chip ${u.status === 'active' ? 'ok' : 'no'}">${esc(u.status)}</span></td><td>${u.id === me.id ? '<span class="chip mu">You</span>' : `<button class="mini" onclick="tgl(${u.id})">${u.status === 'active' ? 'Suspend' : 'Reactivate'}</button><button class="mini d" onclick="delU(${u.id})">Delete</button>`}</td></tr>`).join('') || `<tr><td colspan="7">No users.</td></tr>`;
}
async function tgl(id) { try { await api('admin/users/' + id + '/toggle', { method: 'POST' }); await adminProfileSection('users'); } catch (e) { toast(e.message, true); } }
function delU(id) {
  dlg(`<div class="dlg-h"><h3>Delete this account?</h3><button class="modal-x" onclick="closeDlg()" aria-label="Close">×</button></div><p class="dlg-p">This permanently removes the account and cannot be undone.</p><div class="dlg-act"><button class="ghost" onclick="closeDlg()">Keep account</button><button class="btn dng" onclick="doDelU(${id})">Yes, delete</button></div>`);
}
async function doDelU(id) { closeDlg(); try { await api('admin/users/' + id, { method: 'DELETE' }); toast('Account deleted'); await adminProfileSection('users'); } catch (e) { toast(e.message, true); } }

async function aveh(P) {
  AV = await api('admin/vehicles');
  P.innerHTML = `<div class="box"><div class="row"><h3>Vehicle registrations</h3><span class="chip mu">${AV.filter(x => x.status === 'pending').length} awaiting review</span></div><table>${thead(['Plate', 'Type', 'Owner', 'Capacity', 'Status', ''])}${AV.map(x => { const s = VS[x.status] || ['mu', x.status]; return `<tr><td>${esc(x.plate)}</td><td>${esc(x.vtype)}</td><td>${esc(x.owner)}</td><td>${x.capacity}</td><td><span class="chip ${s[0]}">${s[1]}</span></td><td><button class="mini" onclick="vrev(${x.id})">Review</button></td></tr>`; }).join('') || '<tr><td colspan="6">No vehicles.</td></tr>'}</table></div>`;
}
function vrev(id) {
  const x = AV.find(v => v.id === id), s = VS[x.status] || ['mu', x.status];
  $('apane').innerHTML = `<div class="adm-top"><h1>${esc(x.plate)}</h1><button class="lnk" onclick="adm('veh')">‹ Back</button></div>
  <div class="box"><div class="row"><h3>${esc(x.owner)} · ${esc(x.phone || '')} · ${esc(x.email || '')}</h3><span class="chip ${s[0]}">${s[1]}</span></div><div style="font-size:13px;color:var(--mut);margin-top:6px">${esc(x.vtype)} · ${x.capacity} seats · operator ${esc(x.operator_status || '-')}</div>${x.regno ? `<div style="font-size:13px;margin-top:6px">Registration no. <b>${esc(x.regno)}</b></div>` : ''}</div>
  <div class="box"><h3>Documents</h3>${DOCS.map(([k, l]) => x.docs.includes(k) ? `<button class="mini" onclick="viewDoc(${x.id},'${k}')">${l}</button>` : `<span class="chip no">${l} missing</span>`).join(' ')}</div>
  <div class="box"><h3>Decision</h3><textarea id="vrm" placeholder="Remarks (optional)"></textarea><div style="margin-top:12px"><button class="mini" onclick="vdec(${x.id},'approved')">Approve</button><button class="mini d" onclick="vdec(${x.id},'rejected')">Reject</button></div></div>`;
  scrollTo(0, 0);
}
async function vdec(id, st) { try { await api('admin/vehicles/' + id + '/review', { method: 'POST', body: { status: st, remarks: $('vrm').value } }); adm('veh'); } catch (e) { toast(e.message, true); } }

async function aroutes(P) {
  [ART, ATA] = await Promise.all([api('admin/routes'), api('admin/tariffs')]);
  const today = new Date().toISOString().slice(0, 10);
  P.innerHTML = `<div class="admin-form-list"><details class="box admin-form-details"><summary>Add route</summary><div class="admin-form-details-body"><div class="fg"><div><label>Route name</label><input id="r_n" placeholder="e.g. City Proper - Dahican"></div><div><label>Origin</label><input id="r_o" placeholder="Origin"></div><div><label>Destination</label><input id="r_d" placeholder="Destination"></div><div><label>Description</label><input id="r_x" placeholder="Optional"></div></div><div class="sub" style="color:var(--mut);font-size:12.5px;margin:14px 0 2px"><b>Service area (optional)</b> · passengers only see this route while they are inside it. Leave blank for city-wide.</div><div class="fg"><div><label>Latitude</label><input id="r_lat" type="number" step="any" placeholder="6.9553"></div><div><label>Longitude</label><input id="r_lng" type="number" step="any" placeholder="126.2167"></div><div><label>Radius (km)</label><input id="r_rad" type="number" step="0.1" min="0.1" value="3"></div></div><button class="ghost" type="button" style="margin:10px 0" onclick="fillHere('r_lat','r_lng')">Use my current location</button><button class="btn" onclick="addRoute()">ADD ROUTE</button><div class="err" id="r_e"></div></div></details>
  <details class="box admin-form-details"><summary>Add fare (tariff)</summary><div class="admin-form-details-body"><div class="fg"><div><label>Route</label><select id="t_r">${ART.map(r => `<option value="${r.route_id}">${esc(r.route_name)}</option>`).join('')}</select></div><div><label>Vehicle type</label><select id="t_v">${VTYPES.map(t => `<option>${t}</option>`).join('')}</select></div><div><label>Regular fare</label><input id="t_reg" type="number" min="0" value="12"></div><div><label>Discounted fare</label><input id="t_dis" type="number" min="0" value="10"></div><div><label>Effective date</label><input id="t_eff" type="date" value="${today}"></div><div><label>Expiration (optional)</label><input id="t_exp" type="date"></div></div><button class="btn" onclick="addTariff()">ADD FARE</button><div class="err" id="t_e"></div></div></details></div>
  <details class="box admin-form-details"><summary>Routes (${ART.length})</summary><div class="admin-form-details-body">${ART.length ? `<table>${thead(['Name', 'From / destinations', 'Fare (per passenger)', 'Service area', 'Status', ''])}${ART.map(r => `<tr><td>${esc(r.route_name)}</td><td><b>From:</b> ${esc(r.route_origin)}<br><b>Where:</b> ${routeDestinationsHTML(r.route_destination)}</td><td>${routeFareSummaryHTML(r)}</td><td>${r.area_lat != null ? esc(r.area_lat.toFixed(4) + ', ' + r.area_lng.toFixed(4) + ' · ' + (r.area_radius_m / 1000) + ' km') : 'City-wide'}</td><td><span class="chip ${r.route_status === 'active' ? 'ok' : 'mu'}">${esc(r.route_status)}</span></td><td><button class="mini" onclick="routeArea(${r.route_id})">Set area</button></td></tr>`).join('')}</table>` : empty('No routes yet.')}</div></details>
  ${adminFareMatrixHTML()}`;
}
function adminFareMatrixHTML() {
  const bands = DRIVER_FUEL_BANDS.map(x => `<th>${x}</th>`).join('');
  return `<div class="box admin-fare-matrices"><h3>Official Fare Matrices</h3><p>Ordinance rates from the supplied fare tables. The preloaded route groups map to these destination categories; the four fuel-price bands remain here rather than being converted to fixed booking tariffs. Student, senior citizen, and PWD passengers receive a 20% discount.</p>
    ${window.DRIVER_FARE_MATRIX.map((origin, i) => `<details class="admin-fare-origin"${i === 0 ? ' open' : ''}><summary><b>${esc(origin.label)}</b><small>${esc(origin.ordinance)}</small></summary><div class="admin-fare-scroll"><table><thead><tr><th>Destination category</th>${bands}</tr></thead><tbody>${origin.destinations.map(row => `<tr><td>${routeDestinationsHTML(row[0])}</td>${row.slice(1).map(fare => `<td><b>${php(fare)}</b><small>−20%: ${php(fare * 0.8)}</small></td>`).join('')}</tr>`).join('')}</tbody></table></div></details>`).join('')}
  </div>`;
}
async function addRoute() { const E = $('r_e'); E.textContent = ''; try { await api('admin/routes', { method: 'POST', body: { route_name: $('r_n').value, route_origin: $('r_o').value, route_destination: $('r_d').value, route_description: $('r_x').value, area_lat: $('r_lat').value, area_lng: $('r_lng').value, area_radius_km: $('r_rad').value } }); aroutes($('apane')); } catch (e) { E.textContent = e.message; } }
async function addTariff() { const E = $('t_e'); E.textContent = ''; try { await api('admin/tariffs', { method: 'POST', body: { tariff_route_id: +$('t_r').value, vehicle_type: $('t_v').value, regular_fare: +$('t_reg').value, discounted_fare: +$('t_dis').value, effective_date: $('t_eff').value, expiration_date: $('t_exp').value || null } }); aroutes($('apane')); } catch (e) { E.textContent = e.message; } }

async function aops(P) {
  const [a, o] = await Promise.all([api('admin/associations'), api('admin/operators')]);
  P.innerHTML = `<div class="grid2"><div class="box"><h3>Add association</h3><div class="fg"><div><label>Name</label><input id="a_n" placeholder="TODA / cooperative"></div><div><label>Number</label><input id="a_num"></div><div><label>Address</label><input id="a_addr"></div><div><label>Activity areas (one per line)</label><textarea id="a_areas" placeholder="Barangay or service area"></textarea></div></div><button class="btn" onclick="addAssoc()">ADD ASSOCIATION</button><div class="err" id="a_e"></div></div>
  <div class="box"><h3>Associations</h3>${a.length ? `<table>${thead(['Name', 'Number', 'Address', 'Activity areas', 'Status'])}${a.map(x => `<tr><td>${esc(x.assoc_name)}</td><td>${esc(x.assoc_number || '-')}</td><td>${esc(x.assoc_address || '-')}</td><td>${esc((x.service_areas || []).join(', ') || '-')}</td><td><span class="chip ${x.registration_status === 'active' ? 'ok' : 'mu'}">${esc(x.registration_status)}</span></td></tr>`).join('')}</table>` : empty('No associations.')}</div></div>
  <div class="box"><h3>Operators</h3>${o.length ? `<table>${thead(['Operator', 'TODA', 'Vehicles', 'Drivers', 'Status', ''])}${o.map(x => `<tr><td>${esc(x.operator_name)}<br><small>${esc(x.user_email)}</small></td><td><select aria-label="Assign TODA to ${esc(x.operator_name)}" onchange="opAssocSet(${x.operator_id},this.value)"><option value="">No TODA</option>${a.map(association => `<option value="${association.assoc_id}"${x.operator_assoc_id === association.assoc_id ? ' selected' : ''}>${esc(association.assoc_name)}</option>`).join('')}</select><small>${esc((x.service_areas || []).join(', '))}</small></td><td>${x.vehicles}</td><td>${x.drivers}</td><td><span class="chip ${x.registration_status === 'approved' ? 'ok' : x.registration_status === 'rejected' ? 'no' : 'mu'}">${esc(x.registration_status)}</span></td><td><button class="mini" onclick="opSet(${x.operator_id},'approved')">Approve</button><button class="mini d" onclick="opSet(${x.operator_id},'suspended')">Suspend</button></td></tr>`).join('')}</table>` : empty('No operators.')}</div>`;
}
async function addAssoc() { const E = $('a_e'); E.textContent = ''; try { await api('admin/associations', { method: 'POST', body: { assoc_name: $('a_n').value, assoc_number: $('a_num').value, assoc_address: $('a_addr').value, service_areas: $('a_areas').value } }); aops($('apane')); } catch (e) { E.textContent = e.message; } }
async function opSet(id, st) { await api('admin/operators/' + id, { method: 'PATCH', body: { registration_status: st } }).catch(e => toast(e.message, true)); adm('ops'); }
async function opAssocSet(id, assocId) { try { await api(`admin/operators/${id}/association`, { method: 'PATCH', body: { assoc_id: assocId || null } }); adm('ops'); } catch (e) { toast(e.message, true); adm('ops'); } }

async function atrips(P) {
  const t = await api('admin/trips');
  P.innerHTML = `<div class="box"><h3>All trips</h3>${t.length ? `<table>${thead(['Departure', 'Route', 'Vehicle', 'Driver', 'Bookings', 'Status'])}${t.map(x => `<tr><td>${ft(x.departure_time)}</td><td>${esc(x.route_name)}</td><td>${esc(x.plate_number)}</td><td>${esc(x.driver_name)}</td><td>${x.bookings}</td><td><span class="chip ${x.trip_status === 'completed' ? 'ok' : x.trip_status === 'cancelled' ? 'no' : 'mu'}">${esc(x.trip_status)}</span></td></tr>`).join('')}</table>` : empty('No trips scheduled.')}</div>`;
}
async function acomps(P) {
  const c = await api('admin/complaints');
  P.innerHTML = `<div class="box"><h3>Complaints</h3>${c.length ? `<table>${thead(['Date', 'Commuter', 'Driver', 'Vehicle', 'Type', 'Status', ''])}${c.map(x => `<tr><td>${fd(x.complaint_date_submitted)}</td><td>${esc(x.commuter_name || '-')}</td><td>${esc(x.driver_name || '-')}</td><td>${esc(x.plate_number || '-')}</td><td>${esc(x.complaint_type)}<br><small>${esc(x.complaint_description)}</small></td><td><span class="chip ${x.complaint_status === 'open' ? 'mu' : 'ok'}">${esc(x.complaint_status)}</span></td><td>${x.complaint_status === 'open' ? `<button class="mini" onclick="compSet(${x.complaint_id},'resolved')">Resolve</button><button class="mini d" onclick="compSet(${x.complaint_id},'dismissed')">Dismiss</button>` : ''}</td></tr>`).join('')}</table>` : empty('No complaints.')}</div>`;
}
async function compSet(id, st) { await api('admin/complaints/' + id, { method: 'PATCH', body: { complaint_status: st } }).catch(e => toast(e.message, true)); adm('comp'); }

async function anotif(P) {
  P.innerHTML = `<div class="box"><h3>Send notification</h3><div class="fg"><div><label>Audience</label><select id="n_aud"><option value="all">Everyone</option><option value="commuters">Commuters</option><option value="drivers">Drivers</option><option value="operators">Operators</option></select></div><div><label>Title</label><input id="n_t"></div></div><label>Message</label><textarea id="n_m" placeholder="Write your message…"></textarea><button class="btn" onclick="sendNotif()">SEND</button><div class="err" id="n_e"></div></div>`;
}
async function sendNotif() {
  const E = $('n_e'); E.textContent = '';
  try { const r = await api('admin/notifications', { method: 'POST', body: { audience: $('n_aud').value, title: $('n_t').value, message: $('n_m').value } }); E.style.color = '#2a7a5d'; E.textContent = 'Sent to ' + r.sent + ' user(s).'; $('n_t').value = ''; $('n_m').value = ''; }
  catch (e) { E.style.color = '#c0262d'; E.textContent = e.message; }
}

async function astaff(P) {
  const [u, iv] = await Promise.all([api('admin/users'), api('admin/invites')]);
  const st = i => i.used ? ['mu', 'Used'] : i.expires < Date.now() ? ['no', 'Expired'] : ['ok', 'Pending'];
  P.innerHTML = `<div class="grid2"><div class="box"><h3>Invite a new administrator</h3><input id="ie" placeholder="Their email address"><button class="btn" onclick="inv()">CREATE INVITE CODE</button><div class="c" id="ir"></div></div><div class="box"><h3>Administrators</h3>${u.users.filter(x => x.role === 'admin').map(x => `<div class="row" style="font-size:13px;padding:6px 0"><span>${esc(x.name)}<br><small>${esc(x.email)}</small></span><span class="chip ${x.status === 'active' ? 'ok' : 'no'}">${esc(x.status)}</span></div>`).join('') || empty('No admins.')}</div></div>
  <div class="box"><h3>Invitations</h3>${iv.length ? `<table>${thead(['Email', 'Code', 'Expires', 'Status'])}${iv.map(i => `<tr><td>${esc(i.email)}</td><td>${esc(i.code)}</td><td>${fd(i.expires)}</td><td><span class="chip ${st(i)[0]}">${st(i)[1]}</span></td></tr>`).join('')}</table>` : empty('No invitations yet.')}</div>`;
}
async function inv() { try { const r = await api('admin/invites', { method: 'POST', body: { email: $('ie').value } }); $('ir').innerHTML = 'Code: <b>' + esc(r.code) + '</b><br><small>For ' + esc(r.email) + ' · single use · expires in 3 days</small>'; } catch (e) { $('ir').textContent = e.message; } }

/* ============================ boot ============================ */
(async () => {
  try { const c = await api('config'); CFG.staffKey = c.staffKey; CFG.CENTER = c.center; if (!uloc) pos = c.center; } catch { }
  if (tok) try { me = (await api('me')).user; go(me.role === 'admin' ? 'admin' : me.role === 'driver' ? 'driver' : 'home'); } catch { tok = null; store.set('tok', null); }
  if ((!me || me.role !== 'admin') && (location.pathname === '/staff' || location.hash === '#staff')) go(CFG.staffKey && !SK ? 'skey' : 'login');
})();

/* ---- admin: route service area ---- */
function fillHere(latId, lngId) {
  if (!navigator.geolocation) { toast('This browser cannot share your location.', true); return; }
  navigator.geolocation.getCurrentPosition(p => { $(latId).value = p.coords.latitude.toFixed(5); $(lngId).value = p.coords.longitude.toFixed(5); toast('Location filled in'); }, () => toast('Could not read your location.', true), { enableHighAccuracy: true, timeout: 10000 });
}
function routeArea(id) {
  const r = ART.find(x => x.route_id === id); if (!r) return;
  dlg(`<div class="dlg-h"><h3>Service area</h3><button class="modal-x" onclick="closeDlg()" aria-label="Close">×</button></div>
  <p class="dlg-p"><b>${esc(r.route_name)}</b><br>Passengers see this route only while their location is inside the circle. Clear it to make the route city-wide.</p>
  <div class="fg"><div><label>Latitude</label><input id="a_lat" type="number" step="any" value="${r.area_lat ?? ''}"></div><div><label>Longitude</label><input id="a_lng" type="number" step="any" value="${r.area_lng ?? ''}"></div><div><label>Radius (km)</label><input id="a_rad" type="number" step="0.1" min="0.1" value="${r.area_radius_m ? r.area_radius_m / 1000 : 3}"></div></div>
  <button class="ghost" type="button" style="margin-top:10px" onclick="fillHere('a_lat','a_lng')">Use my current location</button>
  <div class="err" id="ra_e"></div>
  <div class="dlg-act"><button class="ghost" onclick="saveRouteArea(${id},true)">Clear</button><button class="btn" onclick="saveRouteArea(${id})">Save</button></div>`);
}
async function saveRouteArea(id, clear) {
  const r = ART.find(x => x.route_id === id), E = $('ra_e');
  try {
    await api('admin/routes/' + id, { method: 'PUT', body: { route_name: r.route_name, route_origin: r.route_origin, route_destination: r.route_destination, route_description: r.route_description, route_status: r.route_status, area_lat: clear ? '' : $('a_lat').value, area_lng: clear ? '' : $('a_lng').value, area_radius_km: $('a_rad').value } });
    closeDlg(); toast(clear ? 'Service area cleared' : 'Service area saved'); aroutes($('apane'));
  } catch (e) { if (E) E.textContent = e.message; }
}
