// Motogo: kan ik vandaag met de motor?
// Weerdata van Open-Meteo (gratis, geen sleutel nodig). Instellingen staan alleen in localStorage.
{
const $ = s => document.querySelector(s);
const KEY = 'motogo', CACHE = 'motogo-cache';
const DEF = {home: null, work: null, dep: '07:30', ret: '17:00', dur: 45, days: [1, 2, 3, 4, 5],
  free: ['10:00', '17:00'], bft: 6, vis: 200, clean: ''};
const DAYS = ['zo', 'ma', 'di', 'wo', 'do', 'vr', 'za'];
// ondergrens per windkracht in km/u (0 t/m 12)
const BFT = [0, 1, 6, 12, 20, 29, 39, 50, 62, 75, 89, 103, 118];
const SNOW_ICE = [56, 57, 66, 67, 71, 73, 75, 77, 85, 86];

// Grenzen voor de schattingen
const WET_CAP = 1.0;     // mm water dat een wegdek maximaal vasthoudt
const WET_NAT = 0.25;    // mm: vanaf hier "nat wegdek" (no go)
const WET_VOCHT = 0.03;  // mm: hiertussen "bijna droog" (go)
const SALT_TEMP = 1;     // °C: bij lucht- of wegdektemperatuur hieronder wordt er gestrooid
const SALT_WASH = 8;     // mm regen na het strooien om de pekel weg te spoelen

const load = (k, d) => { try { const v = JSON.parse(localStorage.getItem(k)); return v ?? d; } catch (e) { return d; } };
const store = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) {} };
let cfg = {...DEF, ...load(KEY, {})};
let data = null, fetchedAt = 0;
let view = {day: null, mode: null};

const pad = n => String(n).padStart(2, '0');
const dayKey = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const mins = s => { const [h, m] = s.split(':').map(Number); return h * 60 + m; };
const fmt = (x, d = 0) => (x ?? 0).toLocaleString('nl-NL', {minimumFractionDigits: d, maximumFractionDigits: d});
const bft = kmh => { let b = 0; for (let i = 0; i < BFT.length; i++) if (kmh >= BFT[i]) b = i; return b; };
const esc = s => String(s).replace(/[&<>"']/g, c => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'}[c]));

// ---------- model ----------
function prep(L) {
  const h = L.h, n = h.time.length;
  L.wet = []; L.pekel = []; L.trig = [];
  let W = 0, act = false, rain = 0, trig = '';
  for (let i = 0; i < n; i++) {
    const p = h.precipitation[i] ?? 0, e = h.et0_fao_evapotranspiration[i] ?? 0;
    const w = h.wind_speed_10m[i] ?? 0, t = h.temperature_2m[i] ?? 10, s = h.soil_temperature_0cm[i] ?? t;
    // waterfilm op het wegdek: regen erbij, verdamping (zon, warmte, wind) eraf
    W = Math.min(WET_CAP, W + p);
    W = Math.max(0, W - (2 * e + 0.01 + 0.0015 * w));
    L.wet[i] = W;
    // pekel: gestrooid zodra het rond het vriespunt komt, blijft liggen tot er genoeg regen gevallen is
    if (Math.min(t, s) <= SALT_TEMP) { act = true; rain = 0; trig = h.time[i]; }
    else if (act) { rain += p; if (rain >= SALT_WASH) act = false; }
    L.pekel[i] = act && !(cfg.clean && trig <= cfg.clean);
    L.trig[i] = act ? trig : '';
  }
}

function evalHour(L, i) {
  const h = L.h, r = [], add = (lv, txt) => r.push({lv, txt});
  const t = h.temperature_2m[i], s = h.soil_temperature_0cm[i] ?? t, p = h.precipitation[i] ?? 0;
  const pp = h.precipitation_probability[i] ?? 0, w = h.wind_speed_10m[i] ?? 0, g = h.wind_gusts_10m[i] ?? 0;
  const v = h.visibility[i], c = h.weather_code[i] ?? 0;
  if (t <= 0 || s <= 0) add(2, `Vorst (${fmt(Math.min(t, s), 1)} °C)`);
  else if (Math.min(t, s) <= 2) add(1, `Bijna vorst (${fmt(Math.min(t, s), 1)} °C)`);
  if (L.pekel[i]) add(2, 'Waarschijnlijk pekel op de weg');
  if (SNOW_ICE.includes(c)) add(2, 'Sneeuw of ijzel');
  if (c >= 95) add(2, 'Onweer');
  if (p >= 0.1) add(2, 'Regen');
  else if (pp >= 50) add(2, `Regenkans ${pp}%`);
  else if (pp >= 25) add(1, `Regenkans ${pp}%`);
  if (p < 0.1) {
    if (L.wet[i] >= WET_NAT) add(2, 'Wegdek nog nat');
    else if (L.wet[i] >= WET_VOCHT) add(0, 'Wegdek bijna droog');
  }
  const b = bft(w);
  if (b >= cfg.bft || g >= 75) add(2, `Harde wind (kracht ${b}, stoten ${fmt(g)} km/u)`);
  else if (b >= cfg.bft - 1) add(1, `Stevige wind (kracht ${b})`);
  if (v != null && v < cfg.vis) add(2, `Dichte mist (zicht ${fmt(v)} m)`);
  return {lv: Math.max(0, ...r.map(x => x.lv)), r};
}

const idx = (L, day, H) => L.h.time.indexOf(`${day}T${pad(H)}:00`);

function hoursOf(fromMin, toMin) {
  const out = [];
  for (let H = Math.floor(fromMin / 60); H <= Math.min(23, Math.ceil(toMin / 60)); H++) out.push(H);
  return out;
}

function evalSpan(locs, day, hours) {
  const seen = new Map(); let lv = 0, n = 0;
  const f = {tmin: 99, pp: 0, g: 0, b: 0, wet: 0, rain: 0};
  for (const L of locs) for (const H of hours) {
    const i = idx(L, day, H); if (i < 0) continue; n++;
    const e = evalHour(L, i); lv = Math.max(lv, e.lv);
    for (const x of e.r) if (!seen.has(x.txt) || seen.get(x.txt) < x.lv) seen.set(x.txt, x.lv);
    const h = L.h;
    f.tmin = Math.min(f.tmin, h.temperature_2m[i]); f.pp = Math.max(f.pp, h.precipitation_probability[i] ?? 0);
    f.g = Math.max(f.g, h.wind_gusts_10m[i] ?? 0); f.b = Math.max(f.b, bft(h.wind_speed_10m[i] ?? 0));
    f.wet = Math.max(f.wet, L.wet[i]); f.rain += h.precipitation[i] ?? 0;
  }
  const reasons = [...seen].map(([txt, l]) => ({txt, lv: l})).sort((a, b) => b.lv - a.lv);
  return {lv, reasons, f, n};
}

// ---------- weergave ----------
const WORD = {
  work: ['Pak de motor', 'Kan, maar let op', 'Laat hem staan'],
  free: ['Motorweer!', 'Kan, even kiezen', 'Geen ritje vandaag'],
};
const PILL = ['Go', 'Opletten', 'No go'];
const wetTxt = w => w >= WET_NAT ? 'nat' : w >= WET_VOCHT ? 'bijna droog' : 'droog';

function pickDefaults() {
  const now = new Date(), nowM = now.getHours() * 60 + now.getMinutes();
  if (!view.day) {
    const late = nowM > Math.max(mins(cfg.ret) + cfg.dur, mins(cfg.free[1]));
    view.day = late ? 1 : 0;
  }
  if (!view.mode) {
    const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() + view.day);
    view.mode = cfg.days.includes(d.getDay()) && cfg.work ? 'work' : 'free';
  }
}

function render() {
  pickDefaults();
  $('#dToday').setAttribute('aria-pressed', view.day === 0);
  $('#dTom').setAttribute('aria-pressed', view.day === 1);
  $('#mWork').setAttribute('aria-pressed', view.mode === 'work');
  $('#mFree').setAttribute('aria-pressed', view.mode === 'free');
  $('#mWork').hidden = !cfg.work;
  renderRules();
  if (!cfg.home) { setVerdict(null, 'Stel eerst in', 'Waar woon je?'); $('#trips').innerHTML = ''; $('#strip').innerHTML = ''; return; }
  if (!data) return;
  const now = new Date();
  const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() + view.day);
  const day = dayKey(d), dname = view.day ? 'morgen' : 'vandaag';
  const [home, work] = data;
  const tripHours = new Set();
  let cards = [], overall = 0, sub = '';

  if (view.mode === 'work' && work) {
    const trips = [
      {name: 'Heen', at: cfg.dep, from: cfg.home.name, to: cfg.work.name},
      {name: 'Terug', at: cfg.ret, from: cfg.work.name, to: cfg.home.name},
    ];
    for (const t of trips) {
      const hrs = hoursOf(mins(t.at), mins(t.at) + cfg.dur); hrs.forEach(H => tripHours.add(H));
      const e = evalSpan([home, work], day, hrs);
      t.e = e; overall = Math.max(overall, e.lv);
      cards.push(tripCard(`${t.name} ${t.at}`, `${t.from} → ${t.to}`, e));
    }
    const bad = trips.filter(t => t.e.lv === overall && overall > 0);
    const why = bad.map(t => t.e.reasons[0]?.txt);
    sub = overall === 0 ? `Heen en terug in orde ${dname}.` :
      bad.length === 2 && why[0] === why[1] ? `${why[0]}, heen en terug` :
      bad.map((t, k) => `${t.name}: ${why[k].toLowerCase()}`).join(' · ');
  } else {
    const a = mins(cfg.free[0]), b = mins(cfg.free[1]);
    const hrs = hoursOf(a, b).filter(H => H * 60 < b); hrs.forEach(H => tripHours.add(H));
    let best = [], run = [];
    for (const H of hrs) {
      const i = idx(home, day, H);
      if (i >= 0 && evalHour(home, i).lv === 0) { run.push(H); if (run.length > best.length) best = run.slice(); }
      else run = [];
    }
    const e = evalSpan([home], day, hrs);
    overall = best.length === hrs.length ? 0 : best.length >= 2 ? 1 : 2;
    sub = best.length >= 2 ? `Goed van ${best[0]}:00 tot ${best[best.length - 1] + 1}:00` : (e.reasons[0]?.txt ?? 'Geen goed moment');
    cards.push(tripCard(`Ritje ${cfg.free[0]}–${cfg.free[1]}`, `Rond ${cfg.home.name}` + (best.length >= 2 ? ` · beste tijd ${best[0]}–${best[best.length - 1] + 1} uur` : ''), {...e, lv: overall}));
  }
  setVerdict(overall, WORD[view.mode === 'work' && work ? 'work' : 'free'][overall], sub);
  $('#trips').innerHTML = cards.join('');
  renderStrip(day, view.mode === 'work' && work ? [home, work] : [home], tripHours, dname);
  renderPekel(home, day);
}

function setVerdict(lv, word, sub) {
  $('#verdict').className = 'verdict' + (lv == null ? '' : ' l' + lv);
  $('#word').textContent = word; $('#subline').textContent = sub;
  const m = document.querySelector('meta[name=theme-color]');
  if (m) m.content = lv == null ? '#3a3f45' : ['#1d9a55', '#f0a00c', '#d8322a'][lv];
}

function tripCard(title, route, e) {
  if (!e.n) return `<article class="card"><h2>${esc(title)}</h2><p class="note">Geen weerdata voor deze uren.</p></article>`;
  const f = e.f;
  const why = e.reasons.length ? e.reasons.map(x => `<li class="l${x.lv}">${esc(x.txt)}</li>`).join('') : '<li>Droog, geen vorst, weinig wind</li>';
  return `<article class="card"><h2>${esc(title)} <span class="pill p${e.lv}">${PILL[e.lv]}</span></h2>
    <div class="note" style="margin-top:2px">${esc(route)}</div>
    <dl class="facts"><div><dt>Temperatuur</dt><dd>${fmt(f.tmin)} °C</dd></div><div><dt>Regenkans</dt><dd>${fmt(f.pp)}%</dd></div>
    <div><dt>Wind</dt><dd>kracht ${f.b}</dd></div><div><dt>Wegdek</dt><dd>${wetTxt(f.wet)}</dd></div></dl>
    <ul class="why">${why}</ul></article>`;
}

function renderStrip(day, locs, trip, dname) {
  $('#stripTitle').textContent = `Per uur, ${dname}`;
  const cells = [];
  for (let H = 6; H <= 22; H++) {
    let lv = 0, t = null, ok = false;
    for (const L of locs) { const i = idx(L, day, H); if (i < 0) continue; ok = true; lv = Math.max(lv, evalHour(L, i).lv); t = t == null ? L.h.temperature_2m[i] : Math.min(t, L.h.temperature_2m[i]); }
    if (!ok) continue;
    cells.push(`<div class="hr${trip.has(H) ? ' trip' : ''}"><div class="t">${H}</div><div class="bar l${lv}">${fmt(t)}</div></div>`);
  }
  $('#strip').innerHTML = cells.join('');
  const first = $('#strip .trip'); if (first) $('#strip').scrollLeft = Math.max(0, first.offsetLeft - $('#strip').offsetLeft - 50);
}

function renderPekel(L, day) {
  const i = idx(L, day, 8), trig = i >= 0 ? L.trig[i] : '';
  let txt;
  if (!trig) txt = 'Het heeft de afgelopen dagen niet gevroren, of er is sindsdien genoeg regen gevallen om pekel weg te spoelen.';
  else {
    const [d, t] = trig.split('T'); const dd = new Date(d + 'T12:00');
    const when = `${DAYS[dd.getDay()]} ${dd.getDate()}/${dd.getMonth() + 1} rond ${t}`;
    txt = L.pekel[i] ? `Het was ${when} rond het vriespunt, dus waarschijnlijk is er gestrooid. Er is sindsdien te weinig regen gevallen om dat weg te spoelen.`
      : `Rond het vriespunt geweest (${when}), maar jij gaf aan dat de weg schoon is.`;
  }
  $('#pekelNote').textContent = txt;
  $('#unclean').hidden = !cfg.clean;
}

function renderRules() {
  const r = [
    [2, 'Vorst: lucht of wegdek 0 °C of kouder'],
    [2, 'Pekel: na vriespunt, tot er ' + SALT_WASH + ' mm regen gevallen is'],
    [2, 'Regen, of regenkans 50% of meer (25–50%: opletten)'],
    [2, 'Zeiknat wegdek (bijna droog is wel go)'],
    [2, `Wind kracht ${cfg.bft} of meer, of stoten vanaf 75 km/u`],
    [2, `Dichte mist: zicht onder ${cfg.vis} m`],
    [0, 'Kou op zich is geen probleem'],
  ];
  $('#rules').innerHTML = r.map(([l, t]) => `<li class="l${l}">${esc(t)}</li>`).join('');
}

function showMsg(t) { $('#msg').innerHTML = t ? `<div class="msg">${esc(t)}</div>` : ''; }

// ---------- data ----------
async function refresh(force) {
  if (!cfg.home) return;
  if (!force && data && Date.now() - fetchedAt < 15 * 60e3) return;
  const locs = [cfg.home]; if (cfg.work) locs.push(cfg.work);
  const vars = 'temperature_2m,precipitation,precipitation_probability,weather_code,wind_speed_10m,wind_gusts_10m,visibility,soil_temperature_0cm,et0_fao_evapotranspiration';
  const u = `https://api.open-meteo.com/v1/forecast?latitude=${locs.map(l => l.lat).join(',')}&longitude=${locs.map(l => l.lon).join(',')}&hourly=${vars}&past_days=7&forecast_days=3&timezone=Europe%2FAmsterdam`;
  $('#stamp').textContent = 'bijwerken…';
  try {
    const r = await fetch(u); if (!r.ok) throw new Error('HTTP ' + r.status);
    let j = await r.json(); if (!Array.isArray(j)) j = [j];
    fetchedAt = Date.now();
    store(CACHE, {at: fetchedAt, key: locKey(), j});
    use(j); showMsg('');
  } catch (e) {
    showMsg(data ? 'Geen verbinding. Je ziet het laatst opgehaalde weer.' : 'Het weer kon niet worden opgehaald. Controleer je internet en tik op Vernieuw.');
  }
  stamp();
}
const locKey = () => JSON.stringify([cfg.home, cfg.work]);
function use(j) { data = j.map(x => { const L = {h: x.hourly}; prep(L); return L; }); render(); }
function stamp() { if (fetchedAt) { const d = new Date(fetchedAt); $('#stamp').textContent = `bijgewerkt ${pad(d.getHours())}:${pad(d.getMinutes())}`; } }

// ---------- instellingen ----------
const dlg = $('#set');
let draft = null;
function openSettings() {
  draft = JSON.parse(JSON.stringify(cfg));
  $('#setIntro').textContent = cfg.home ? 'Alles wordt alleen op deze telefoon bewaard.' : 'Welkom! Vul in waar je woont en werkt en hoe laat je rijdt. Alles wordt alleen op deze telefoon bewaard.';
  $('#dep').value = draft.dep; $('#ret').value = draft.ret; $('#dur').value = draft.dur;
  $('#f0').value = draft.free[0]; $('#f1').value = draft.free[1];
  $('#bft').value = String(draft.bft); $('#vis').value = String(draft.vis);
  $('#days').innerHTML = [1, 2, 3, 4, 5, 6, 0].map(d => `<label><input type="checkbox" value="${d}" ${draft.days.includes(d) ? 'checked' : ''}>${DAYS[d]}</label>`).join('');
  $('#homeRes').innerHTML = $('#workRes').innerHTML = '';
  showCur();
  dlg.showModal ? dlg.showModal() : dlg.setAttribute('open', '');
}
function showCur() {
  $('#homeCur').textContent = draft.home ? draft.home.name : 'Nog niet ingesteld';
  $('#workCur').textContent = draft.work ? draft.work.name : 'Nog niet ingesteld (dan alleen ritjes)';
}
async function search(which) {
  const q = $(`#${which}Q`).value.trim(), ul = $(`#${which}Res`);
  if (!q) return;
  ul.innerHTML = '<li class="note">Zoeken…</li>';
  try {
    const r = await fetch(`https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(q)}&count=6&language=nl&format=json`);
    const j = await r.json(); const res = j.results || [];
    if (!res.length) { ul.innerHTML = '<li class="note">Niets gevonden. Probeer een andere schrijfwijze.</li>'; return; }
    ul.innerHTML = res.map((x, k) => `<li><button type="button" data-k="${k}">${esc(x.name)}<span class="note"> · ${esc([x.admin1, x.country].filter(Boolean).join(', '))}</span></button></li>`).join('');
    ul.querySelectorAll('button').forEach(b => b.addEventListener('click', () => {
      const x = res[+b.dataset.k]; draft[which] = {name: x.name, lat: +x.latitude.toFixed(3), lon: +x.longitude.toFixed(3)};
      ul.innerHTML = ''; $(`#${which}Q`).value = ''; showCur();
    }));
  } catch (e) { ul.innerHTML = '<li class="note">Zoeken lukt niet zonder internet.</li>'; }
}
function geo() {
  if (!navigator.geolocation) return;
  $('#homeCur').textContent = 'Locatie bepalen…';
  navigator.geolocation.getCurrentPosition(p => {
    draft.home = {name: 'Mijn locatie', lat: +p.coords.latitude.toFixed(3), lon: +p.coords.longitude.toFixed(3)}; showCur();
  }, () => { showCur(); $('#homeRes').innerHTML = '<li class="note">Locatie niet beschikbaar. Zoek je woonplaats op naam.</li>'; }, {timeout: 10000});
}
function saveSettings() {
  if (!draft.home) { $('#homeRes').innerHTML = '<li class="note">Kies eerst waar je woont.</li>'; $('#homeQ').focus(); return; }
  draft.dep = $('#dep').value || DEF.dep; draft.ret = $('#ret').value || DEF.ret;
  draft.dur = Math.min(240, Math.max(5, +$('#dur').value || DEF.dur));
  draft.free = [$('#f0').value || DEF.free[0], $('#f1').value || DEF.free[1]];
  if (mins(draft.free[1]) <= mins(draft.free[0])) draft.free = DEF.free.slice();
  draft.bft = +$('#bft').value; draft.vis = +$('#vis').value;
  draft.days = [...document.querySelectorAll('#days input:checked')].map(i => +i.value);
  const moved = JSON.stringify([draft.home, draft.work]) !== locKey();
  cfg = draft; store(KEY, cfg); dlg.close();
  view = {day: null, mode: null};
  if (moved) { data = null; refresh(true); } else if (data) use(data.map(L => ({hourly: L.h})));
  else refresh(true);
}

// ---------- events ----------
$('#openSet').addEventListener('click', openSettings);
$('#setSave').addEventListener('click', saveSettings);
$('#homeSearch').addEventListener('click', () => search('home'));
$('#workSearch').addEventListener('click', () => search('work'));
$('#homeQ').addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); search('home'); } });
$('#workQ').addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); search('work'); } });
$('#homeGeo').addEventListener('click', geo);
$('#setForm').addEventListener('submit', e => { if (e.submitter && e.submitter.value !== 'cancel') e.preventDefault(); });
$('#dToday').addEventListener('click', () => { view.day = 0; view.mode = null; render(); });
$('#dTom').addEventListener('click', () => { view.day = 1; view.mode = null; render(); });
$('#mWork').addEventListener('click', () => { view.mode = 'work'; render(); });
$('#mFree').addEventListener('click', () => { view.mode = 'free'; render(); });
$('#refresh').addEventListener('click', () => refresh(true));
$('#clean').addEventListener('click', () => {
  const n = new Date(); cfg.clean = `${dayKey(n)}T${pad(n.getHours())}:00`; store(KEY, cfg);
  if (data) use(data.map(L => ({hourly: L.h})));
});
$('#unclean').addEventListener('click', () => { cfg.clean = ''; store(KEY, cfg); if (data) use(data.map(L => ({hourly: L.h}))); });
document.addEventListener('visibilitychange', () => { if (!document.hidden) { view = {day: null, mode: null}; refresh(false); } });

// ---------- start ----------
const c = load(CACHE, null);
if (c && c.key === locKey()) { fetchedAt = c.at; use(c.j); stamp(); }
render();
if (!cfg.home) openSettings(); else refresh(true);
}
