// Motogo: kan ik vandaag met de motor?
// Weerdata van Open-Meteo (gratis, geen sleutel). Instellingen staan alleen in localStorage op de telefoon.
{
const $ = s => document.querySelector(s);
const KEY = 'motogo', CACHE = 'motogo-cache2';
const DEF = {home: null, work: null, dep: '07:30', ret: '17:00', dur: 30, days: [1, 2, 3, 4, 5],
  bft: 6, vis: 200, clean: ''};
// vaste dagdelen voor vrije dagen
const PARTS = [['Ochtend', '08:00', '12:00'], ['Middag', '12:00', '18:00'], ['Avond', '18:00', '22:00']];
const DN = ['zondag', 'maandag', 'dinsdag', 'woensdag', 'donderdag', 'vrijdag', 'zaterdag'];
const MN = ['jan', 'feb', 'mrt', 'apr', 'mei', 'jun', 'jul', 'aug', 'sep', 'okt', 'nov', 'dec'];
const BFT = [0, 1, 6, 12, 20, 29, 39, 50, 62, 75, 89, 103, 118]; // ondergrens km/u per windkracht
const SNOW_ICE = [56, 57, 66, 67, 71, 73, 75, 77, 85, 86];
const WET_CODES = [51, 53, 55, 56, 57, 61, 63, 65, 66, 67, 71, 73, 75, 77, 80, 81, 82, 85, 86]; // motregen, regen, sneeuw
const WORD = ['Go!', 'Twijfel', 'No go'];
const UNSURE = 4; // vanaf zoveel dagen vooruit is de verwachting onzeker
const DAYS_AHEAD = 7; // zoveel dagen in de lijst Komende dagen

// Schattingen
const WET_CAP = 0.6;     // mm water dat een wegdek maximaal vasthoudt (de rest loopt weg)
const WET_NAT = 0.15;    // mm: vanaf hier nat (no go); al een paar tiende mm motregen maakt de weg kletsnat
const WET_VOCHT = 0.03;  // mm: tot hier droog, daartussen bijna droog (go)
const SALT_TEMP = 0.5;   // °C wegdek of lucht: gemeenten strooien als het hieronder komt...
                         // ...en het wegdek vochtig is (regen, natte weg of rijp)
const SALT_WASH = 8;     // mm regen na het strooien om de pekel weg te spoelen

const load = (k, d) => { try { const v = JSON.parse(localStorage.getItem(k)); return v ?? d; } catch (e) { return d; } };
const store = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) {} };
let cfg = {...DEF, ...load(KEY, {})};
delete cfg.wk;
let data = null, fetchedAt = 0, sel = null, obs = null;

const pad = n => String(n).padStart(2, '0');
const dayKey = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const addDays = n => { const t = new Date(); return new Date(t.getFullYear(), t.getMonth(), t.getDate() + n); };
const mins = s => { const [h, m] = s.split(':').map(Number); return h * 60 + m; };
const fmt = (x, d = 0) => (x ?? 0).toLocaleString('nl-NL', {minimumFractionDigits: d, maximumFractionDigits: d});
const bft = kmh => { let b = 0; BFT.forEach((v, i) => { if (kmh >= v) b = i; }); return b; };
const esc = s => String(s).replace(/[&<>"']/g, c => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'}[c]));

// ---------- model ----------
function prep(L) {
  const h = L.h, n = h.time.length;
  L.wet = []; L.pekel = []; L.trig = []; L.last = [];
  let W = 0, act = false, rain = 0, trig = '', last = '';
  for (let i = 0; i < n; i++) {
    const p = h.precipitation[i] ?? 0, e = h.et0_fao_evapotranspiration[i] ?? 0, w = h.wind_speed_10m[i] ?? 0;
    const t = h.temperature_2m[i] ?? 10, s = h.soil_temperature_0cm[i] ?? t, dew = h.dew_point_2m?.[i];
    // waterfilm op het wegdek: zolang het regent of motregent droogt de weg niet op;
    // daarna verdamping (zon, warmte, wind), in de winter en bij vochtige lucht veel trager
    if (p > 0 || WET_CODES.includes(h.weather_code[i])) W = Math.min(WET_CAP, W + Math.max(p, 0.02));
    else W = Math.max(0, W - dryRate(h.time[i], e, w, t, dew));
    L.wet[i] = W;
    // strooimoment: koud wegdek én vocht (neerslag, natte weg of rijp: wegdek kouder dan dauwpunt)
    const cold = Math.min(t, s) <= SALT_TEMP;
    const moist = p >= 0.1 || W >= WET_VOCHT || (dew != null && s <= dew + 0.5) || SNOW_ICE.includes(h.weather_code[i]);
    if (cold && moist) { act = true; rain = 0; trig = last = h.time[i]; }
    else if (act) { rain += p; if (rain >= SALT_WASH) act = false; }
    L.pekel[i] = act && !(cfg.clean && trig <= cfg.clean);
    L.trig[i] = act ? trig : '';
    L.last[i] = last;
  }
}

function dryRate(time, e, w, t, dew) {
  const mo = +time.slice(5, 7);
  const season = [11, 12, 1, 2].includes(mo) ? 0.75 : [3, 10].includes(mo) ? 0.9 : 1;
  const humid = dew != null && t - dew < 1.5 ? 0.7 : 1; // bijna verzadigde lucht: weg droogt nauwelijks
  return (2 * e + 0.02 + 0.0015 * w) * season * humid;
}

// gemeten regen (Buienradar-meetstation dichtbij) verwerken in de afgelopen uren:
// valt er meer dan het model dacht, dan telt de gemeten hoeveelheid
function applyObs(L, loc) {
  L.obs = null;
  if (!obs?.length || !loc) return;
  const km = m => Math.hypot((m.lat - loc.lat) * 111, (m.lon - loc.lon) * 111 * Math.cos(loc.lat * Math.PI / 180));
  const m = obs.reduce((a, b) => km(b) < km(a) ? b : a);
  const age = Date.now() - new Date(m.ts);
  if (km(m) > 30 || age > 3 * 3600e3 || age < -15 * 60e3) return;
  const h = L.h, i = h.time.indexOf(m.ts.slice(0, 13) + ':00');
  if (i < 24) return;
  const k = Math.min(h.time.length - 1, i + (+m.ts.slice(14, 16) >= 30 ? 1 : 0)), p = h.precipitation;
  p[k] = Math.max(p[k] ?? 0, m.h1);
  let sum = 0; for (let j = k - 23; j <= k; j++) sum += p[j] ?? 0;
  const extra = m.h24 - sum;
  if (extra > 0.05) { let j = k; for (let x = k; x > k - 24; x--) if ((p[x] ?? 0) > 0) { j = x; break; } p[j] = (p[j] ?? 0) + extra; }
  L.obs = m;
}

const shortDay = ts => { const d = new Date(ts.slice(0, 10) + 'T12:00'); return `${DN[d.getDay()]} ${d.getDate()} ${MN[d.getMonth()]}`; };
const deg = x => `${fmt(x, Math.abs(x) < 5 ? 1 : 0)}\u00a0°C`;

// Elk uur krijgt per onderwerp een regel: lv (0 go, 1 twijfel, 2 no go), txt voor de lijst, sum voor het blokje bovenin.
// sev bepaalt welk uur/welke plaats het zwaarst weegt als het niveau gelijk is.
function evalHour(L, i) {
  const h = L.h, r = [], add = (cat, lv, txt, sum, sev = 0) => r.push({cat, lv, txt, sum: sum || txt, sev});
  const t = h.temperature_2m[i], s = h.soil_temperature_0cm[i] ?? t, p = h.precipitation[i] ?? 0;
  const pp = h.precipitation_probability[i] ?? 0, w = h.wind_speed_10m[i] ?? 0, g = h.wind_gusts_10m[i] ?? 0;
  const v = h.visibility[i], c = h.weather_code[i] ?? 0, m = Math.min(t, s), b = bft(w);

  if (p >= 0.1) add('regen', 2, `Regen (${pp}% kans)`, 'Regen', 1000 + p);
  else if ([51, 53, 55].includes(c)) add('regen', 1, 'Kans op motregen', 'Kans op motregen', 900);
  else if (pp >= 50) add('regen', 2, `${pp}% kans`, `Regenkans ${pp}%`, pp);
  else if (pp >= 25) add('regen', 1, `${pp}% kans`, `Regenkans ${pp}%`, pp);
  else add('regen', 0, `Droog (${pp}% kans)`, '', pp);

  const W = L.wet[i];
  if (W >= WET_NAT) add('wegdek', 2, 'Nat', 'Wegdek nat', 2);
  else if (W >= WET_VOCHT) add('wegdek', 0, 'Bijna droog', '', 1);
  else add('wegdek', 0, 'Droog', '', 0);

  if (m <= 0) add('vorst', 2, `Ja, ${deg(m)}`, `Vorst (${deg(m)})`, -m);
  else if (m <= 2) add('vorst', 1, `Bijna, ${deg(m)}`, `Bijna vorst (${deg(m)})`, -m);
  else add('vorst', 0, `Nee, minimaal ${deg(m)}`, '', -m);

  if (L.pekel[i]) add('pekel', 2, `Waarschijnlijk, gestrooid ${shortDay(L.trig[i])}`, 'Waarschijnlijk pekel', 9);
  else if (L.trig[i]) add('pekel', 0, 'Nee, jij gaf aan dat de weg schoon is', '', 4);
  else {
    let lo = 99; for (let k = Math.max(0, i - 24); k <= i; k++) lo = Math.min(lo, h.temperature_2m[k] ?? 99, h.soil_temperature_0cm[k] ?? 99);
    if (L.last[i] && L.last[i] >= h.time[Math.max(0, i - 7 * 24)]) add('pekel', 0, `Nee, gestrooid ${shortDay(L.last[i])} maar weggeregend`, '', 3);
    else if (lo <= 2) add('pekel', 0, `Nee: wel koud geweest (${deg(lo)}), maar droog, dus niet gestrooid`, '', 2);
    else add('pekel', 0, 'Nee, geen strooiweer', '', 0);
  }

  const gust = g >= 50 ? `, stoten ${fmt(g)} km/u` : '';
  if (b >= cfg.bft || g >= 75) add('wind', 2, `Kracht ${b}${gust}`, `Harde wind, kracht ${b}`, b * 1000 + g);
  else if (b >= cfg.bft - 1) add('wind', 1, `Kracht ${b}${gust}`, `Stevige wind, kracht ${b}`, b * 1000 + g);
  else add('wind', 0, `Kracht ${b}${gust}`, '', b * 1000 + g);

  if (v != null && v < cfg.vis) add('mist', 2, `Dicht, ${fmt(v)} m zicht`, 'Dichte mist', -v);
  else if (v != null && v < 1000) add('mist', 0, `Licht, ${fmt(v)} m zicht`, '', -v);
  else add('mist', 0, 'Nee', '', -(v ?? 99999));

  if (SNOW_ICE.includes(c)) add('sneeuw', 2, 'Sneeuw of ijzel', '', 1);
  if (c >= 95) add('onweer', 2, 'Onweer', '', 1);
  return {lv: Math.max(...r.map(x => x.lv)), r};
}

const CATS = [['regen', 'Regen'], ['wegdek', 'Wegdek'], ['vorst', 'Vorst'], ['pekel', 'Pekel'], ['wind', 'Wind'], ['mist', 'Mist'], ['sneeuw', 'Sneeuw'], ['onweer', 'Onweer']];

const idx = (L, day, H) => L.h.time.indexOf(`${day}T${pad(H)}:00`);
// hele uren die een tijdvak raken, bijv. 07:30–08:00 → [7]
const hoursOf = (a, b) => { const o = []; for (let H = Math.floor(a / 60); H < Math.max(Math.ceil(b / 60), Math.floor(a / 60) + 1) && H < 24; H++) o.push(H); return o; };

function evalSpan(locs, day, hours) {
  const seen = new Map(); let lv = 0, n = 0;
  const per = hours.map(H => {
    let hl = 0, ok = false;
    for (const L of locs) {
      const i = idx(L, day, H); if (i < 0) continue; ok = true; n++;
      const e = evalHour(L, i); hl = Math.max(hl, e.lv);
      // per onderwerp alleen het ergste geval over alle uren en plaatsen
      for (const x of e.r) { const o = seen.get(x.cat); if (!o || x.lv > o.lv || (x.lv === o.lv && x.sev > o.sev)) seen.set(x.cat, x); }
    }
    lv = Math.max(lv, hl); return ok ? hl : null;
  });
  const rows = CATS.filter(([k]) => seen.has(k)).map(([k, name]) => ({...seen.get(k), name}));
  const worst = rows.filter(x => x.lv === lv && lv > 0);
  return {lv, rows, worst, n, per};
}

// tijdvakken van een dag: werkdag = heen + terug, vrije dag = ochtend, middag en avond
function slotsFor(d) {
  const work = cfg.work && cfg.days.includes(d.getDay());
  if (work) {
    const a = mins(cfg.dep), b = mins(cfg.ret);
    return {work, slots: [
      {name: 'Heen', label: cfg.dep, route: `${cfg.home.name} → ${cfg.work.name}`, hrs: hoursOf(a, a + cfg.dur), end: a + cfg.dur},
      {name: 'Terug', label: cfg.ret, route: `${cfg.work.name} → ${cfg.home.name}`, hrs: hoursOf(b, b + cfg.dur), end: b + cfg.dur}]};
  }
  return {work, slots: PARTS.map(([name, a, b]) =>
    ({name, label: `${+a.slice(0, 2)}–${+b.slice(0, 2)} uur`, route: `Rond ${cfg.home.name}`, hrs: hoursOf(mins(a), mins(b)), end: mins(b), block: true}))};
}

function judgeDay(d) {
  const [home, work] = data, day = dayKey(d), {work: isWork, slots} = slotsFor(d);
  for (const s of slots) {
    s.e = evalSpan(isWork ? [home, work] : [home], day, s.hrs);
    if (s.block) {
      // vrije dag: go als het hele dagdeel goed is, twijfel als minstens de helft aaneengesloten goed is
      let best = [], run = [];
      s.hrs.forEach((H, k) => { if (s.e.per[k] === 0) { run.push(H); if (run.length > best.length) best = run.slice(); } else run = []; });
      const all = best.length === s.hrs.length;
      s.lv = all ? 0 : best.length * 2 >= s.hrs.length ? 1 : 2;
      s.best = best;
      s.why = all ? '' : s.lv === 1 ? `Goed van ${best[0]} tot ${best[best.length - 1] + 1} uur` : s.e.worst[0]?.sum;
    } else { s.lv = s.e.lv; s.why = s.e.worst.map(x => x.sum).slice(0, 2).join(', '); }
    if (!s.e.n) { s.lv = null; s.why = 'Geen weerdata'; }
  }
  const lvs = slots.map(s => s.lv).filter(x => x != null);
  const lv = !lvs.length ? null : isWork ? Math.max(...lvs) : Math.min(...lvs);
  return {d, day, isWork, slots, lv};
}

// werkdag: regent het tussen heen en terug (waar de motor geparkeerd staat)?
function rainBetween(J) {
  if (!J.isWork) return '';
  const L = data[1] || data[0], from = J.slots[0].hrs.at(-1) + 1, to = J.slots[1].hrs[0] - 1;
  const wet = [];
  for (let H = from; H <= to; H++) { const i = idx(L, J.day, H); if (i >= 0 && (L.h.precipitation[i] ?? 0) >= 0.1) wet.push([H, L.h.precipitation[i]]); }
  if (!wet.length) return '';
  const max = Math.max(...wet.map(x => x[1]));
  const kind = max < 0.5 ? 'lichte regen' : max < 2 ? 'regen' : 'flinke regen';
  const span = `${wet[0][0]}–${wet.at(-1)[0] + 1} uur`;
  return `Tussendoor ${kind}, ${span}.${J.lv === 0 ? ' Je ritten blijven droog.' : ''}`;
}

// welke dag tonen: vandaag, maar vanaf 16:00 (of als de dag al voorbij is) morgen
const TOMORROW_FROM = 16 * 60;
function autoDay() {
  const now = new Date(), nowM = now.getHours() * 60 + now.getMinutes();
  const {slots} = slotsFor(addDays(0));
  return nowM >= TOMORROW_FROM || nowM > slots[slots.length - 1].end ? 1 : 0;
}

// ---------- weergave ----------
function dayName(d) {
  const diff = Math.round((d - addDays(0)) / 864e5);
  const base = diff === 0 ? 'Vandaag' : diff === 1 ? 'Morgen' : DN[d.getDay()][0].toUpperCase() + DN[d.getDay()].slice(1);
  return {base, full: `${base} ${d.getDate()} ${MN[d.getMonth()]}`};
}

function render() {
  if (!cfg.home) { setHero(null, 'Welkom'); $('#day').textContent = ''; $('#between').textContent = ''; $('#when').textContent = 'Stel eerst je woonplaats in'; return; }
  if (!data) return;
  // altijd een week vooruit: vandaag + 6 dagen
  const offs = Array.from({length: DAYS_AHEAD}, (_, o) => o).filter(o => data[0].h.time.includes(`${dayKey(addDays(o))}T12:00`));
  if (sel == null || !offs.includes(sel)) sel = offs.includes(autoDay()) ? autoDay() : offs[0] ?? 0;
  const J = judgeDay(addDays(sel)), nm = dayName(J.d);
  setHero(J.lv, J.lv == null ? '?' : WORD[J.lv]);
  // groot en duidelijk: voor welke dag geldt het oordeel
  $('#day').textContent = nm.base;
  const wd = sel <= 1 ? DN[J.d.getDay()] + ' ' : '';
  $('#when').textContent = `${wd}${J.d.getDate()} ${MN[J.d.getMonth()]} · ${J.isWork ? 'werkdag' : 'vrije dag'}${sel >= UNSURE ? ' · onzeker' : ''}`;
  $('#slots').className = 'slots n' + J.slots.length;
  $('#between').textContent = rainBetween(J);
  $('#slots').innerHTML = J.slots.map(s => `<div class="slot l${s.lv ?? 0}"><div class="k"><b>${esc(s.name)}</b> <span>${esc(s.label)}</span></div>
    <div class="v cond"><i></i>${s.lv == null ? '–' : WORD[s.lv]}</div><div class="r">${esc(s.why || 'Alles in orde')}</div></div>`).join('');
  $('#det').innerHTML = J.slots.map(detail).join('');
  renderStrip(J, nm.base);
  renderDays(offs);
  renderPekel(J);
  renderRules();
}

function setHero(lv, word) {
  $('#hero').className = 'hero' + (lv == null ? '' : ' l' + lv);
  $('#word').textContent = word;
  const m = document.querySelector('meta[name=theme-color]');
  const col = lv == null ? '#4a5057' : ['#1d9a55', '#f0a00c', '#d8322a'][lv];
  if (m) m.content = col;
  document.documentElement.style.setProperty('--hc', col);
}

function detail(s) {
  const rows = s.e.rows.map(x => `<li class="l${x.lv}"><span>${esc(x.name)}</span><b>${esc(x.txt)}</b></li>`).join('');
  return `<section class="l${s.lv ?? 0}"><h3>${esc(s.name)} ${esc(s.label)}</h3><div class="note" style="margin:0">${esc(s.route)}</div>
    ${s.e.n ? `<ul>${rows}</ul>` : '<p class="note">Geen weerdata voor deze uren.</p>'}</section>`;
}

function renderStrip(J, base) {
  $('#stripT').textContent = `Per uur, ${base.toLowerCase()}`;
  const [home, work] = data, locs = J.isWork ? [home, work] : [home];
  const on = new Set(J.isWork ? J.slots.flatMap(s => s.hrs) : []), out = [];
  for (let H = 6; H <= 22; H++) {
    let lv = 0, t = null;
    for (const L of locs) { const i = idx(L, J.day, H); if (i < 0) continue; lv = Math.max(lv, evalHour(L, i).lv); t = t == null ? L.h.temperature_2m[i] : Math.min(t, L.h.temperature_2m[i]); }
    if (t == null) continue;
    out.push(`<div class="hr${on.has(H) ? ' on' : ''}"><div class="t">${H}</div><div class="c l${lv}">${fmt(t)}</div></div>`);
  }
  $('#strip').innerHTML = out.join('');
}

function renderDays(offs) {
  $('#days').innerHTML = offs.map(o => {
    const J = judgeDay(addDays(o)), nm = dayName(J.d);
    const tags = J.slots.map(s => `<span class="tag l${s.lv ?? 0}"><i></i>${esc(s.name)}</span>`).join('');
    return `<li><button type="button" data-o="${o}" aria-current="${o === sel}"><span class="d">${esc(nm.base)}<small>${J.d.getDate()} ${MN[J.d.getMonth()]} · ${J.isWork ? 'werkdag' : 'vrij'}${o >= UNSURE ? ' · onzeker' : ''}</small></span><span class="tags">${tags}</span></button></li>`;
  }).join('');
  $('#days').querySelectorAll('button').forEach(b => b.addEventListener('click', () => { sel = +b.dataset.o; render(); window.scrollTo({top: 0, behavior: 'smooth'}); }));
}

function renderPekel(J) {
  const home = data[0], hrs = J.slots.flatMap(s => s.hrs);
  let trig = '', active = false;
  for (const H of hrs) { const i = idx(home, J.day, H); if (i >= 0 && home.trig[i]) { trig = home.trig[i]; active = active || home.pekel[i]; } }
  const box = $('#pekel');
  if (!trig) { box.innerHTML = ''; return; }
  const [d, t] = trig.split('T'), dd = new Date(d + 'T12:00');
  const when = `${DN[dd.getDay()]} ${dd.getDate()} ${MN[dd.getMonth()]} rond ${t}`;
  box.innerHTML = active
    ? `<div class="pekel"><p><b>Waarschijnlijk pekel.</b> Het wegdek was ${esc(when)} koud en vochtig, dan strooien gemeenten. Sindsdien is er te weinig regen gevallen om het weg te spoelen.</p><button class="btn" type="button" id="clean">De weg is schoon</button></div>`
    : `<div class="pekel"><p>Pekelwaarschuwing staat uit: jij gaf aan dat de weg schoon is (laatste strooimoment ${esc(when)}).</p><button class="btn" type="button" id="unclean">Zet weer aan</button></div>`;
  $('#clean')?.addEventListener('click', () => { const n = new Date(); cfg.clean = `${dayKey(n)}T${pad(n.getHours())}:00`; store(KEY, cfg); reprep(); });
  $('#unclean')?.addEventListener('click', () => { cfg.clean = ''; store(KEY, cfg); reprep(); });
}

function renderRules() {
  $('#rules').innerHTML = [
    'Vorst: wegdek of lucht 0 °C of kouder (tot 2 °C: twijfel)',
    `Pekel: na een koud én vochtig wegdek (≤ ${fmt(SALT_TEMP, 1)} °C met regen, natte weg of rijp) strooien gemeenten; no go tot er ${SALT_WASH} mm regen is gevallen`,
    'Regen, of regenkans 50% of meer (25–50%: twijfel)',
    'Nat wegdek; bijna droog is go. Tijdens motregen droogt de weg niet, in de winter droogt hij traag. Gemeten regen van Buienradar telt mee',
    `Wind: windkracht ${cfg.bft} of meer, of stoten vanaf 75 km/u`,
    `Mist: zicht onder ${cfg.vis} meter`,
    'Kou op zich telt niet mee',
    'Werkdag: go als heen én terug go zijn. Vrije dag: go als de ochtend, middag of avond go is',
    'Vanaf 4 dagen vooruit is de verwachting onzeker: kijk die ochtend nog even opnieuw',
  ].map(t => `<li>${esc(t)}</li>`).join('');
}

const showMsg = t => { $('#msg').innerHTML = t ? `<div class="msg">${esc(t)}</div>` : ''; };

// ---------- data ----------
const locKey = () => JSON.stringify([cfg.home, cfg.work]);
function use(raw) {
  const locs = [cfg.home, cfg.work];
  data = raw.map((x, n) => { const L = {h: {...x.hourly, precipitation: x.hourly.precipitation.slice()}}; applyObs(L, locs[n]); prep(L); return L; });
  if (!cfg.work) data.length = 1; render();
}
async function getObs() {
  try {
    const r = await fetch('https://data.buienradar.nl/2.0/feed/json'); if (!r.ok) return null;
    return (await r.json()).actual.stationmeasurements.filter(m => m.rainFallLast24Hour != null && m.timestamp)
      .map(m => ({name: m.stationname.replace('Meetstation ', ''), lat: m.lat, lon: m.lon, ts: m.timestamp, h1: m.rainFallLastHour ?? 0, h24: m.rainFallLast24Hour}));
  } catch { return null; }
}
function reprep() { if (data) use(data.map(L => ({hourly: L.h}))); }
function stamp() { if (!fetchedAt) return; const d = new Date(fetchedAt); $('#stamp').textContent = `Bijgewerkt ${pad(d.getHours())}:${pad(d.getMinutes())} · ${cfg.home?.name ?? ''}${cfg.work ? ' en ' + cfg.work.name : ''}`;
  const st = [...new Set((data || []).map(L => L.obs?.name).filter(Boolean))];
  if (st.length) $('#stamp').textContent += ` · gemeten regen: ${st.join(' en ')}`; }

async function refresh(force) {
  if (!cfg.home) return;
  if (!force && data && Date.now() - fetchedAt < 15 * 60e3) return;
  const locs = [cfg.home]; if (cfg.work) locs.push(cfg.work);
  const vars = 'temperature_2m,dew_point_2m,precipitation,precipitation_probability,weather_code,wind_speed_10m,wind_gusts_10m,visibility,soil_temperature_0cm,et0_fao_evapotranspiration';
  const u = `https://api.open-meteo.com/v1/forecast?latitude=${locs.map(l => l.lat).join(',')}&longitude=${locs.map(l => l.lon).join(',')}&hourly=${vars}&past_days=7&forecast_days=8&timezone=Europe%2FAmsterdam`;
  $('#stamp').textContent = 'Bijwerken…';
  try {
    const [r, o] = await Promise.all([fetch(u), getObs()]); if (!r.ok) throw new Error('HTTP ' + r.status);
    let j = await r.json(); if (!Array.isArray(j)) j = [j];
    obs = o; fetchedAt = Date.now(); store(CACHE, {at: fetchedAt, key: locKey(), j, obs});
    use(j); showMsg('');
  } catch (e) {
    showMsg(data ? 'Geen verbinding. Je ziet het laatst opgehaalde weer.' : 'Het weer kon niet worden opgehaald. Controleer je internet en probeer het opnieuw.');
  }
  stamp();
}

// ---------- instellingen ----------
const dlg = $('#set');
let draft = null;
const BFT_KMH = {5: 29, 6: 39, 7: 50, 8: 62};

// knoppenrij om één waarde te kiezen
function seg(id, opts, key) {
  const el = $('#' + id);
  el.innerHTML = opts.map(([v, t]) => `<button type="button" data-v="${v}" aria-pressed="${draft[key] === v}">${esc(t)}</button>`).join('');
  el.querySelectorAll('button').forEach(b => b.addEventListener('click', () => {
    draft[key] = +b.dataset.v; el.querySelectorAll('button').forEach(x => x.setAttribute('aria-pressed', x === b)); sums();
  }));
}

function openSettings() {
  draft = JSON.parse(JSON.stringify(cfg));
  $('#setIntro').textContent = cfg.home ? '' : 'Welkom! Vul in waar je woont en werkt en wanneer je rijdt.';
  $('#setIntro').hidden = !!cfg.home;
  $('#dep').value = draft.dep; $('#ret').value = draft.ret;
  $('#wd').innerHTML = [1, 2, 3, 4, 5, 6, 0].map(d => `<label><input type="checkbox" value="${d}" ${draft.days.includes(d) ? 'checked' : ''} aria-label="${DN[d]}">${DN[d].slice(0, 2)}</label>`).join('');
  seg('dur', [15, 20, 30, 45, 60].map(v => [v, `${v} min`]), 'dur');
  seg('bft', [5, 6, 7, 8].map(v => [v, String(v)]), 'bft');
  seg('vis', [100, 200, 500].map(v => [v, `${v} m`]), 'vis');
  placeUI('home'); placeUI('work'); sums();
  dlg.showModal ? dlg.showModal() : dlg.setAttribute('open', '');
  $('.dbody').scrollTop = 0;
}

// locatie: vaste regel met Wijzig, of een zoekveld met suggesties terwijl je typt
function placeUI(which) {
  const box = $(`#${which}Box`), p = draft[which], lab = which === 'home' ? 'Thuis' : 'Werk (niet verplicht)';
  if (p && !box.dataset.edit) {
    box.innerHTML = `<div class="lab">${lab}</div><div class="chip"><span><b>${esc(p.name)}</b>${p.region ? `<small>${esc(p.region)}</small>` : ''}</span>
      <span class="acts"><button type="button" class="lnk" data-a="edit">Wijzig</button>${which === 'work' ? '<button type="button" class="lnk" data-a="del">Wis</button>' : ''}</span></div>`;
    box.querySelector('[data-a=edit]').addEventListener('click', () => { box.dataset.edit = '1'; placeUI(which); box.querySelector('input').focus(); });
    box.querySelector('[data-a=del]')?.addEventListener('click', () => { draft.work = null; placeUI('work'); sums(); });
    return;
  }
  box.innerHTML = `<label class="lab" for="${which}Q">${lab}</label>
    <input id="${which}Q" type="search" placeholder="${which === 'home' ? 'Typ je woonplaats' : 'Typ je werkplaats'}" autocomplete="off" enterkeyhint="search">
    ${which === 'home' ? '<button type="button" class="geo" id="homeGeo">Gebruik mijn huidige locatie</button>' : ''}
    <ul class="sug" id="${which}Sug"></ul>`;
  const inp = box.querySelector('input'), ul = box.querySelector('.sug');
  let timer = 0, res = [], seq = 0;
  const pick = x => { draft[which] = x; delete box.dataset.edit; placeUI(which); sums(); };
  inp.addEventListener('input', () => {
    clearTimeout(timer); const q = inp.value.trim();
    if (q.length < 2) { ul.innerHTML = ''; return; }
    timer = setTimeout(async () => {
      const my = ++seq;
      try {
        const r = await fetch(`https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(q)}&count=6&language=nl&format=json`);
        const j = await r.json(); if (my !== seq) return;
        res = (j.results || []).map(x => ({name: x.name, region: [x.admin1, x.country].filter(Boolean).join(', '), lat: +x.latitude.toFixed(3), lon: +x.longitude.toFixed(3)}));
        ul.innerHTML = res.length ? res.map((x, k) => `<li><button type="button" data-k="${k}">${esc(x.name)} <small>${esc(x.region)}</small></button></li>`).join('')
          : '<li class="note">Niets gevonden. Probeer een andere schrijfwijze.</li>';
        ul.querySelectorAll('button').forEach(b => b.addEventListener('click', () => pick(res[+b.dataset.k])));
      } catch (e) { ul.innerHTML = '<li class="note">Zoeken lukt niet zonder internet.</li>'; }
    }, 250);
  });
  inp.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); if (res[0]) pick(res[0]); } });
  if (p) inp.addEventListener('blur', () => setTimeout(() => { if (box.dataset.edit && !box.contains(document.activeElement) && !inp.value) { delete box.dataset.edit; placeUI(which); } }, 200));
  box.querySelector('#homeGeo')?.addEventListener('click', () => {
    if (!navigator.geolocation) return;
    ul.innerHTML = '<li class="note">Locatie bepalen…</li>';
    navigator.geolocation.getCurrentPosition(pos => pick({name: 'Huidige locatie', region: '', lat: +pos.coords.latitude.toFixed(3), lon: +pos.coords.longitude.toFixed(3)}),
      () => { ul.innerHTML = '<li class="note">Locatie niet beschikbaar. Typ je woonplaats.</li>'; }, {timeout: 10000});
  });
}

const plus = (t, m) => { const x = mins(t) + m; return `${pad(Math.floor(x / 60) % 24)}:${pad(x % 60)}`; };
const dayList = ds => {
  const order = [1, 2, 3, 4, 5, 6, 0].filter(d => ds.includes(d)), ab = d => DN[d].slice(0, 2);
  if (!order.length) return '';
  const runs = []; let run = [order[0]];
  for (let k = 1; k < order.length; k++) {
    const prev = [1, 2, 3, 4, 5, 6, 0].indexOf(run[run.length - 1]), cur = [1, 2, 3, 4, 5, 6, 0].indexOf(order[k]);
    if (cur === prev + 1) run.push(order[k]); else { runs.push(run); run = [order[k]]; }
  }
  runs.push(run);
  return runs.map(r => r.length > 2 ? `${ab(r[0])}–${ab(r[r.length - 1])}` : r.map(ab).join(', ')).join(', ');
};

// zinnetjes onder elk onderdeel: wat betekent deze instelling?
function sums() {
  const dep = $('#dep').value || draft.dep, ret = $('#ret').value || draft.ret;
  const days = [...document.querySelectorAll('#wd input:checked')].map(i => +i.value);
  $('#workSum').textContent = !draft.work ? 'Stel een werkplek in om op werkdagen heen en terug te laten beoordelen.'
    : !days.length ? 'Geen werkdagen gekozen: elke dag geldt als vrije dag.'
    : `Op ${dayList(days)} beoordeelt Motogo heen (${dep}–${plus(dep, draft.dur)}) en terug (${ret}–${plus(ret, draft.dur)}).`;
  $('#limSum').textContent = `No go bij gemiddeld ${BFT_KMH[draft.bft]} km/u wind of meer, en bij zicht onder ${draft.vis} meter.`;
}

function saveSettings() {
  if (!draft.home) { const i = $('#homeQ'); if (i) { i.focus(); i.placeholder = 'Kies eerst je woonplaats'; } $('.dbody').scrollTop = 0; return; }
  draft.dep = $('#dep').value || DEF.dep; draft.ret = $('#ret').value || DEF.ret;
  draft.days = [...document.querySelectorAll('#wd input:checked')].map(i => +i.value);
  const moved = JSON.stringify([draft.home, draft.work].map(p => p && [p.lat, p.lon])) !== JSON.stringify([cfg.home, cfg.work].map(p => p && [p.lat, p.lon]));
  delete $('#homeBox').dataset.edit; delete $('#workBox').dataset.edit;
  cfg = draft; store(KEY, cfg); dlg.close(); sel = null;
  if (moved || !data) { data = null; refresh(true); } else { reprep(); stamp(); }
}

// ---------- events ----------
$('#openSet').addEventListener('click', openSettings);
$('#setSave').addEventListener('click', saveSettings);
['dep', 'ret'].forEach(id => $('#' + id).addEventListener('input', sums));
$('#wd').addEventListener('change', sums);
dlg.addEventListener('close', () => { delete $('#homeBox').dataset.edit; delete $('#workBox').dataset.edit; });
$('#refresh').addEventListener('click', () => refresh(true));
document.addEventListener('visibilitychange', () => { if (!document.hidden) { sel = null; refresh(false); render(); } });

// ---------- start ----------
const c = load(CACHE, null);
if (c && c.key === locKey()) { fetchedAt = c.at; obs = c.obs || null; use(c.j); stamp(); }
render();
if (!cfg.home) openSettings(); else refresh(true);
}
