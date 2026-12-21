// Dynamic Life Draft Land: editor del mural. Datos base en data.json (extraídos de los PSD).
'use strict';
const $ = s => document.querySelector(s);
const NS = 'http://www.w3.org/2000/svg';
const LS = 'dynlife-land-v1';
const CATS = [
  { key: 'prod', label: 'Productores', color: '#5aa469' },
  { key: 'c1', label: 'Consumidores primarios', color: '#e0b84a' },
  { key: 'c2', label: 'Consumidores secundarios', color: '#e08a3c' },
  { key: 'c3', label: 'Consumidores terciarios', color: '#cf5a4a' },
  { key: 'dec', label: 'Carroñeros y descomponedores', color: '#9a7fc4' },
  { key: 'none', label: 'Sin categoría', color: '#7d848c' }
];
const catOf = k => CATS.find(c => c.key === k) || CATS[CATS.length - 1];
let filterCats = new Set();      // vacío = se ven todas las categorías
const passes = a => !filterCats.size || filterCats.has(a.cat);
const shown = a => !a.off && passes(a);
const PRESETS = ['#000000', '#9a9a9a', '#c8442f', '#2f7d4f', '#2b6cb0', '#d98a1f'];
const svg = $('#stage'), gAn = $('#gAnimals'), gAr = $('#gArrows'), gLb = $('#gLabels'), gGd = $('#gGuides'), gOv = $('#gOverlay');

let BASE = null, state = null;
let animals = [], byId = new Map();
let sel = null;                 // {type:'animal'|'arrow', id}
let mode = null;                // null | {type:'arrow', from, to, color} | {type:'animal'}
let showArrows = true, showLabels = false, showGuides = true, hoverId = null;
const GUIDE_FONT = '"Young Serif", Georgia, serif';
let vb = { x: 0, y: 0, w: 2000, h: 347 };
let undo = [], redo = [];
let caps = { db: null, assets: null, downloads: null }, remoteReady = false, saveTimer = 0;

const el = (tag, attrs = {}, parent) => {
  const e = document.createElementNS(NS, tag);
  for (const k in attrs) e.setAttribute(k, attrs[k]);
  if (parent) parent.appendChild(e);
  return e;
};
const h = (tag, props = {}, ...kids) => {
  const e = document.createElement(tag);
  for (const k in props) {
    if (k === 'class') e.className = props[k];
    else if (k.startsWith('on')) e.addEventListener(k.slice(2), props[k]);
    else if (k === 'text') e.textContent = props[k];
    else if (props[k] !== false && props[k] != null) e.setAttribute(k, props[k] === true ? '' : props[k]);
  }
  for (const c of kids.flat()) if (c != null) e.append(c);
  return e;
};
const clone = o => JSON.parse(JSON.stringify(o));
const uid = p => p + '-' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
const splitName = n => { const i = n.indexOf(' — '); return i < 0 ? [n, ''] : [n.slice(0, i), n.slice(i + 3)]; };
const areaLabel = k => (BASE.areas.find(a => a.key === k) || {}).label || k;

function toast(msg) {
  const t = $('#toast'); t.textContent = msg; t.classList.add('show');
  clearTimeout(toast.t); toast.t = setTimeout(() => t.classList.remove('show'), 2600);
}

/* ---------- estado ---------- */
function freshState() { return { v: 1, t: 0, an: {}, img: {}, bg: null, custom: [], arrows: clone(BASE.arrows) }; }
function normalize(s) { if (!s.img) s.img = {}; if (s.bg === undefined) s.bg = null; return s; }
// Copia para la base de datos: las imágenes sin subir (data:) se quedan solo en este navegador.
function cloudCopy(s) {
  const d = clone(s), gone = new Set(d.custom.filter(c => c.src.startsWith('data:')).map(c => c.id));
  d.custom = d.custom.filter(c => !gone.has(c.id)); d.arrows = d.arrows.filter(a => !gone.has(a.from) && !gone.has(a.to));
  for (const k in d.img) if (d.img[k].src.startsWith('data:')) delete d.img[k];
  if (d.bg && d.bg.startsWith('data:')) d.bg = null;
  return d;
}
function rebuild() {
  animals = []; byId = new Map();
  const add = (b, custom) => {
    const o = state.an[b.id] || {}, i = state.img[b.id];
    const a = {
      id: b.id, name: o.name ?? b.name, areas: b.areas, aka: b.aka || [], src: i ? i.src : custom ? b.src : 'img/' + b.file, swapped: !!i, cat: catOf(o.cat ?? b.cat).key,
      w: i ? i.w : b.w, h: i ? i.h : b.h, cx: o.cx ?? b.x + b.w / 2, cy: o.cy ?? b.y + b.h / 2, s: o.s ?? 1, off: !!o.off, custom
    };
    animals.push(a); byId.set(a.id, a);
  };
  BASE.animals.forEach(b => add(b, false));
  state.custom.forEach(c => add(c, true));
}
function patchAn(id, p) { state.an[id] = { ...(state.an[id] || {}), ...p }; Object.assign(byId.get(id), p); }
function snapshot() { undo.push(JSON.stringify(state)); if (undo.length > 80) undo.shift(); redo = []; }
function restore(json) { state = normalize(JSON.parse(json)); rebuild(); if (sel && !exists(sel)) sel = null; renderAll(); save(); }
function exists(s) { return s.type === 'animal' ? byId.has(s.id) : state.arrows.some(a => a.id === s.id); }
function commit() { save(); syncButtons(); }

function save() {
  state.t = Date.now();
  try { localStorage.setItem(LS, JSON.stringify(state)); } catch (e) { /* sin almacenamiento local */ }
  clearTimeout(saveTimer);
  if (caps.db && remoteReady) {
    $('#saveState').textContent = 'Guardando…';
    saveTimer = setTimeout(async () => {
      try {
        const doc = cloudCopy(state);
        await caps.db.doc('mural/state').set({ json: JSON.stringify(doc), t: state.t });
        $('#saveState').textContent = 'Guardado';
      } catch (e) { $('#saveState').textContent = 'Guardado en este navegador'; }
    }, 900);
  } else $('#saveState').textContent = remoteReady ? 'Guardado en este navegador' : '';
}

/* ---------- geometría ---------- */
const pt = (a, off) => [a.cx + off[0] * a.s, a.cy + off[1] * a.s];
function autoAnchor(a, b) {       // borde de a mirando hacia b, como desplazamiento desde su centro
  let dx = b.cx - a.cx, dy = b.cy - a.cy; const d = Math.hypot(dx, dy) || 1; dx /= d; dy /= d;
  const rx = a.w * a.s / 2 + 2.5, ry = a.h * a.s / 2 + 2.5;
  const t = 1 / Math.sqrt((dx / rx) ** 2 + (dy / ry) ** 2);
  return [dx * t / a.s, dy * t / a.s];
}
function reanchor(ar) {
  const a = byId.get(ar.from), b = byId.get(ar.to); if (!a || !b) return;
  ar.a = autoAnchor(a, b); ar.b = autoAnchor(b, a);
}
function arrowLive(ar) { const a = byId.get(ar.from), b = byId.get(ar.to); return a && b && !a.off && !b.off; }
function arrowShown(ar) { return arrowLive(ar) && passes(byId.get(ar.from)) && passes(byId.get(ar.to)); }
function svgPoint(ev) {
  const p = svg.createSVGPoint(); p.x = ev.clientX; p.y = ev.clientY;
  const q = p.matrixTransform(svg.getScreenCTM().inverse()); return [q.x, q.y];
}
const unit = () => vb.w / (svg.clientWidth || 1);   // unidades del mural por píxel de pantalla

/* ---------- vista ---------- */
function applyVb() { svg.setAttribute('viewBox', `${vb.x} ${vb.y} ${vb.w} ${vb.h}`); renderOverlay(); renderLabels(); }
function fit(x0, x1) {
  const cw = svg.clientWidth || 1000, ch = svg.clientHeight || 400, ca = cw / ch;
  const wv = x1 - x0, H = BASE.H;
  if (wv / H > ca) { vb.w = wv; vb.h = wv / ca; } else { vb.h = H; vb.w = H * ca; }
  vb.x = (x0 + x1) / 2 - vb.w / 2; vb.y = H / 2 - vb.h / 2; applyVb();
}
function zoomAt(f, cx, cy) {
  const nw = Math.min(2800, Math.max(40, vb.w * f)); f = nw / vb.w;
  vb.x = cx - (cx - vb.x) * f; vb.y = cy - (cy - vb.y) * f; vb.w = nw; vb.h *= f; applyVb();
}
function showArea(key) {
  document.querySelectorAll('#areaTabs button').forEach(b => b.classList.toggle('on', b.dataset.k === key));
  if (key === 'all') return fit(0, BASE.W);
  const a = BASE.areas.find(a => a.key === key); fit(a.x0 - 12, a.x1 + 12);
}
function reveal(a) {
  if (a.cx < vb.x + 10 || a.cx > vb.x + vb.w - 10 || a.cy < vb.y || a.cy > vb.y + vb.h) { vb.x = a.cx - vb.w / 2; applyVb(); }
}

/* ---------- pintado del mural ---------- */
function renderAnimals() {
  const seen = new Set(), bgSrc = state.bg || 'bg.png';
  if ($('#bg').getAttribute('href') !== bgSrc) $('#bg').setAttribute('href', bgSrc);
  for (const a of animals) {
    let im = gAn.querySelector(`[data-id="${CSS.escape(a.id)}"]`);
    if (!im) { im = el('image', { class: 'an', 'data-id': a.id, preserveAspectRatio: 'none' }, gAn); }
    if (im.getAttribute('href') !== a.src) im.setAttribute('href', a.src);
    const w = a.w * a.s, hh = a.h * a.s;
    im.setAttribute('x', a.cx - w / 2); im.setAttribute('y', a.cy - hh / 2); im.setAttribute('width', w); im.setAttribute('height', hh);
    im.style.display = shown(a) ? '' : 'none';
    seen.add(a.id);
  }
  [...gAn.children].forEach(c => { if (!seen.has(c.dataset.id)) c.remove(); });
}
function arrowGeom(ar) {
  const p1 = pt(byId.get(ar.from), ar.a), p2 = pt(byId.get(ar.to), ar.b);
  let dx = p2[0] - p1[0], dy = p2[1] - p1[1]; const d = Math.hypot(dx, dy) || 1; dx /= d; dy /= d;
  const L = Math.min(5, d * 0.6), Wd = 2.1, bx = p2[0] - dx * L, by = p2[1] - dy * L;
  return { p1, p2, base: [bx, by], head: `${p2[0]},${p2[1]} ${bx - dy * Wd},${by + dx * Wd} ${bx + dy * Wd},${by - dx * Wd}` };
}
function renderArrows() {
  gAr.replaceChildren();
  gAr.style.display = showArrows ? '' : 'none';
  for (const ar of state.arrows) {
    if (!arrowShown(ar)) continue;
    const g = el('g', { class: 'arrow', 'data-id': ar.id }, gAr), q = arrowGeom(ar);
    const line = { x1: q.p1[0], y1: q.p1[1], x2: q.base[0], y2: q.base[1] };
    if (sel && sel.type === 'arrow' && sel.id === ar.id) el('line', { x1: q.p1[0], y1: q.p1[1], x2: q.p2[0], y2: q.p2[1], stroke: '#4fb3a5', 'stroke-width': 4, 'stroke-opacity': .45, 'stroke-linecap': 'round' }, g);
    el('line', { x1: q.p1[0], y1: q.p1[1], x2: q.p2[0], y2: q.p2[1], stroke: 'transparent', 'stroke-width': Math.max(5, 12 * unit()) }, g);
    el('line', { ...line, stroke: ar.color, 'stroke-width': 1.17 }, g);
    el('polygon', { points: q.head, fill: ar.color }, g);
  }
}
function label(a, strong) {
  const u = unit(), fs = Math.max(3.2, Math.min(9, 11 * u)), [cn, sn] = splitName(a.name);
  const y = a.cy + a.h * a.s / 2 + fs;
  const t = el('text', { x: a.cx, y, 'text-anchor': 'middle', 'font-size': fs, fill: '#1b1b1b', stroke: '#fbe9dc', 'stroke-width': fs * .28, 'paint-order': 'stroke', 'font-weight': strong ? 600 : 500 }, gLb);
  t.textContent = cn;
  if (sn) { const s = el('text', { x: a.cx, y: y + fs * 1.1, 'text-anchor': 'middle', 'font-size': fs * .9, 'font-style': 'italic', fill: '#3b3b3b', stroke: '#fbe9dc', 'stroke-width': fs * .26, 'paint-order': 'stroke' }, gLb); s.textContent = sn; }
}
function renderLabels() {
  gLb.replaceChildren();
  const selId = sel && sel.type === 'animal' ? sel.id : null;
  for (const a of animals) {
    if (!shown(a)) continue;
    if (showLabels || a.id === selId || a.id === hoverId || (mode && mode.type === 'arrow' && (a.id === mode.from || a.id === mode.to))) label(a, a.id === selId);
  }
}
function renderOverlay() {
  gOv.replaceChildren();
  const u = unit();
  const box = (a, color, dash) => el('rect', { x: a.cx - a.w * a.s / 2 - 1, y: a.cy - a.h * a.s / 2 - 1, width: a.w * a.s + 2, height: a.h * a.s + 2, fill: 'none', stroke: color, 'stroke-width': 1.5 * u, 'stroke-dasharray': dash ? `${4 * u} ${3 * u}` : '', 'pointer-events': 'none', rx: 2 * u }, gOv);
  if (mode && mode.type === 'arrow') { if (byId.get(mode.from)) box(byId.get(mode.from), '#4fb3a5', true); if (byId.get(mode.to)) box(byId.get(mode.to), '#e0a24a', true); }
  if (!sel) return;
  if (sel.type === 'animal') { const a = byId.get(sel.id); if (a && shown(a)) box(a, '#4fb3a5'); }
  else {
    const ar = state.arrows.find(x => x.id === sel.id);
    if (ar && arrowShown(ar) && showArrows) {
      const q = arrowGeom(ar);
      el('circle', { class: 'handle', 'data-end': 'a', cx: q.p1[0], cy: q.p1[1], r: 5 * u, 'stroke-width': 1.5 * u }, gOv);
      el('circle', { class: 'handle', 'data-end': 'b', cx: q.p2[0], cy: q.p2[1], r: 5 * u, 'stroke-width': 1.5 * u }, gOv);
    }
  }
}
// Guías de las áreas (grupo "REF Areas" del PSD): líneas divisorias y rótulos, en sus coordenadas exactas.
function renderGuides() {
  gGd.replaceChildren(); gGd.style.display = showGuides ? '' : 'none';
  const G = BASE.guides; if (!G) return;
  for (const l of G.lines) el('line', { x1: l.x, y1: l.y1, x2: l.x, y2: l.y2, stroke: l.color, 'stroke-width': l.w, 'vector-effect': 'none' }, gGd);
  for (const t of G.labels) {
    const e = el('text', { x: t.x0, y: t.base, 'font-size': t.size, fill: t.color, textLength: t.x1 - t.x0, lengthAdjust: 'spacingAndGlyphs', style: `font-family:${GUIDE_FONT}` }, gGd);
    e.textContent = t.text;
  }
}
function renderCanvas() { renderGuides(); renderAnimals(); renderArrows(); renderLabels(); renderOverlay(); }
function renderCatBar() {
  const bar = $('#catBar'); bar.replaceChildren(h('span', { class: 'lead', text: 'Cadena trófica' }),
    h('button', { class: 'cat' + (filterCats.size ? '' : ' on'), 'aria-pressed': !filterCats.size, text: 'Todas', onclick: () => { filterCats.clear(); renderAll(); } }));
  for (const c of CATS) {
    const n = animals.filter(a => a.cat === c.key && !a.off).length;
    if (c.key === 'none' && !n) { filterCats.delete('none'); continue; }
    bar.append(h('button', { class: 'cat' + (filterCats.has(c.key) ? ' on' : ''), 'aria-pressed': filterCats.has(c.key), title: 'Mostrar u ocultar: ' + c.label,
      onclick: () => { filterCats.has(c.key) ? filterCats.delete(c.key) : filterCats.add(c.key); renderAll(); } },
      h('span', { class: 'dot', style: `background:${c.color}` }), c.label, h('small', { text: n })));
  }
  if (filterCats.size) bar.append(h('span', { class: 'lead', text: 'Solo se ven las flechas entre categorías marcadas' }));
}
function renderAll() { renderCanvas(); renderInspector(); renderList(); renderCatBar(); syncButtons(); }
function syncButtons() {
  $('#btnUndo').disabled = !undo.length; $('#btnRedo').disabled = !redo.length;
  $('#btnArrows').classList.toggle('on', showArrows); $('#btnArrows').setAttribute('aria-pressed', showArrows);
  $('#btnLabels').classList.toggle('on', showLabels); $('#btnLabels').setAttribute('aria-pressed', showLabels);
  $('#btnGuides').classList.toggle('on', showGuides); $('#btnGuides').setAttribute('aria-pressed', showGuides);
  $('#btnNewArrow').classList.toggle('on', !!mode && mode.type === 'arrow');
  $('#btnBg').classList.toggle('on', !!mode && mode.type === 'bg'); $('#btnVersions').classList.toggle('on', !!mode && mode.type === 'versions'); $('#btnPng').classList.toggle('on', !!mode && mode.type === 'export');
  svg.classList.toggle('pick', !!mode && mode.type === 'arrow');
  const hint = $('#hint');
  if (mode && mode.type === 'arrow') {
    hint.hidden = false;
    $('#hintText').textContent = !mode.from ? 'Nueva flecha: haz clic en el animal de origen' : 'Ahora haz clic en el animal de destino';
  } else hint.hidden = true;
}

/* ---------- acciones ---------- */
function select(s) { sel = s; if (mode && mode.type !== 'arrow') mode = null; renderCanvas(); renderInspector(); markList(); syncButtons(); }
function addArrow(from, to, color) {
  if (!from || !to || from === to) { toast('Elige dos animales distintos para la flecha.'); return null; }
  if (state.arrows.some(a => a.from === from && a.to === to)) { toast('Esa flecha ya existe.'); return null; }
  snapshot();
  const ar = { id: uid('ar'), from, to, a: [0, 0], b: [0, 0], color, area: byId.get(from).areas[0] };
  reanchor(ar); state.arrows.push(ar); showArrows = true; commit(); return ar;
}
function deleteArrow(id) { snapshot(); state.arrows = state.arrows.filter(a => a.id !== id); if (sel && sel.id === id) sel = null; commit(); renderAll(); }
function editArrow(id, fn) { const ar = state.arrows.find(a => a.id === id); if (!ar) return; snapshot(); fn(ar); commit(); renderCanvas(); renderInspector(); }
function setActive(id, on) { snapshot(); patchAn(id, { off: !on }); commit(); renderAll(); }
function removeCustom(id) {
  snapshot(); state.custom = state.custom.filter(c => c.id !== id); delete state.an[id]; delete state.img[id];
  state.arrows = state.arrows.filter(a => a.from !== id && a.to !== id);
  if (sel && sel.id === id) sel = null; rebuild(); commit(); renderAll();
}
function startArrowMode(from) { mode = { type: 'arrow', from: from || null, to: null, color: (mode && mode.color) || '#000000' }; sel = null; renderCanvas(); renderInspector(); markList(); syncButtons(); }
function endMode() { mode = null; renderCanvas(); renderInspector(); syncButtons(); }
function pickForArrow(id) {
  if (!mode.from) { mode.from = id; }
  else if (id !== mode.from) {
    const ar = addArrow(mode.from, id, mode.color);
    if (ar) { toast('Flecha añadida. Puedes seguir creando o pulsar Terminar.'); mode.from = null; mode.to = null; }
  }
  renderCanvas(); renderInspector(); syncButtons();
}

/* ---------- inspector ---------- */
function animalOptions(selected, placeholder) {
  const out = [h('option', { value: '', text: placeholder || 'Elegir…' })];
  const groups = BASE.areas.map(ar => [ar.label, animals.filter(a => a.areas[0] === ar.key)]);
  for (const [lab, list] of groups) {
    const og = h('optgroup', { label: lab });
    list.slice().sort((a, b) => a.name.localeCompare(b.name)).forEach(a => og.append(h('option', { value: a.id, selected: a.id === selected, text: a.name + (a.off ? ' (desactivado)' : '') })));
    if (list.length) out.push(og);
  }
  return out;
}
function swatches(current, onPick) {
  const cur = (current || '').toLowerCase();
  return h('div', { class: 'swatches' },
    PRESETS.map(c => h('button', { class: 'sw' + (c === cur ? ' on' : ''), style: `background:${c}`, 'aria-label': 'Color ' + c, title: c, onclick: () => onPick(c) })),
    h('input', { type: 'color', id: 'colorCustom', value: /^#[0-9a-f]{6}$/.test(cur) ? cur : '#000000', 'aria-label': 'Otro color', onchange: e => onPick(e.target.value) }));
}
function nameBlock(a) {
  const [cn, sn] = splitName(a.name);
  return h('div', { class: 'who' }, h('img', { src: a.src, alt: '' }),
    h('div', {}, h('div', { class: 'cn', text: cn }), sn ? h('div', { class: 'sn', text: sn }) : null,
      h('div', {}, a.areas.map(k => h('span', { class: 'chip', text: areaLabel(k) })), a.custom ? h('span', { class: 'chip', text: 'añadido' }) : null)));
}
function renderInspector() {
  const box = $('#inspector'); box.replaceChildren();
  const add = box.append.bind(box); box.append = (...k) => add(...k.filter(x => x != null));
  if (mode && mode.type === 'arrow') {
    box.append(h('h2', { text: 'Nueva flecha' }),
      h('div', { class: 'field' }, h('label', { for: 'naFrom', text: 'Desde' }), h('select', { id: 'naFrom', onchange: e => { mode.from = e.target.value || null; renderCanvas(); syncButtons(); } }, animalOptions(mode.from))),
      h('div', { class: 'field' }, h('label', { for: 'naTo', text: 'Hacia' }), h('select', { id: 'naTo', onchange: e => { mode.to = e.target.value || null; renderCanvas(); } }, animalOptions(mode.to))),
      h('div', { class: 'field' }, h('label', { text: 'Color' }), swatches(mode.color, c => { mode.color = c; renderInspector(); })),
      h('div', { class: 'row' },
        h('button', { class: 'btn primary', text: 'Añadir flecha', onclick: () => { const ar = addArrow(mode.from, mode.to, mode.color); if (ar) { mode = null; sel = { type: 'arrow', id: ar.id }; renderAll(); } } }),
        h('button', { class: 'btn', text: 'Terminar', onclick: endMode })),
      h('p', { class: 'note', text: 'También puedes hacer clic en el mural: primero el animal de origen y después el de destino. La punta queda en el destino.' }));
    return;
  }
  if (mode && mode.type === 'animal') {
    box.append(h('h2', { text: 'Añadir animal' }),
      h('div', { class: 'field' }, h('label', { for: 'naCommon', text: 'Nombre' }), h('input', { id: 'naCommon', type: 'text', placeholder: 'Nombre común' })),
      h('div', { class: 'field' }, h('label', { for: 'naSci', text: 'Científico' }), h('input', { id: 'naSci', type: 'text', placeholder: 'Género especie', style: 'font-style:italic' })),
      h('div', { class: 'field' }, h('label', { for: 'naArea', text: 'Área' }), h('select', { id: 'naArea' }, BASE.areas.map(a => h('option', { value: a.key, text: a.label, selected: document.querySelector('#areaTabs .on')?.dataset.k === a.key })))),
      h('div', { class: 'field' }, h('label', { for: 'naCat', text: 'Categoría' }), h('select', { id: 'naCat' }, CATS.map(c => h('option', { value: c.key, text: c.label })))),
      h('div', { class: 'field' }, h('label', { for: 'naFile', text: 'Imagen' }), h('input', { id: 'naFile', type: 'file', accept: 'image/png,image/webp,image/jpeg,image/gif' })),
      h('div', { class: 'row' }, h('button', { class: 'btn primary', id: 'naAdd', text: 'Añadir al mural', onclick: addAnimalFromForm }), h('button', { class: 'btn', text: 'Cancelar', onclick: endMode })),
      h('p', { class: 'note', text: 'Usa un PNG con fondo transparente, como los del PSD. El nombre se guarda como "Nombre común — Nombre científico".' }));
    return;
  }
  if (mode && mode.type === 'bg') {
    box.append(h('h2', { text: 'Fondo del mural' }),
      h('img', { src: state.bg || 'bg.png', alt: 'Fondo actual', style: 'width:100%;border-radius:6px;display:block' }),
      h('div', { class: 'field', style: 'margin-top:10px' }, h('label', { for: 'bgFile', text: 'Imagen' }), h('input', { id: 'bgFile', type: 'file', accept: 'image/png,image/webp,image/jpeg', onchange: e => { if (e.target.files[0]) changeBg(e.target.files[0]); } })),
      h('div', { class: 'row' },
        state.bg ? h('button', { class: 'btn', text: 'Volver al fondo del PSD', onclick: () => { snapshot(); state.bg = null; commit(); renderAll(); } }) : null,
        h('button', { class: 'btn', text: 'Cerrar', onclick: endMode })),
      h('p', { class: 'note', text: 'El mural mide 2000 × 347 px (proporción 5,76:1). Una imagen con otra proporción se recorta centrada para llenarlo. Los animales y las flechas no se mueven.' }));
    return;
  }
  if (mode && mode.type === 'versions') { renderVersions(box); return; }
  if (mode && mode.type === 'export') {
    const check = (id, key, label) => h('label', { class: 'opt', for: id }, h('input', { id, type: 'checkbox', checked: mode[key], onchange: e => { mode[key] = e.target.checked; } }), label);
    const all = v => { mode.arrows = mode.labels = mode.guides = v; renderInspector(); };
    box.append(h('h2', { text: 'Guardar imagen' }),
      h('p', { class: 'empty', text: 'Elige qué se incluye sobre el fondo y los animales.' }),
      h('div', { class: 'opts' }, check('exArrows', 'arrows', 'Flechas'), check('exLabels', 'labels', 'Nombres'), check('exGuides', 'guides', 'Guías de las áreas')),
      h('div', { class: 'row' }, h('button', { class: 'btn sm', text: 'Marcar las tres', onclick: () => all(true) }), h('button', { class: 'btn sm', text: 'Ninguna', onclick: () => all(false) })),
      h('div', { class: 'row' }, h('button', { class: 'btn primary', text: 'Descargar PNG', onclick: runExport }), h('button', { class: 'btn', text: 'Cerrar', onclick: endMode })),
      h('p', { class: 'note', text: 'PNG de 8000 × 1388 px con el mural completo. Lo que marques aquí no cambia lo que ves en pantalla.' + (filterCats.size ? ' El filtro de cadena trófica está activo: solo se exportan las categorías marcadas.' : '') + (animals.some(a => a.off) ? ' Los animales desactivados no salen.' : '') }));
    return;
  }
  if (!sel) {
    box.append(h('h2', { text: 'Selección' }), h('p', { class: 'empty', text: 'Arrastra un animal para moverlo; sus flechas lo siguen. Haz clic en una flecha para invertirla, cambiarle el color o borrarla. Arrastra el fondo para desplazarte y usa la rueda para acercar.' }));
    return;
  }
  if (sel.type === 'animal') {
    const a = byId.get(sel.id); if (!a) return;
    const mine = state.arrows.filter(x => x.from === a.id || x.to === a.id);
    box.append(h('h2', { text: 'Animal seleccionado' }), nameBlock(a),
      h('div', { class: 'field' }, h('label', { for: 'anName', text: 'Nombre' }), h('input', { id: 'anName', type: 'text', value: a.name, onchange: e => { const v = e.target.value.trim(); if (!v) { e.target.value = a.name; return; } snapshot(); patchAn(a.id, { name: v }); commit(); renderAll(); } })),
      h('div', { class: 'field' }, h('label', { for: 'anCat', text: 'Categoría' }), h('select', { id: 'anCat', onchange: e => { snapshot(); patchAn(a.id, { cat: e.target.value }); commit(); renderAll(); } }, CATS.map(c => h('option', { value: c.key, text: c.label, selected: c.key === a.cat })))),
      h('div', { class: 'field' }, h('label', { for: 'anSize', text: 'Tamaño' }), h('input', { id: 'anSize', type: 'range', min: .3, max: 3, step: .05, value: a.s,
        onpointerdown: () => snapshot(), onkeydown: () => snapshot(),
        oninput: e => { patchAn(a.id, { s: +e.target.value }); renderCanvas(); }, onchange: () => commit() })),
      h('div', { class: 'row' },
        h('button', { class: 'btn', text: a.off ? 'Activar' : 'Desactivar', onclick: () => setActive(a.id, a.off) }),
        h('button', { class: 'btn', text: 'Flecha desde aquí', disabled: a.off, onclick: () => startArrowMode(a.id) }),
        h('button', { class: 'btn', text: 'Cambiar imagen', onclick: () => $('#anFile').click() }),
        a.swapped ? h('button', { class: 'btn', text: 'Imagen original', title: 'Vuelve a la imagen anterior de esta capa', onclick: () => { snapshot(); delete state.img[a.id]; rebuild(); commit(); renderAll(); } }) : null,
        a.custom ? h('button', { class: 'btn danger', text: 'Eliminar', onclick: () => removeCustom(a.id) }) : null),
      h('input', { id: 'anFile', type: 'file', accept: 'image/png,image/webp,image/jpeg,image/gif', hidden: true, onchange: e => { if (e.target.files[0]) changeImage(a.id, e.target.files[0]); } }),
      !a.off && !passes(a) ? h('p', { class: 'note', text: 'Oculto por el filtro de cadena trófica. Marca su categoría o pulsa Todas para verlo.' }) : null,
      a.off ? h('p', { class: 'note', text: 'Desactivado: no se muestra en el mural y sus flechas quedan ocultas hasta que lo actives.' }) : null,
      a.aka.length ? h('p', { class: 'note', text: 'Capa compartida entre áreas. En los otros PSD aparece como: ' + a.aka.join('; ') }) : null);
    if (mine.length) {
      box.append(h('h2', { style: 'margin-top:14px', text: `Flechas de este animal (${mine.length})` }),
        h('ul', { class: 'links' }, mine.map(x => {
          const out = x.from === a.id, other = byId.get(out ? x.to : x.from);
          return h('li', {},
            h('button', { class: 'go', title: 'Seleccionar flecha', onclick: () => select({ type: 'arrow', id: x.id }) },
              h('span', { class: 'dot', style: `background:${x.color}` }), h('span', { class: 'dir', text: out ? '→' : '←' }), h('span', { text: (other ? other.name : '?') + (other && other.off ? ' (desactivado)' : '') })),
            h('button', { class: 'x', 'aria-label': 'Borrar flecha', title: 'Borrar flecha', text: '✕', onclick: () => deleteArrow(x.id) }));
        })));
    }
    return;
  }
  const ar = state.arrows.find(x => x.id === sel.id); if (!ar) return;
  const move = (end, id) => { if (!id || id === (end === 'from' ? ar.to : ar.from)) { toast('El origen y el destino deben ser distintos.'); renderInspector(); return; } editArrow(ar.id, x => { x[end] = id; reanchor(x); }); };
  box.append(h('h2', { text: 'Flecha seleccionada' }),
    h('div', { class: 'field' }, h('label', { for: 'arFrom', text: 'Desde' }), h('select', { id: 'arFrom', onchange: e => move('from', e.target.value) }, animalOptions(ar.from).slice(1))),
    h('div', { class: 'field' }, h('label', { for: 'arTo', text: 'Hacia' }), h('select', { id: 'arTo', onchange: e => move('to', e.target.value) }, animalOptions(ar.to).slice(1))),
    h('div', { class: 'field' }, h('label', { text: 'Color' }), swatches(ar.color, c => editArrow(ar.id, x => { x.color = c; }))),
    h('div', { class: 'row' },
      h('button', { class: 'btn', text: 'Invertir dirección', onclick: () => editArrow(ar.id, x => { [x.from, x.to] = [x.to, x.from]; [x.a, x.b] = [x.b, x.a]; }) }),
      h('button', { class: 'btn', text: 'Reajustar extremos', title: 'Recoloca los extremos en el borde de cada animal', onclick: () => editArrow(ar.id, reanchor) }),
      h('button', { class: 'btn danger', text: 'Borrar flecha', onclick: () => deleteArrow(ar.id) })),
    h('p', { class: 'note', text: 'Arrastra los puntos blancos del mural para afinar dónde empieza y termina.' + (ar.layer ? ' Capa del PSD: ' + ar.layer + '.' : '') }));
}

/* ---------- lista de especies ---------- */
function renderList() {
  const q = $('#search').value.trim().toLowerCase(), list = $('#list'); list.replaceChildren();
  for (const area of BASE.areas) {
    const all = animals.filter(a => a.areas.includes(area.key)), rows = all.filter(a => passes(a) && (!q || a.name.toLowerCase().includes(q)));
    if (!rows.length) continue;
    list.append(h('h3', {}, h('span', { text: area.label }), h('small', { text: `${all.filter(a => !a.off).length} de ${all.length} activos` })));
    for (const a of rows) {
      const [cn, sn] = splitName(a.name);
      list.append(h('div', { class: 'sp' + (a.off ? ' off' : ''), 'data-id': a.id },
        h('input', { type: 'checkbox', checked: !a.off, 'aria-label': 'Activar ' + a.name, title: a.off ? 'Activar' : 'Desactivar', onchange: e => setActive(a.id, e.target.checked) }),
        h('button', { class: 'pick', onclick: () => { if (mode && mode.type === 'arrow' && shown(a)) return pickForArrow(a.id); select({ type: 'animal', id: a.id }); if (!a.off) reveal(a); } },
          h('img', { src: a.src, alt: '', loading: 'lazy' }), h('span', { class: 't' }, cn, sn ? h('i', { text: sn }) : null)),
        h('span', { class: 'dot', style: `background:${catOf(a.cat).color}`, title: catOf(a.cat).label })));
    }
  }
  if (!list.children.length) list.append(h('p', { class: 'empty', style: 'padding:8px', text: 'Ninguna especie coincide con la búsqueda o el filtro.' }));
  markList();
}
function markList() { document.querySelectorAll('#list .sp').forEach(r => r.classList.toggle('sel', !!sel && sel.type === 'animal' && r.dataset.id === sel.id)); }

/* ---------- imágenes ---------- */
// Lee un archivo de imagen, lo ajusta y lo sube al artefacto; si no se puede subir, queda en este navegador.
async function readImage(file, cover) {
  const im = await new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = rej; i.src = URL.createObjectURL(file); });
  const c = document.createElement('canvas'), g = c.getContext('2d'), iw = im.naturalWidth, ih = im.naturalHeight;
  if (cover) {
    c.width = Math.min(4000, Math.max(BASE.W, iw)); c.height = Math.round(c.width * BASE.H / BASE.W);
    const k = Math.max(c.width / iw, c.height / ih); g.drawImage(im, (c.width - iw * k) / 2, (c.height - ih * k) / 2, iw * k, ih * k);
  } else {
    const k = Math.min(1, 640 / Math.max(iw, ih)); c.width = Math.round(iw * k); c.height = Math.round(ih * k); g.drawImage(im, 0, 0, c.width, c.height);
  }
  let src = null;
  if (caps.assets) {
    try { const blob = await new Promise(r => c.toBlob(r, cover ? 'image/jpeg' : 'image/png', .92)); src = '/_blob/' + (await caps.assets.upload(blob)).id; } catch (e) { src = null; }
  }
  const local = !src; if (local) src = c.toDataURL(cover ? 'image/jpeg' : 'image/webp', .85);
  return { src, w: c.width, h: c.height, local };
}
const LOCAL_NOTE = ' La imagen se guarda solo en este navegador.';
async function changeImage(id, file) {
  try {
    const r = await readImage(file, false), a = byId.get(id), f = Math.max(a.w, a.h) / Math.max(r.w, r.h);
    snapshot(); state.img[id] = { src: r.src, w: r.w * f, h: r.h * f }; rebuild(); commit(); renderAll();
    toast('Imagen cambiada. El nombre, la posición y las flechas se mantienen.' + (r.local ? LOCAL_NOTE : ''));
  } catch (e) { toast('No se pudo leer esa imagen. Prueba con un PNG, JPG o WebP.'); }
}
async function changeBg(file) {
  try {
    toast('Preparando el fondo…');
    const r = await readImage(file, true); snapshot(); state.bg = r.src; commit(); renderAll();
    toast('Fondo cambiado.' + (r.local ? LOCAL_NOTE : ''));
  } catch (e) { toast('No se pudo leer esa imagen. Prueba con un PNG o JPG.'); }
}

/* ---------- versiones guardadas ---------- */
let versions = null, versionsBusy = false, armed = null;
const fmtDate = t => new Date(t).toLocaleString('es-ES', { dateStyle: 'medium', timeStyle: 'short' });
async function loadVersions() {
  let list = [];
  if (caps.db) { try { list = (await caps.db.collection('versions').get()).docs.map(d => ({ id: d.id, ...d.data() })); } catch (e) { list = versions || []; } }
  else { try { list = JSON.parse(localStorage.getItem(LS + '-versions')) || []; } catch (e) { list = []; } }
  versions = list.filter(v => v && v.json).sort((a, b) => b.t - a.t);
}
function keepLocalVersions() { try { localStorage.setItem(LS + '-versions', JSON.stringify(versions)); return true; } catch (e) { return false; } }
async function saveVersion(name) {
  if (versionsBusy) return; versionsBusy = true;
  const cloud = !!caps.db, body = { name: name || 'Versión ' + ((versions || []).length + 1), t: Date.now(), json: JSON.stringify(cloud ? cloudCopy(state) : state), especies: animals.filter(a => !a.off).length, flechas: state.arrows.filter(arrowLive).length };
  try {
    if (cloud) { const ref = caps.db.collection('versions').doc(); await ref.set(body); versions.unshift({ id: ref.id, ...body }); }
    else { versions.unshift({ id: uid('v'), ...body }); if (!keepLocalVersions()) { versions.shift(); throw new Error('full'); } }
    toast('Versión guardada: ' + body.name);
  } catch (e) { toast('No se pudo guardar la versión. Descarga el prototipo como archivo para no perderla.'); }
  versionsBusy = false; if (mode && mode.type === 'versions') renderInspector();
}
async function deleteVersion(v) {
  try { if (caps.db) await caps.db.doc('versions/' + v.id).delete(); versions = versions.filter(x => x.id !== v.id); if (!caps.db) keepLocalVersions(); toast('Versión borrada.'); }
  catch (e) { toast('No se pudo borrar la versión.'); }
  renderInspector();
}
function openState(s, msg) { snapshot(); state = normalize(s); sel = null; rebuild(); commit(); renderAll(); toast(msg); }
function loadVersion(v) {
  try { const s = JSON.parse(v.json); if (!validState(s)) throw 0; openState(s, 'Abierta la versión "' + v.name + '". Deshacer vuelve a lo que tenías.'); }
  catch (e) { toast('Esa versión no se puede abrir.'); }
}
function renderVersions(box) {
  box.append(h('h2', { text: 'Versiones guardadas' }),
    h('div', { class: 'field' }, h('label', { for: 'verName', text: 'Nombre' }), h('input', { id: 'verName', type: 'text', placeholder: 'Por ejemplo: propuesta para revisión', onkeydown: e => { if (e.key === 'Enter') saveVersion(e.target.value.trim()); } })),
    h('div', { class: 'row' }, h('button', { class: 'btn primary', text: 'Guardar versión actual', disabled: !versions, onclick: () => saveVersion($('#verName').value.trim()) }), h('button', { class: 'btn', text: 'Cerrar', onclick: endMode })),
    h('p', { class: 'note', text: 'Tu trabajo se guarda solo mientras editas. Una versión es una copia con nombre y fecha a la que puedes volver cuando quieras.' }));
  if (!versions) { box.append(h('p', { class: 'empty', style: 'margin-top:10px', text: 'Cargando versiones…' })); loadVersions().then(() => { if (mode && mode.type === 'versions') renderInspector(); }); }
  else if (!versions.length) box.append(h('p', { class: 'empty', style: 'margin-top:10px', text: 'Todavía no hay versiones guardadas.' }));
  else box.append(h('ul', { class: 'vers' }, versions.map(v => h('li', {},
    h('div', { class: 'vt' }, h('strong', { text: v.name }), h('span', { text: fmtDate(v.t) + (v.especies ? ` · ${v.especies} especies, ${v.flechas} flechas` : '') })),
    h('button', { class: 'btn sm', text: 'Abrir', onclick: () => loadVersion(v) }),
    h('button', { class: 'btn sm danger', text: armed === v.id ? '¿Borrar?' : 'Borrar', onclick: () => { if (armed === v.id) { armed = null; deleteVersion(v); } else { armed = v.id; renderInspector(); } } })))));
  box.append(h('h2', { style: 'margin-top:16px', text: 'Archivos' }),
    h('div', { class: 'row', style: 'margin-top:0' },
      caps.downloads ? h('button', { class: 'btn', text: 'Descargar imagen PNG', onclick: () => $('#btnPng').click() }) : null,
      caps.downloads ? h('button', { class: 'btn', text: 'Descargar prototipo', title: 'Archivo .json que se puede volver a abrir aquí', onclick: () => saveFile('Dynamic Life Draft Land prototipo.json', JSON.stringify({ app: 'dynlife-land', v: 1, guardado: new Date().toISOString(), state })) }) : null,
      h('button', { class: 'btn', text: 'Abrir prototipo…', onclick: () => $('#protoFile').click() }),
      caps.downloads ? h('button', { class: 'btn', text: 'Descargar posiciones', title: 'Lista de animales y flechas con sus coordenadas en px del PSD', onclick: () => saveFile('Dynamic Life Draft Land posiciones.json', JSON.stringify(exportData(), null, 1)) }) : null),
    h('input', { id: 'protoFile', type: 'file', accept: '.json,application/json', hidden: true, onchange: async e => {
      try { const o = JSON.parse(await e.target.files[0].text()); if (o.app !== 'dynlife-land' || !validState(o.state)) throw 0; openState(o.state, 'Prototipo abierto. Deshacer vuelve a lo que tenías.'); }
      catch (err) { toast('Ese archivo no es un prototipo de este mural.'); } } }),
    caps.downloads ? null : h('p', { class: 'note', text: 'Las descargas no están disponibles en esta vista.' }));
}

/* ---------- añadir animal ---------- */
async function addAnimalFromForm() {
  const cn = $('#naCommon').value.trim(), sn = $('#naSci').value.trim(), file = $('#naFile').files[0], area = $('#naArea').value, cat = $('#naCat').value;
  if (!cn && !sn) return toast('Escribe el nombre del animal.');
  if (!file) return toast('Elige una imagen para el animal.');
  $('#naAdd').disabled = true;
  try {
    const c = await readImage(file, false), src = c.src, localOnly = c.local;
    const f = 46 / Math.max(c.w, c.h), a0 = BASE.areas.find(a => a.key === area);
    const inView = vb.x + vb.w / 2 > a0.x0 && vb.x + vb.w / 2 < a0.x1;
    const x = (inView ? vb.x + vb.w / 2 : (a0.x0 + a0.x1) / 2) - c.w * f / 2, y = Math.min(BASE.H - c.h * f - 20, Math.max(10, BASE.H / 2 - c.h * f / 2));
    snapshot();
    const rec = { id: uid('nuevo'), name: cn && sn ? `${cn} — ${sn}` : (cn || sn), areas: [area], cat, src, x, y, w: c.w * f, h: c.h * f };
    state.custom.push(rec); rebuild(); mode = null; sel = { type: 'animal', id: rec.id }; commit(); renderAll(); reveal(byId.get(rec.id));
    toast(localOnly ? 'Animal añadido. Su imagen se guarda solo en este navegador.' : 'Animal añadido. Arrástralo a su sitio.');
  } catch (e) { toast('No se pudo leer esa imagen. Prueba con un PNG, JPG o WebP.'); if ($('#naAdd')) $('#naAdd').disabled = false; }
}

/* ---------- puntero ---------- */
let drag = null;
svg.addEventListener('pointerdown', ev => {
  if (ev.button > 0) return;
  const t = ev.target, p = svgPoint(ev);
  svg.setPointerCapture(ev.pointerId);
  if (t.classList.contains('handle')) {
    const ar = state.arrows.find(x => x.id === sel.id); drag = { kind: 'handle', ar, end: t.dataset.end, moved: false, before: JSON.stringify(state) };
  } else if (t.classList.contains('an')) {
    const id = t.dataset.id;
    if (mode && mode.type === 'arrow') { pickForArrow(id); return; }
    const a = byId.get(id);
    drag = { kind: 'animal', a, dx: p[0] - a.cx, dy: p[1] - a.cy, moved: false, before: JSON.stringify(state), sx: ev.clientX, sy: ev.clientY };
    if (!sel || sel.id !== id) select({ type: 'animal', id });
  } else if (t.closest('.arrow')) {
    if (mode && mode.type === 'arrow') return;
    select({ type: 'arrow', id: t.closest('.arrow').dataset.id });
  } else {
    drag = { kind: 'pan', sx: ev.clientX, sy: ev.clientY, vx: vb.x, vy: vb.y, moved: false }; svg.classList.add('panning');
  }
});
svg.addEventListener('pointermove', ev => {
  if (!drag) {
    const id = ev.target.classList && ev.target.classList.contains('an') ? ev.target.dataset.id : null;
    if (id !== hoverId) { hoverId = id; renderLabels(); }
    return;
  }
  const p = svgPoint(ev);
  if (drag.kind === 'pan') {
    const u = unit(), ddx = ev.clientX - drag.sx, ddy = ev.clientY - drag.sy;
    if (Math.abs(ddx) + Math.abs(ddy) > 3) drag.moved = true;
    vb.x = drag.vx - ddx * u; vb.y = drag.vy - ddy * u; applyVb();
  } else if (drag.kind === 'animal') {
    if (!drag.moved && Math.abs(ev.clientX - drag.sx) + Math.abs(ev.clientY - drag.sy) < 3) return;
    drag.moved = true;
    patchAn(drag.a.id, { cx: Math.round((p[0] - drag.dx) * 10) / 10, cy: Math.round((p[1] - drag.dy) * 10) / 10 });
    renderCanvas();
  } else if (drag.kind === 'handle') {
    drag.moved = true;
    const a = byId.get(drag.end === 'a' ? drag.ar.from : drag.ar.to);
    drag.ar[drag.end] = [(p[0] - a.cx) / a.s, (p[1] - a.cy) / a.s];
    renderArrows(); renderOverlay();
  }
});
const endDrag = () => {
  if (!drag) return;
  if (drag.kind === 'pan') { svg.classList.remove('panning'); if (!drag.moved && !mode && sel) select(null); }
  else if (drag.moved) { undo.push(drag.before); redo = []; commit(); }
  drag = null;
};
svg.addEventListener('pointerup', endDrag); svg.addEventListener('pointercancel', endDrag);
svg.addEventListener('pointerleave', () => { if (hoverId) { hoverId = null; renderLabels(); } });
svg.addEventListener('wheel', ev => { ev.preventDefault(); const p = svgPoint(ev); zoomAt(ev.deltaY > 0 ? 1.15 : 1 / 1.15, p[0], p[1]); renderArrows(); }, { passive: false });

/* ---------- controles ---------- */
$('#zIn').onclick = () => zoomAt(1 / 1.3, vb.x + vb.w / 2, vb.y + vb.h / 2);
$('#zOut').onclick = () => zoomAt(1.3, vb.x + vb.w / 2, vb.y + vb.h / 2);
$('#zFit').onclick = () => showArea('all');
$('#btnUndo').onclick = () => { if (undo.length) { redo.push(JSON.stringify(state)); restore(undo.pop()); } };
$('#btnRedo').onclick = () => { if (redo.length) { undo.push(JSON.stringify(state)); restore(redo.pop()); } };
$('#btnArrows').onclick = () => { showArrows = !showArrows; renderCanvas(); syncButtons(); };
$('#btnGuides').onclick = () => { showGuides = !showGuides; renderGuides(); syncButtons(); };
$('#btnLabels').onclick = () => { showLabels = !showLabels; renderLabels(); syncButtons(); };
$('#btnNewArrow').onclick = () => (mode && mode.type === 'arrow') ? endMode() : startArrowMode(sel && sel.type === 'animal' && !byId.get(sel.id).off ? sel.id : null);
$('#btnNewAnimal').onclick = () => { mode = { type: 'animal' }; sel = null; renderCanvas(); renderInspector(); markList(); syncButtons(); $('#naCommon').focus(); };
$('#btnBg').onclick = () => { if (mode && mode.type === 'bg') return endMode(); mode = { type: 'bg' }; sel = null; renderCanvas(); renderInspector(); markList(); syncButtons(); };
$('#btnVersions').onclick = () => { if (mode && mode.type === 'versions') return endMode(); mode = { type: 'versions' }; sel = null; armed = null; renderCanvas(); renderInspector(); markList(); syncButtons(); };
$('#btnReset').onclick = () => { snapshot(); state = freshState(); sel = null; mode = null; rebuild(); commit(); renderAll(); toast('Mural restablecido al estado del PSD. Deshacer lo recupera.'); };
$('#search').addEventListener('input', renderList);
addEventListener('keydown', ev => {
  const typing = /INPUT|SELECT|TEXTAREA/.test(document.activeElement.tagName);
  if ((ev.ctrlKey || ev.metaKey) && ev.key.toLowerCase() === 'z' && !typing) { ev.preventDefault(); (ev.shiftKey ? $('#btnRedo') : $('#btnUndo')).click(); }
  else if (ev.key === 'Escape') { if (mode) endMode(); else if (sel) select(null); }
  else if ((ev.key === 'Delete' || ev.key === 'Backspace') && !typing && sel && sel.type === 'arrow') { ev.preventDefault(); deleteArrow(sel.id); }
  else if (!typing && sel && sel.type === 'animal' && ev.key.startsWith('Arrow')) {
    ev.preventDefault(); const a = byId.get(sel.id), d = ev.shiftKey ? 5 : 1; snapshot();
    patchAn(a.id, { cx: a.cx + (ev.key === 'ArrowRight' ? d : ev.key === 'ArrowLeft' ? -d : 0), cy: a.cy + (ev.key === 'ArrowDown' ? d : ev.key === 'ArrowUp' ? -d : 0) }); commit(); renderCanvas();
  }
});
new ResizeObserver(() => { if (!BASE) return; const ca = (svg.clientWidth || 1) / (svg.clientHeight || 1), cy = vb.y + vb.h / 2; vb.h = vb.w / ca; vb.y = cy - vb.h / 2; applyVb(); renderArrows(); }).observe(svg);

/* ---------- exportar ---------- */
function exportData() {
  return {
    mural: 'Dynamic Life Draft Land', lienzo: { ancho: BASE.W, alto: BASE.H, unidad: 'px del PSD' }, guias: BASE.guides,
    animales: animals.map(a => ({ nombre: a.name, categoria: catOf(a.cat).label, areas: a.areas.map(areaLabel), activo: !a.off, x: +(a.cx - a.w * a.s / 2).toFixed(1), y: +(a.cy - a.h * a.s / 2).toFixed(1), ancho: +(a.w * a.s).toFixed(1), alto: +(a.h * a.s).toFixed(1), escala: a.s, nuevo: a.custom })),
    flechas: state.arrows.filter(ar => byId.get(ar.from) && byId.get(ar.to)).map(ar => { const q = arrowGeom(ar); return { desde: byId.get(ar.from).name, hacia: byId.get(ar.to).name, color: ar.color, visible: arrowLive(ar), inicio: q.p1.map(n => +n.toFixed(1)), punta: q.p2.map(n => +n.toFixed(1)), capaPsd: ar.layer || null }; })
  };
}
async function exportPng(opt) {
  const K = 4, c = document.createElement('canvas'); c.width = BASE.W * K; c.height = BASE.H * K;
  const g = c.getContext('2d'); g.imageSmoothingQuality = 'high'; g.scale(K, K);
  const load = src => new Promise(res => { const im = new Image(); im.onload = () => res(im); im.onerror = () => res(null); im.src = src; });
  const bg = await load(state.bg || 'bg.png'); if (bg) g.drawImage(bg, 0, 0, BASE.W, BASE.H);
  const ims = await Promise.all(animals.map(a => shown(a) ? load(a.src) : null));
  if (opt.guides && BASE.guides) {
    try { await document.fonts.load('20px "Young Serif"'); } catch (e) { /* se usa la fuente de reserva */ }
    for (const l of BASE.guides.lines) { g.strokeStyle = l.color; g.lineWidth = l.w; g.beginPath(); g.moveTo(l.x, l.y1); g.lineTo(l.x, l.y2); g.stroke(); }
    for (const t of BASE.guides.labels) {
      g.font = `${t.size}px ${GUIDE_FONT}`; g.fillStyle = t.color; g.textBaseline = 'alphabetic';
      const k = (t.x1 - t.x0) / (g.measureText(t.text).width || 1); g.save(); g.translate(t.x0, t.base); g.scale(k, 1); g.fillText(t.text, 0, 0); g.restore();
    }
  }
  animals.forEach((a, i) => { if (ims[i]) g.drawImage(ims[i], a.cx - a.w * a.s / 2, a.cy - a.h * a.s / 2, a.w * a.s, a.h * a.s); });
  if (opt.arrows) for (const ar of state.arrows) {
    if (!arrowShown(ar)) continue; const q = arrowGeom(ar);
    g.strokeStyle = g.fillStyle = ar.color; g.lineWidth = 1.17; g.beginPath(); g.moveTo(...q.p1); g.lineTo(...q.base); g.stroke();
    const pts = q.head.split(' ').map(s => s.split(',').map(Number)); g.beginPath(); g.moveTo(...pts[0]); g.lineTo(...pts[1]); g.lineTo(...pts[2]); g.closePath(); g.fill();
  }
  if (opt.labels) {
    try { await Promise.all([document.fonts.load('500 20px "IBM Plex Sans"'), document.fonts.load('italic 20px "IBM Plex Sans"')]); } catch (e) { /* fuente de reserva */ }
    const fs = 4.2, fam = '"IBM Plex Sans", system-ui, sans-serif';
    g.textAlign = 'center'; g.textBaseline = 'alphabetic'; g.lineJoin = 'round'; g.strokeStyle = '#fbe9dc';
    const put = (txt, x, y, font, size, fill) => { g.font = `${font} ${size}px ${fam}`; g.lineWidth = size * .28; g.strokeText(txt, x, y); g.fillStyle = fill; g.fillText(txt, x, y); };
    for (const a of animals) {
      if (!shown(a)) continue;
      const [cn, sn] = splitName(a.name), y = a.cy + a.h * a.s / 2 + fs;
      put(cn, a.cx, y, '500', fs, '#1b1b1b'); if (sn) put(sn, a.cx, y + fs * 1.1, 'italic 400', fs * .9, '#3b3b3b');
    }
  }
  return new Promise(r => c.toBlob(r, 'image/png'));
}
async function saveFile(filename, data) {
  try { await caps.downloads.save({ filename, data }); toast('Archivo guardado.'); }
  catch (e) { toast(e && e.code === 'declined' ? 'Descarga cancelada.' : 'No se pudo guardar el archivo en esta vista.'); }
}
$('#btnPng').onclick = () => { if (mode && mode.type === 'export') return endMode(); mode = { type: 'export', arrows: showArrows, labels: showLabels, guides: showGuides }; sel = null; renderCanvas(); renderInspector(); markList(); syncButtons(); };
async function runExport() {
  const opt = { arrows: mode.arrows, labels: mode.labels, guides: mode.guides }, extra = ['arrows', 'labels', 'guides'].filter(k => opt[k]).map(k => ({ arrows: 'flechas', labels: 'nombres', guides: 'guías' })[k]);
  toast('Preparando la imagen…');
  saveFile('Dynamic Life Draft Land' + (extra.length ? ' - ' + extra.join(' ') : ' - limpio') + '.png', await exportPng(opt));
}

/* ---------- arranque ---------- */
function validState(s) { return !!s && s.v === 1 && Array.isArray(s.arrows) && Array.isArray(s.custom) && s.an && typeof s.an === 'object'; }
async function connect() {
  const use = n => (window.claude && window.claude.use ? window.claude.use(n).catch(() => null) : Promise.resolve(null));
  use('downloads').then(d => { caps.downloads = d; $('#btnPng').hidden = !d; if (mode && mode.type === 'versions') renderInspector(); });
  use('assets').then(a => { caps.assets = a; });
  const db = await Promise.race([use('db'), new Promise(r => setTimeout(() => r(null), 10000))]);
  if (db) {
    try {
      const snap = await db.doc('mural/state').get();
      const remote = snap.exists ? snap.data() : null;
      if (remote && remote.json && remote.t > (state.t || 0) && !drag) {
        const s = JSON.parse(remote.json);
        if (validState(s)) {
          const keep = state.custom.filter(c => c.src.startsWith('data:'));   // lo que solo vive en este navegador
          const mine = state; state = normalize(s);
          for (const k in mine.img || {}) if (mine.img[k].src.startsWith('data:') && !state.img[k]) state.img[k] = mine.img[k];
          if (!state.bg && mine.bg && mine.bg.startsWith('data:')) state.bg = mine.bg;
          state.custom.push(...keep.filter(k => !s.custom.some(c => c.id === k.id)));
          rebuild(); renderAll();
        }
      }
      caps.db = db; versions = null; if (mode && mode.type === 'versions') renderInspector();
    } catch (e) { /* sin lectura: se sigue en local */ }
  }
  remoteReady = true;
  $('#saveState').textContent = caps.db ? 'Guardado' : 'Guardado en este navegador';
}
async function start() {
  BASE = await (await fetch('data.json')).json();
  state = freshState();
  try { const s = JSON.parse(localStorage.getItem(LS)); if (validState(s)) state = normalize(s); } catch (e) { /* sin datos previos */ }
  rebuild();
  const tabs = $('#areaTabs');
  [{ key: 'all', label: 'Todo el mural' }, ...BASE.areas].forEach(a => tabs.append(h('button', { 'data-k': a.key, role: 'tab', text: a.label, onclick: () => { showArea(a.key); renderArrows(); } })));
  showArea('gravel'); renderAll();
  connect();
}
start();
