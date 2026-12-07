// Vamos Andy · El Cruce 2026 · widget para Scriptable
// Pantalla bloqueada: rectangular, circular y en línea. Pantalla de inicio: chico, mediano y grande.
// Datos en vivo de my.raceresult.com. La página en tiempo real: https://florplanella-max.github.io/vamos-andy/

const EVENT = 437536;
const PID = 991;
const NICK = "Andy";
const STAGES = ["etapa1", "etapa2", "etapa3"];
const PAGE = "https://florplanella-max.github.io/vamos-andy/";
const BG = "#151a20", PANEL = "#1e242d", INK = "#f2f4f7", MUT = "#8a94a3";
const ACC = "#e4572e", ACC2 = "#ff8a5c", PEND = "#343d4a";

// ------------------------------------------------------------------ datos

async function getText(url) {
  const r = new Request(url);
  r.headers = { "User-Agent": "Mozilla/5.0" };
  r.timeoutInterval = 15;
  return await r.loadString();
}

async function server() {
  try {
    const j = JSON.parse(await getText(`https://my.raceresult.com/${EVENT}/etapa1/config?lang=en&mid=0`));
    return "https://" + (j.Server || "my.raceresult.com");
  } catch (e) {
    return "https://my1.raceresult.com";
  }
}

// The view endpoint is an event stream that sends one event and closes.
function feedHtml(raw) {
  const line = raw.split(/\r?\n/).find(l => l.startsWith("data: "));
  if (!line) return "";
  const texts = [];
  const walk = o => {
    if (Array.isArray(o)) o.forEach(walk);
    else if (o && typeof o === "object") {
      for (const k of Object.keys(o)) {
        if (k === "Text" && typeof o[k] === "string") texts.push(o[k]);
        else walk(o[k]);
      }
    }
  };
  walk(JSON.parse(line.slice(6)));
  return texts.join("\n");
}

const ENT = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " };
function decode(s) {
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e) => {
    const l = e.toLowerCase();
    if (l[0] === "#") return String.fromCodePoint(l[1] === "x" ? parseInt(l.slice(2), 16) : parseInt(l.slice(1), 10));
    return ENT[l] !== undefined ? ENT[l] : m;
  });
}
const clean = s => decode((s || "").replace(/<[^>]+>/g, "")).trim();
const first = (re, t) => { const m = t.match(re); return m ? clean(m[1]) : ""; };
const hasTime = v => !!v && v !== "–" && v !== "-";

// Elevation lines from the page's own chart: [u 0..1, elevation 0..1] per stage.
function profiles(doc) {
  const m = doc.match(/<svg[\s\S]*?<\/svg>/);
  if (!m) return [];
  const svg = m[0];
  const panels = [...svg.matchAll(/<rect fill="#f7f8fa" height="\d+" rx="\d+" width="([\d.]+)" x="([\d.]+)"/g)]
    .map(a => [parseFloat(a[2]), parseFloat(a[1])]).sort((a, b) => a[0] - b[0]);
  const out = [];
  for (const pm of svg.matchAll(/<polyline fill="none" points="([^"]+)"/g)) {
    const xy = pm[1].trim().split(/\s+/).map(p => p.split(",").map(Number));
    const x0 = xy[0][0];
    const panel = panels.find(([px, pw]) => px - 1 <= x0 && x0 <= px + pw);
    if (!panel) continue;
    const [px, pw] = panel;
    out.push(xy.map(([x, y]) => [(x - px) / pw, (232 - y) / 192])); // y=40 top, 232 floor
  }
  return out;
}

// The site's "Próximo punto" can lag a checkpoint behind (it said Filo after he passed Filo).
// Trust his times: the next checkpoint is the first one without a time after the last one he passed.
// If the site's estimate is for a different checkpoint, drop it rather than show a wrong time.
function fixLive(live, rows) {
  const has = v => !!v && v !== "–" && v !== "-";
  let lastIdx = -1;
  rows.forEach((r, i) => { if (has(r[3])) lastIdx = i; });
  const next = lastIdx >= 0 && lastIdx < rows.length - 1 ? rows[lastIdx + 1][0] : "";
  if (live["Próximo punto"] && live["Próximo punto"] !== next) {
    live["Próximo punto"] = next;
    live["Paso estimado"] = "–";
  }
  return live;
}

function parse(doc) {
  const live = {};
  for (const m of doc.matchAll(/class="k">([\s\S]*?)<\/div>\s*<div class="v">([\s\S]*?)<\/div>/g)) live[clean(m[1])] = clean(m[2]);
  const rows = [];
  const ti = doc.indexOf("<table");
  if (ti >= 0) {
    for (const tr of doc.slice(ti).matchAll(/<tr[^>]*>([\s\S]*?)<\/tr>/g)) {
      const cells = [...tr[1].matchAll(/<td[^>]*>([\s\S]*?)<\/td>/g)].map(c => clean(c[1]));
      if (cells.length === 4) rows.push(cells);
    }
  }
  return {
    name: first(/<h2>([\s\S]*?)<\/h2>/, doc),
    total: first(/class="tot">[\s\S]*?<b>([\s\S]*?)<\/b>/, doc),
    place: first(/class="pp">([\s\S]*?)<\/div>/, doc),
    done: first(/Etapas completas: (\d+\/\d+)/, doc),
    title: first(/class="tag">([\s\S]*?)<\/span>/, doc),
    km: first(/class="tag">[\s\S]*?<\/span>([\s\S]*?)<\/b>/, doc),
    time: first(/class="big">([\s\S]*?)<\/div>/, doc),
    live: fixLive(live, rows), rows, profiles: profiles(doc),
  };
}

async function fetchStages() {
  const base = await server();
  const out = [];
  for (const slug of STAGES) {
    try {
      const d = parse(feedHtml(await getText(`${base}/${EVENT}/${slug}/view?lang=en&mid=0&pid=${PID}`)));
      if (d.rows.length) { d.slug = slug; out.push(d); }
    } catch (e) { /* one stage failing should not blank the widget */ }
  }
  if (!out.length) throw new Error("sin datos");
  return out;
}

// Last good data, so a failed refresh still shows something.
const fm = FileManager.local();
const CACHE = fm.joinPath(fm.cacheDirectory(), "vamos-andy.json");
async function loadStages() {
  try {
    const stages = await fetchStages();
    try { fm.writeString(CACHE, JSON.stringify({ at: Date.now(), stages })); } catch (e) {}
    return { stages, stale: false, at: Date.now() };
  } catch (e) {
    if (fm.fileExists(CACHE)) {
      const c = JSON.parse(fm.readString(CACHE));
      return { stages: c.stages, stale: true, at: c.at };
    }
    return null;
  }
}

// Argentina is UTC-3 all year; split clock times on the page are Argentine.
function arSecsNow() {
  const d = new Date(Date.now() - 3 * 3600e3);
  return d.getUTCHours() * 3600 + d.getUTCMinutes() * 60 + d.getUTCSeconds();
}
function clockSecs(s) {
  const p = (s || "").split(":").map(Number);
  if (p.length < 2 || p.some(isNaN)) return NaN;
  return p[0] * 3600 + p[1] * 60 + (p[2] || 0);
}

// Where he probably is: last checkpoint, nudged toward the next by the page's own estimate.
function runnerKm(st) {
  const rows = st.rows;
  const passed = rows.filter(r => hasTime(r[3]));
  if (!passed.length) return { km: 0, moving: false };
  const last = passed[passed.length - 1];
  const km = parseFloat(last[1]) || 0;
  if (last[0] === "Llegada" || passed.length >= rows.length) return { km, moving: false };
  const nxt = rows[passed.length];
  const t0 = clockSecs(last[2]), t1 = clockSecs(st.live["Paso estimado"]);
  if (!(t1 > t0)) return { km, moving: false };
  const f = Math.max(0, Math.min(0.95, (arSecsNow() - t0) / (t1 - t0)));
  return { km: km + ((parseFloat(nxt[1]) || km) - km) * f, moving: f > 0.02 };
}

const shortT = t => (t && t.length === 8 && t[0] === "0" ? t.slice(1) : t || "");
const hm = t => (hasTime(t) ? t.slice(0, 5) : "");

function model(data) {
  const stages = data.stages;
  const head = stages[0];
  const started = s => s.rows.some(r => hasTime(r[3]));
  const finished = s => s.rows.length > 0 && hasTime(s.rows[s.rows.length - 1][3]);
  // The site's printed dates are wrong (stage 2 ran on Mon 7/12): follow the times.
  const cur = stages.find(s => started(s) && !finished(s)) || stages.find(s => !finished(s)) || stages[stages.length - 1];
  const rows = cur.rows;
  const passed = rows.filter(r => hasTime(r[3]));
  const last = passed[passed.length - 1];
  const state = finished(cur) ? "fin" : passed.length ? "run" : "pre";
  const total = parseFloat(rows[rows.length - 1][1]) || 1;
  const rk = runnerKm(cur);
  const next = state === "run" ? rows[passed.length] : null;
  const est = next ? hm(cur.live["Paso estimado"]) : "";
  const n = (cur.title.match(/\d+/) || ["?"])[0];

  let place = "", headline, sub;
  if (state === "fin") {
    place = "Llegada"; headline = `Llegada ${shortT(last[3])}`; sub = `Etapa ${n} completa ✓`;
  } else if (state === "run" && passed.length > 1) {
    place = last[0]; headline = `${last[0]} ${shortT(last[3])}`; sub = `→ ${next[0]}${est ? " " + est : ""}`;
  } else if (state === "run") {
    place = "Largó"; headline = `Largó ${hm(last[2])}`; sub = `→ ${next[0]}${est ? " " + est : ""}`;
  } else {
    headline = "Por largar"; sub = `Acumulado ${shortT(head.total)}`;
  }
  const inline = state === "fin" ? `${NICK} ✓ E${n} ${shortT(last[3])}`
    : state === "run" ? `${NICK} · ${headline}` : `${NICK} · E${n} por largar`;

  return {
    head, cur, rows, passed, state, total, n, headline, sub, inline, place,
    lastTime: last ? (state === "run" && passed.length === 1 ? hm(last[2]) : shortT(last[3])) : "",
    next, est, arrival: state === "run" ? hm(cur.live["Llegada estimada"]) : "",
    km: Math.min(total, rk.km), frac: Math.min(1, rk.km / total), moving: rk.moving,
    prof: head.profiles[STAGES.indexOf(cur.slug)] || [],
    stale: data.stale, at: data.at,
  };
}

// ------------------------------------------------------------------ dibujo

const col = (hex, a) => new Color(hex, a === undefined ? 1 : a);
const white = a => col("#ffffff", a);

function newCtx(w, h) {
  const c = new DrawContext();
  c.size = new Size(w, h);
  c.opaque = false;
  c.respectScreenScale = true;
  return c;
}

function fillArea(c, pts, bottom, color) {
  if (pts.length < 2) return;
  const p = new Path();
  p.move(new Point(pts[0].x, bottom));
  p.addLines(pts);
  p.addLine(new Point(pts[pts.length - 1].x, bottom));
  p.closeSubpath();
  c.addPath(p);
  c.setFillColor(color);
  c.fillPath();
}

function strokeLine(c, pts, color, width) {
  const p = new Path();
  p.move(pts[0]);
  p.addLines(pts.slice(1));
  c.addPath(p);
  c.setStrokeColor(color);
  c.setLineWidth(width);
  c.strokePath();
}

function dot(c, x, y, r, color) {
  c.setFillColor(color);
  c.fillEllipse(new Rect(x - r, y - r, 2 * r, 2 * r));
}

// o: { pend, done, line, runner, halo, r, cps: [{u, got}], cpColor, cpGot }
function drawProfile(c, x0, y0, w, h, m, o) {
  const prof = m.prof;
  if (!prof.length) {
    const p = new Path();
    p.addRoundedRect(new Rect(x0, y0 + h / 2 - 2, w, 4), 2, 2);
    c.addPath(p); c.setFillColor(o.pend); c.fillPath();
    const q = new Path();
    q.addRoundedRect(new Rect(x0, y0 + h / 2 - 2, w * m.frac, 4), 2, 2);
    c.addPath(q); c.setFillColor(o.done); c.fillPath();
    dot(c, x0 + w * m.frac, y0 + h / 2, o.r, o.runner);
    return;
  }
  let lo = Math.min(...prof.map(p => p[1])), hi = Math.max(...prof.map(p => p[1]));
  const pad = (hi - lo) * 0.12 || 0.1;
  lo -= pad; hi += pad;
  const X = u => x0 + u * w;
  const Y = v => y0 + h - ((v - lo) / (hi - lo)) * h;
  const elev = u => {
    for (let i = 1; i < prof.length; i++) {
      const a = prof[i - 1], b = prof[i];
      if (a[0] <= u && u <= b[0]) return a[1] + (b[1] - a[1]) * ((u - a[0]) / (b[0] - a[0] || 1));
    }
    return prof[prof.length - 1][1];
  };
  const bottom = y0 + h;
  const line = prof.map(p => new Point(X(p[0]), Y(p[1])));
  fillArea(c, line, bottom, o.pend);
  if (m.passed.length) {
    const done = prof.filter(p => p[0] <= m.frac).map(p => new Point(X(p[0]), Y(p[1])));
    done.push(new Point(X(m.frac), Y(elev(m.frac))));
    fillArea(c, done, bottom, o.done);
  }
  if (o.line) strokeLine(c, line, o.line, 1.4);
  for (const cp of o.cps || []) {
    const x = X(cp.u), y = Y(elev(cp.u));
    dot(c, x, y, 3.2, o.cpRing || o.line);
    dot(c, x, y, 2, cp.got ? o.cpGot : o.cpColor);
  }
  const rx = X(m.frac), ry = Y(elev(m.frac));
  if (o.halo) dot(c, rx, ry, o.r * 2, o.halo);
  if (o.ring) dot(c, rx, ry, o.r + 1.6, o.ring);
  dot(c, rx, ry, o.r, o.runner);
}

function checkpoints(m) {
  return m.rows.slice(1, -1).map(r => ({ u: (parseFloat(r[1]) || 0) / m.total, got: hasTime(r[3]) }));
}

function text(c, s, x, y, w, h, font, color, align) {
  c.setFont(font);
  c.setTextColor(color);
  if (align === "right") c.setTextAlignedRight();
  else if (align === "center") c.setTextAlignedCenter();
  else c.setTextAlignedLeft();
  c.drawTextInRect(s, new Rect(x, y, w, h));
}

// Lock screen, rectangular. iOS tints it, so only white at different strengths.
function rectImage(m) {
  const W = 170, H = 72;
  const c = newCtx(W, H);
  const label = m.state === "run" ? `${NICK.toUpperCase()} · E${m.n}` : `${NICK.toUpperCase()} · ETAPA ${m.n}`;
  text(c, label, 0, 0, W * 0.5, 14, Font.semiboldSystemFont(11), white(0.75));
  if (m.state === "run") text(c, m.sub, W * 0.38, 0, W * 0.62, 14, Font.semiboldSystemFont(11), white(0.75), "right");
  const big = m.headline.length > 15 ? 15 : 18;
  text(c, m.headline + (m.stale ? " ·" : ""), 0, 14, W, 24, Font.boldRoundedSystemFont(big), white(1));
  drawProfile(c, 4, 42, W - 8, 27, m, {
    pend: white(0.28), done: white(0.95), runner: white(1), ring: white(0.25), r: 3.6,
  });
  return c.getImage();
}

// Lock screen, circular gauge: km done of the stage.
function circImage(m) {
  const S = 76, cx = S / 2, cy = S / 2, R = 30, lw = 6;
  const c = newCtx(S, S);
  const arc = (from, sweep, color) => {
    if (sweep <= 0) return;
    const pts = [];
    const steps = Math.max(2, Math.round(sweep / 4));
    for (let i = 0; i <= steps; i++) {
      const a = ((from + (sweep * i) / steps) * Math.PI) / 180;
      pts.push(new Point(cx + R * Math.cos(a), cy + R * Math.sin(a)));
    }
    strokeLine(c, pts, color, lw);
    dot(c, pts[0].x, pts[0].y, lw / 2, color);
    dot(c, pts[pts.length - 1].x, pts[pts.length - 1].y, lw / 2, color);
  };
  arc(135, 270, white(0.25));
  arc(135, 270 * m.frac, white(1));
  const km = m.state === "fin" ? m.total : m.km;
  const kmLabel = km < 10 && km > 0 ? km.toFixed(1) : String(Math.round(km));
  text(c, kmLabel, 0, cy - 16, S, 24, Font.boldRoundedSystemFont(km >= 10 ? 20 : 18), white(1), "center");
  text(c, m.state === "fin" ? "✓ km" : "km", 0, cy + 6, S, 12, Font.semiboldSystemFont(9), white(0.75), "center");
  text(c, `E${m.n}`, 0, S - 15, S, 12, Font.boldSystemFont(9), white(0.85), "center");
  return c.getImage();
}

// Home screen profile strip, in colour.
function homeProfile(m, W, H) {
  const c = newCtx(W, H);
  drawProfile(c, 6, 6, W - 12, H - 8, m, {
    pend: col(PEND), done: col(ACC), line: col("#d6dce4"), runner: col(ACC), ring: col("#ffffff"),
    halo: col(ACC2, 0.3), r: 4, cps: checkpoints(m), cpColor: col(PANEL), cpGot: col(ACC), cpRing: col("#d6dce4"),
  });
  return c.getImage();
}

// ------------------------------------------------------------------ widgets

function addT(parent, s, font, color, lines) {
  const t = parent.addText(s);
  t.font = font;
  t.textColor = color;
  t.lineLimit = lines || 1;
  t.minimumScaleFactor = 0.6;
  return t;
}

function homeBase() {
  const w = new ListWidget();
  w.backgroundColor = col(BG);
  w.url = PAGE;
  return w;
}

function topRow(w, m, size) {
  const r = w.addStack();
  r.layoutHorizontally();
  r.centerAlignContent();
  addT(r, `${NICK.toUpperCase()} · ETAPA ${m.n}`, Font.boldSystemFont(size), col(ACC2));
  r.addSpacer();
  const now = new Date(m.at);
  const hhmm = `${String(now.getHours()).padStart(2, "0")}:${String(now.getMinutes()).padStart(2, "0")}`;
  addT(r, m.stale ? "sin conexión" : hhmm, Font.mediumSystemFont(size - 1), m.stale ? col(ACC2) : col(MUT));
}

function bigBlock(parent, m, nameSize, timeSize) {
  if (m.state === "pre") {
    addT(parent, "Por largar", Font.boldSystemFont(timeSize - 2), col(INK));
    addT(parent, `Acumulado ${shortT(m.head.total)}`, Font.mediumSystemFont(nameSize - 2), col(MUT));
    return;
  }
  addT(parent, m.place, Font.semiboldSystemFont(nameSize), col(m.state === "fin" ? ACC2 : INK));
  addT(parent, (m.state === "fin" ? "✓ " : "") + m.lastTime, Font.boldRoundedSystemFont(timeSize), col(INK));
}

function nextLine(parent, m, size) {
  if (m.state !== "run") return;
  const s = `→ ${m.next[0]}${m.est ? " " + m.est : ""}`;
  addT(parent, s, Font.semiboldSystemFont(size), col(ACC2));
}

function small(m) {
  const w = homeBase();
  w.setPadding(12, 12, 10, 12);
  const top = w.addStack();
  addT(top, `${NICK.toUpperCase()} · E${m.n}`, Font.boldSystemFont(10), col(ACC2));
  if (m.stale) { top.addSpacer(); addT(top, "offline", Font.mediumSystemFont(9), col(ACC2)); }
  w.addSpacer(4);
  bigBlock(w, m, 13, 22);
  w.addSpacer(2);
  nextLine(w, m, 11);
  w.addSpacer();
  const im = w.addImage(homeProfile(m, 262, 72));
  im.imageSize = new Size(131, 36);
  return w;
}

function medium(m, w, isLarge) {
  w = w || homeBase();
  w.setPadding(12, 14, 10, 14);
  topRow(w, m, 10);
  w.addSpacer(4);
  const row = w.addStack();
  row.layoutHorizontally();
  const left = row.addStack();
  left.layoutVertically();
  bigBlock(left, m, 13, 24);
  row.addSpacer();
  const right = row.addStack();
  right.layoutVertically();
  const kv = (k, v, accent) => {
    const s = right.addStack();
    s.layoutHorizontally();
    s.addSpacer();
    const box = s.addStack();
    box.layoutVertically();
    addT(box, k, Font.semiboldSystemFont(8), col(MUT));
    addT(box, v, Font.boldRoundedSystemFont(15), col(accent ? ACC2 : INK));
  };
  if (m.state === "run") {
    kv("PRÓXIMO", `${m.next[0]}${m.est ? " " + m.est : ""}`, true);
    right.addSpacer(3);
    kv("LLEGADA EST.", m.arrival || "–");
  } else {
    kv("ACUMULADO", shortT(m.head.total) || "–", true);
    right.addSpacer(3);
    kv("POSICIÓN", (m.head.place || "").replace("Provisorio ", "") || "–");
  }
  if (isLarge) w.addSpacer(10); else w.addSpacer();
  const ph = isLarge ? 64 : 46;
  const im = w.addImage(homeProfile(m, 602, ph * 2));
  im.imageSize = new Size(301, ph);
  return w;
}

function large(m) {
  const w = homeBase();
  medium(m, w, true);
  w.addSpacer(8);
  const stats = w.addStack();
  stats.layoutHorizontally();
  addT(stats, `Acumulado ${shortT(m.head.total)}`, Font.semiboldSystemFont(11), col(MUT));
  stats.addSpacer();
  addT(stats, `${(m.head.place || "").replace("Provisorio ", "")} · Etapas ${m.head.done}`, Font.semiboldSystemFont(11), col(MUT));
  w.addSpacer(6);
  const nextIdx = m.state === "run" ? m.passed.length : -1;
  m.rows.forEach((r, i) => {
    const got = hasTime(r[3]);
    const isNext = i === nextIdx;
    const s = w.addStack();
    s.layoutHorizontally();
    s.centerAlignContent();
    s.setPadding(4, 8, 4, 8);
    s.cornerRadius = 7;
    if (i % 2 === 0) s.backgroundColor = col("#1a1f27");
    const c = got ? col(INK) : isNext ? col(ACC2) : col(MUT);
    addT(s, got ? "●" : "○", Font.boldSystemFont(11), got ? col(ACC) : c);
    s.addSpacer(8);
    addT(s, r[0], got || isNext ? Font.semiboldSystemFont(13) : Font.regularSystemFont(13), c);
    s.addSpacer();
    addT(s, `${r[1]} km`, Font.regularMonospacedSystemFont(11), col(MUT));
    s.addSpacer(10);
    addT(s, hm(r[2]) || "–", Font.regularMonospacedSystemFont(12), c);
    s.addSpacer(10);
    addT(s, got ? r[3] : "–", Font.boldMonospacedSystemFont(12), c);
  });
  w.addSpacer();
  return w;
}

function accessory(fam, m) {
  const w = new ListWidget();
  w.url = PAGE;
  if (fam === "accessoryInline") {
    addT(w, m.inline, Font.semiboldSystemFont(14), white(1));
    return w;
  }
  w.setPadding(0, 0, 0, 0);
  if (fam === "accessoryCircular") w.addAccessoryWidgetBackground = true;
  const im = w.addImage(fam === "accessoryCircular" ? circImage(m) : rectImage(m));
  im.resizable = true;
  im.applyFittingContentMode();
  im.centerAlignImage();
  return w;
}

function errorWidget(fam) {
  const w = new ListWidget();
  w.url = PAGE;
  if (fam && fam.startsWith("accessory")) {
    addT(w, fam === "accessoryCircular" ? NICK : `${NICK} · sin conexión`, Font.semiboldSystemFont(13), white(1));
    return w;
  }
  w.backgroundColor = col(BG);
  addT(w, `${NICK.toUpperCase()} · EL CRUCE`, Font.boldSystemFont(11), col(ACC2));
  w.addSpacer(6);
  addT(w, "Sin conexión", Font.boldSystemFont(18), col(INK));
  addT(w, "Tocá para abrir la página en vivo", Font.mediumSystemFont(11), col(MUT), 2);
  w.addSpacer();
  return w;
}

function build(fam, data) {
  if (!data) return errorWidget(fam);
  const m = model(data);
  if (fam && fam.startsWith("accessory")) return accessory(fam, m);
  if (fam === "small") return small(m);
  if (fam === "large" || fam === "extraLarge") return large(m);
  return medium(m);
}

let data = null;
try { data = await loadStages(); } catch (e) { data = null; }

if (config.runsInWidget) {
  let w;
  try { w = build(config.widgetFamily, data); } catch (e) { w = errorWidget(config.widgetFamily); }
  w.refreshAfterDate = new Date(Date.now() + 5 * 60 * 1000);
  Script.setWidget(w);
} else {
  // Run inside Scriptable: preview any size.
  const a = new Alert();
  a.title = "Vamos Andy";
  a.message = "¿Qué tamaño querés ver?";
  const opts = [
    ["Pantalla bloqueada (rectangular)", "accessoryRectangular"],
    ["Pantalla bloqueada (circular)", "accessoryCircular"],
    ["Pantalla bloqueada (en línea)", "accessoryInline"],
    ["Inicio: chico", "small"],
    ["Inicio: mediano", "medium"],
    ["Inicio: grande", "large"],
  ];
  opts.forEach(o => a.addAction(o[0]));
  a.addCancelAction("Cancelar");
  const i = await a.presentSheet();
  if (i >= 0) {
    const fam = opts[i][1];
    const w = build(fam, data);
    const show = {
      accessoryRectangular: () => w.presentAccessoryRectangular(),
      accessoryCircular: () => w.presentAccessoryCircular(),
      accessoryInline: () => w.presentAccessoryInline(),
      small: () => w.presentSmall(),
      medium: () => w.presentMedium(),
      large: () => w.presentLarge(),
    }[fam];
    await show();
  }
}
Script.complete();
