(function () {
  'use strict';
  const V = VitaTheme, $ = (id) => document.getElementById(id);
  const HELPER = window.STUDIO || null; // present when started with "Start Vita Theme Studio.bat"
  const el = (tag, props, ...kids) => {
    const e = Object.assign(document.createElement(tag), props || {});
    for (const k of kids.flat()) if (k !== null && k !== undefined && k !== false) e.append(k);
    return e;
  };
  const SIZE = { page: [960, 512], thumb: [360, 192], lock: [960, 512], icon: [128, 128], notice: [120, 110], dot: [22, 22], home: [480, 272], lockPrev: [480, 272], package: [226, 128] };
  const WAVES = 32;

  let S = null;
  const ui = { tab: 'home', page: 0, view: 'home' };

  // ---------------------------------------------------------------- helpers
  let toastTimer;
  function toast(msg, kind) {
    const t = $('toast'); t.textContent = msg; t.className = 'show ' + (kind || '');
    clearTimeout(toastTimer); toastTimer = setTimeout(() => { t.className = ''; }, kind === 'bad' ? 9000 : 6000);
  }
  async function guard(fn) { try { return await fn(); } catch (e) { console.error(e); toast(e.message || String(e), 'bad'); } }
  const btn = (text, fn, cls) => el('button', { type: 'button', textContent: text, className: cls || '', onclick: () => guard(fn) });
  const option = (v, t, on) => el('option', { value: v, textContent: t, selected: on });
  function pick(accept) {
    return new Promise((res) => { const p = $('picker'); p.accept = accept; p.multiple = false; p.value = ''; p.onchange = () => res(p.files[0] || null); p.click(); });
  }
  const bytesOf = async (f) => new Uint8Array(await f.arrayBuffer());
  function download(bytes, name, type) {
    const url = URL.createObjectURL(new Blob([bytes], { type: type || 'application/octet-stream' }));
    const a = el('a', { href: url, download: name }); document.body.append(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 30000);
  }
  async function api(path, body) {
    const r = await fetch(path, { method: 'POST', body, headers: { 'X-Studio-Token': HELPER.token } }).catch(() => { throw new Error('The Vita Theme Studio window was closed. Start it again.'); });
    if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error || 'That did not work.');
    return r;
  }
  const canvas = (w, h) => el('canvas', { width: w, height: h });
  function drawFit(src, w, h, fit, fill) {
    const c = canvas(w, h), x = c.getContext('2d', { willReadFrequently: true });
    if (fill) { x.fillStyle = fill; x.fillRect(0, 0, w, h); }
    x.imageSmoothingEnabled = true; x.imageSmoothingQuality = 'high';
    const iw = src.naturalWidth || src.width, ih = src.naturalHeight || src.height;
    const k = fit === 'cover' ? Math.max(w / iw, h / ih) : Math.min(w / iw, h / ih);
    x.drawImage(src, (w - iw * k) / 2, (h - ih * k) / 2, iw * k, ih * k);
    return c;
  }
  async function imageOf(blob, name) {
    try { return await createImageBitmap(blob); } catch (e) { throw new Error(`"${name || 'That file'}" is not a picture this browser can open.`); }
  }
  const pixels = (c) => c.getContext('2d', { willReadFrequently: true }).getImageData(0, 0, c.width, c.height).data;
  // ARGB hex as stored in theme.xml <-> colour picker + opacity
  const hexOf = (argb) => '#' + (argb || 'ffffffff').slice(2);
  const alphaOf = (argb) => parseInt((argb || 'ff').slice(0, 2), 16);
  const argb = (hex, a) => Math.round(a).toString(16).padStart(2, '0') + hex.slice(1).toLowerCase();
  const css = (v) => { v = v || 'ffffffff'; return `rgba(${parseInt(v.slice(2, 4), 16)},${parseInt(v.slice(4, 6), 16)},${parseInt(v.slice(6, 8), 16)},${(parseInt(v.slice(0, 2), 16) / 255).toFixed(3)})`; };
  function colorField(text, get, set) {
    const c = el('input', { type: 'color', value: hexOf(get()) }), a = el('input', { type: 'range', min: 0, max: 255, value: alphaOf(get()), title: 'Opacity' });
    const upd = () => { set(argb(c.value, +a.value)); touch(); };
    c.oninput = upd; a.oninput = upd; c.setAttribute('aria-label', text); a.setAttribute('aria-label', text + ' opacity');
    return el('label', {}, text, el('span', { className: 'swatch' }, c, a));
  }
  function dropTarget(node, fn) {
    node.addEventListener('dragover', (e) => { e.preventDefault(); e.stopPropagation(); node.classList.add('over'); });
    node.addEventListener('dragleave', () => node.classList.remove('over'));
    node.addEventListener('drop', (e) => { e.preventDefault(); e.stopPropagation(); node.classList.remove('over'); const f = e.dataTransfer.files[0]; if (f) guard(() => fn(f, e)); });
  }

  // Lets the user choose which part of a picture to use. Resolves to a w x h canvas, or null.
  function cropPick(img, w, h, title) {
    return new Promise((done) => {
      const d = $('dlg'), iw = img.naturalWidth || img.width, ih = img.naturalHeight || img.height;
      const k = Math.min(400 / iw, 300 / ih), cv = el('canvas', { width: Math.max(1, Math.round(iw * k)), height: Math.max(1, Math.round(ih * k)), className: 'crop', ariaLabel: 'Drag the frame to choose the part to use' });
      const max = Math.min(iw / w, ih / h);
      let zoom = 1, cx = iw / 2, cy = ih / 2, fill = true, drag = null, settled = false;
      const box = () => { const fw = w * max * zoom, fh = h * max * zoom; cx = Math.min(iw - fw / 2, Math.max(fw / 2, cx)); cy = Math.min(ih - fh / 2, Math.max(fh / 2, cy)); return [cx - fw / 2, cy - fh / 2, fw, fh]; };
      const draw = () => {
        const x = cv.getContext('2d'); x.clearRect(0, 0, cv.width, cv.height); x.drawImage(img, 0, 0, cv.width, cv.height);
        if (!fill) return;
        const [bx, by, bw, bh] = box().map((v) => v * k);
        x.fillStyle = 'rgba(0,0,0,.55)'; x.beginPath(); x.rect(0, 0, cv.width, cv.height); x.rect(bx, by, bw, bh); x.fill('evenodd');
        x.strokeStyle = '#58e0b4'; x.lineWidth = 2; x.strokeRect(bx, by, bw, bh);
      };
      const at = (e) => { const r = cv.getBoundingClientRect(); return [((e.clientX - r.left) / r.width) * iw, ((e.clientY - r.top) / r.height) * ih]; };
      cv.onpointerdown = (e) => { drag = at(e); cv.setPointerCapture(e.pointerId); };
      cv.onpointermove = (e) => { if (!drag) return; const p = at(e); cx += p[0] - drag[0]; cy += p[1] - drag[1]; drag = p; draw(); };
      cv.onpointerup = cv.onpointercancel = () => { drag = null; };
      const zoomIn = el('input', { type: 'range', min: 15, max: 100, value: 100, oninput: () => { zoom = zoomIn.value / 100; draw(); } });
      const check = el('input', { type: 'checkbox', checked: true, onchange: () => { fill = check.checked; zoomIn.disabled = !fill; draw(); } });
      const finish = (ok) => {
        // The close event arrives later; unhook it so it can't cancel the next crop window.
        if (settled) return; settled = true; d.onclose = null; d.close();
        if (!ok) return done(null);
        if (!fill) return done(drawFit(img, w, h, 'contain', w === h ? null : '#000'));
        const [bx, by, bw, bh] = box(), out = canvas(w, h), x = out.getContext('2d', { willReadFrequently: true });
        x.imageSmoothingEnabled = true; x.imageSmoothingQuality = 'high'; x.drawImage(img, bx, by, bw, bh, 0, 0, w, h);
        done(out);
      };
      d.replaceChildren(el('h2', { textContent: title || 'Choose the part to use' }), el('span', { className: 'muted', textContent: `Drag the frame. The result is ${w} × ${h}.` }),
        el('div', { className: 'big dark' }, cv),
        el('div', { className: 'fields', style: 'margin-bottom:12px' }, el('label', { className: 'check' }, check, 'Fill the whole area (crop the rest)'), el('label', {}, 'Frame size', zoomIn)),
        el('div', { className: 'row' }, btn('Use this', () => finish(true), 'primary'), el('span', { className: 'grow' }), btn('Cancel', () => finish(false), 'ghost')));
      d.onclose = () => finish(false);
      d.classList.add('wide'); d.showModal(); draw();
    });
  }
  async function choosePicture(w, h, title, file) {
    const f = file || await pick('image/*');
    if (!f) return null;
    return cropPick(await imageOf(f, f.name), w, h, title);
  }

  // ---------------------------------------------------------------- model
  // A slot is one picture in the theme: the original file bytes, a canvas to draw, and whether it changed.
  const slot = (cv, bytes) => ({ cv: cv || null, bytes: bytes || null, edited: !bytes && !!cv });
  const setSlot = (s, cv) => { s.cv = cv; s.bytes = null; s.edited = true; };
  const thumbOf = (cv) => drawFit(cv, SIZE.thumb[0], SIZE.thumb[1], 'cover', '#000');
  let pageId = 0;
  const newPage = (cv) => ({ id: ++pageId, img: slot(cv), thumb: slot(cv && thumbOf(cv)), thumbAuto: true, wave: 0, fontColor: 'ffffffff', fontShadow: true });

  function gradient(w, h, a, b) {
    const c = canvas(w, h), x = c.getContext('2d'), g = x.createLinearGradient(0, 0, w, h);
    g.addColorStop(0, a); g.addColorStop(1, b); x.fillStyle = g; x.fillRect(0, 0, w, h); return c;
  }
  function blank() {
    const m = { title: { default: 'My theme', langs: {} }, provider: { default: '', langs: {} }, version: '01.00', lock: { dateColor: 'ffffffff', dateLayout: 0, notifyBg: 'c8000000', notifyBorder: 'ffcccccc', notifyFont: 'ffffffff' }, bar: { color: 'ff000000', indicator: 'ffffffff', noticeFont: null, noticeGlow: null } };
    const wall = gradient(960, 512, '#1b2a4a', '#4a2d6b');
    return { m, pages: [newPage(wall)], lock: slot(wall), icons: {}, notice: { none: slot(), new: slot() }, dots: { base: slot(), cur: slot() }, prev: { home: slot(), lock: slot(), package: slot() }, prevAuto: true, bgm: null, dirty: false, source: null };
  }
  function show(state, name) {
    S = state; ui.page = 0; ui.tab = 'home'; ui.view = 'home';
    $('start').hidden = true; $('splash').hidden = true; $('editor').hidden = false;
    for (const id of ['newBtn', 'openBtn', 'saveBtn']) $(id).hidden = false;
    $('tplName').textContent = name || '';
    $('fTitle').value = S.m.title.default; $('fAuthor').value = S.m.provider.default; $('fVer').value = S.m.version;
    $('fFolder').value = folderName(S.source || S.m.title.default);
    renderTab(); draw();
  }
  const folderName = (s) => (s || 'mytheme').normalize('NFKD').replace(/[^\w-]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 32) || 'mytheme';
  const touch = () => { if (S) { S.dirty = true; draw(); } };

  // Reads a theme folder: files is a list of { path, file }.
  async function openFolder(list) {
    if (S && S.dirty && !confirm('Discard your unsaved changes?')) return;
    const xml = list.filter((x) => /(^|\/)theme\.xml$/i.test(x.path)).sort((a, b) => a.path.length - b.path.length)[0];
    if (!xml) throw new Error('That folder has no theme.xml. Choose the folder of one theme, for example ux0:customtheme/theme1.');
    const dir = xml.path.slice(0, xml.path.length - 'theme.xml'.length).toLowerCase();
    const files = new Map(list.filter((x) => x.path.toLowerCase().startsWith(dir) && !x.path.slice(dir.length).includes('/')).map((x) => [x.path.slice(dir.length).toLowerCase(), x.file]));
    const m = V.parseXml(await xml.file.text());
    const missing = [];
    const load = async (name) => {
      if (!name) return slot();
      const f = files.get(name.toLowerCase());
      if (!f) { missing.push(name); return slot(); }
      const bytes = await bytesOf(f), bmp = await imageOf(new Blob([bytes]), name), c = canvas(bmp.width, bmp.height);
      c.getContext('2d').drawImage(bmp, 0, 0);
      return slot(c, bytes);
    };
    const st = blank();
    st.m = m; st.source = dir.split('/').filter(Boolean).pop() || m.title.default;
    st.pages = [];
    for (const p of m.pages) {
      const np = newPage(null); np.img = await load(p.image); np.thumb = await load(p.thumb); np.thumbAuto = !p.thumb;
      np.wave = p.wave; np.fontColor = p.fontColor; np.fontShadow = p.fontShadow; st.pages.push(np);
    }
    if (!st.pages.length) st.pages.push(newPage(gradient(960, 512, '#111', '#333')));
    st.lock = await load(m.lock.image);
    for (const [k] of V.ICONS) if (m.icons[k]) st.icons[k] = await load(m.icons[k]);
    st.notice = { none: await load(m.bar.noNotice), new: await load(m.bar.newNotice) };
    st.dots = { base: await load(m.basePage), cur: await load(m.curPage) };
    st.prev = { home: await load(m.previews.home), lock: await load(m.previews.lock), package: await load(m.previews.package) };
    st.prevAuto = false;
    if (m.bgm) {
      const f = files.get(m.bgm.toLowerCase());
      if (f) { const b = await bytesOf(f); try { st.bgm = { bytes: b, name: f.name, info: V.at9Info(b) }; } catch (e) { missing.push(m.bgm + ' (not ATRAC9)'); } } else missing.push(m.bgm);
    }
    show(st, 'Editing: ' + st.source);
    if (missing.length) toast(`Some files named in theme.xml are missing: ${missing.slice(0, 4).join(', ')}${missing.length > 4 ? '…' : ''}`, 'bad');
  }
  async function filesFromDrop(e) {
    const out = [], items = [...e.dataTransfer.items].map((i) => i.webkitGetAsEntry && i.webkitGetAsEntry()).filter(Boolean);
    const walk = (entry, prefix) => new Promise((res) => {
      if (entry.isFile) entry.file((f) => { out.push({ path: prefix + f.name, file: f }); res(); }, () => res());
      else {
        const r = entry.createReader(), all = [];
        const more = () => r.readEntries(async (batch) => { if (!batch.length) { for (const x of all) await walk(x, prefix + entry.name + '/'); res(); } else { all.push(...batch); more(); } }, () => res());
        more();
      }
    });
    for (const it of items) await walk(it, '');
    return out;
  }

  // ---------------------------------------------------------------- screen preview
  const DAY = new Date(2026, 11, 2, 21, 34);
  function drawHome(x, pi) {
    const p = S.pages[Math.min(pi, S.pages.length - 1)];
    x.fillStyle = '#000'; x.fillRect(0, 0, 960, 544);
    if (p && p.img.cv) x.drawImage(p.img.cv, 0, 32, 960, 512);
    x.fillStyle = css(S.m.bar.color); x.fillRect(0, 0, 960, 32);
    const ind = css(S.m.bar.indicator);
    x.fillStyle = ind; x.font = '20px "Segoe UI", sans-serif'; x.textBaseline = 'middle'; x.textAlign = 'right';
    x.fillText('21:34', 890, 17); x.strokeStyle = ind; x.lineWidth = 2; x.strokeRect(902, 9, 34, 16); x.fillRect(905, 12, 24, 10); x.fillRect(936, 13, 3, 8);
    const bubble = S.notice.none.cv;
    if (bubble) x.drawImage(bubble, 10, 2, 31, 28); else { x.beginPath(); x.arc(26, 16, 11, 0, 7); x.stroke(); }
    // bubbles: 4 on the top row, 3 below, like the Vita's own layout
    const keys = V.ICONS.map(([k]) => k).filter((k) => S.icons[k] && S.icons[k].cv), per = 7, start = (pi || 0) * per;
    const spots = [[150, 190], [370, 190], [590, 190], [810, 190], [260, 390], [480, 390], [700, 390]];
    spots.forEach(([cx, cy], i) => {
      const k = keys[start + i];
      x.save(); x.beginPath(); x.arc(cx, cy, 66, 0, 7); x.closePath();
      if (k) { x.clip(); x.drawImage(S.icons[k].cv, cx - 66, cy - 66, 132, 132); } else if (!keys.length || start + i < 7) { x.fillStyle = 'rgba(255,255,255,.14)'; x.fill(); }
      x.restore();
      if (k || !keys.length) { x.strokeStyle = 'rgba(255,255,255,.55)'; x.lineWidth = 3; x.beginPath(); x.arc(cx, cy, 66, 0, 7); x.stroke(); }
    });
    // page dots on the right
    const n = S.pages.length, top = 288 - n * 13;
    for (let i = 0; i < n; i++) {
      const img = (i === pi ? S.dots.cur : S.dots.base).cv, y = top + i * 26;
      if (img) x.drawImage(img, 925, y, 22, 22);
      else { x.fillStyle = i === pi ? '#fff' : 'rgba(255,255,255,.45)'; x.beginPath(); x.arc(936, y + 11, i === pi ? 7 : 5, 0, 7); x.fill(); }
    }
    if (p && p.fontColor) {
      x.save(); x.fillStyle = css(p.fontColor); x.font = '18px "Segoe UI", sans-serif'; x.textAlign = 'center';
      if (p.fontShadow) { x.shadowColor = 'rgba(0,0,0,.8)'; x.shadowBlur = 4; x.shadowOffsetY = 2; }
      x.fillText('Folder name', 480, 500); x.restore();
    }
  }
  function drawLock(x) {
    x.fillStyle = '#000'; x.fillRect(0, 0, 960, 544);
    if (S.lock.cv) x.drawImage(S.lock.cv, 0, 32, 960, 512);
    x.fillStyle = 'rgba(0,0,0,.35)'; x.fillRect(0, 0, 960, 32);
    const L = S.m.lock.dateLayout, right = L === 2 || L === 3, low = L === 0 || L === 2, tx = right ? 920 : 40;
    x.save(); x.fillStyle = css(S.m.lock.dateColor); x.textAlign = right ? 'right' : 'left'; x.textBaseline = 'alphabetic';
    x.shadowColor = 'rgba(0,0,0,.5)'; x.shadowBlur = 6;
    x.font = '300 96px "Segoe UI", sans-serif'; x.fillText('21:34', tx, low ? 430 : 170);
    x.font = '28px "Segoe UI", sans-serif'; x.fillText(DAY.toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric' }), tx, low ? 470 : 210); x.restore();
    const bx = right ? 40 : 520, by = low ? 380 : 120;
    x.fillStyle = css(S.m.lock.notifyBg); x.strokeStyle = css(S.m.lock.notifyBorder); x.lineWidth = 2;
    x.beginPath(); x.roundRect(bx, by, 400, 70, 10); x.fill(); x.stroke();
    x.fillStyle = css(S.m.lock.notifyFont); x.font = '20px "Segoe UI", sans-serif'; x.textAlign = 'left'; x.textBaseline = 'middle';
    x.fillText('1 new message', bx + 20, by + 35);
  }
  function render(view, pi) {
    const c = canvas(960, 544), x = c.getContext('2d');
    x.imageSmoothingEnabled = true; x.imageSmoothingQuality = 'high';
    if (view === 'lock') drawLock(x); else drawHome(x, pi);
    return c;
  }
  function draw() {
    if (!S) return;
    const x = $('screen').getContext('2d');
    x.drawImage(render(ui.view, ui.page), 0, 0);
    for (const b of $('view').children) b.setAttribute('aria-pressed', b.dataset.view === ui.view);
  }

  // ---------------------------------------------------------------- tabs
  function renderTab() {
    for (const b of $('tabs').children) b.setAttribute('aria-selected', b.dataset.tab === ui.tab);
    $('panel').replaceChildren(({ home: tabHome, lock: tabLock, icons: tabIcons, colors: tabColors, music: tabMusic, previews: tabPreviews })[ui.tab]());
  }
  function picture(s, w, h, title, after, opts) {
    const o = opts || {}, box = el('div', { className: 'slot' });
    const show = s.cv ? drawFit(s.cv, Math.min(w, o.max || 480), Math.round((Math.min(w, o.max || 480) * h) / w), 'contain', null) : null;
    const choose = async (file) => { const c = await choosePicture(w, h, title, file); if (!c) return; setSlot(s, c); if (after) after(c); touch(); renderTab(); };
    box.append(el('h2', { textContent: `${title} (${w} × ${h})`, style: 'margin:0' }), show || el('p', { className: 'muted', textContent: o.empty || 'None. The Vita uses its own.' }),
      el('div', { className: 'row' }, btn(s.cv ? 'Replace' : 'Choose picture', () => choose(), s.cv ? '' : 'primary'),
        s.cv && o.removable !== false ? btn('Remove', () => { s.cv = null; s.bytes = null; s.edited = true; if (o.removed) o.removed(); touch(); renderTab(); }, 'link bad') : null));
    dropTarget(box, (f) => choose(f));
    return box;
  }

  function tabHome() {
    const wrap = el('div', { className: 'stack' }), strip = el('div', { className: 'pages' });
    S.pages.forEach((p, i) => {
      const t = el('button', { type: 'button', className: 'tile' + (i === ui.page ? ' on' : ''), onclick: () => { ui.page = i; ui.view = 'home'; renderTab(); draw(); } },
        p.img.cv ? drawFit(p.img.cv, 192, 102, 'cover', '#000') : el('span', { className: 'muted', textContent: 'No picture' }), el('span', { className: 'cap', textContent: 'Page ' + (i + 1) }));
      strip.append(t);
    });
    const p = S.pages[ui.page];
    const move = (d) => { const j = ui.page + d; if (j < 0 || j >= S.pages.length) return; [S.pages[ui.page], S.pages[j]] = [S.pages[j], S.pages[ui.page]]; ui.page = j; touch(); renderTab(); };
    wrap.append(el('div', { className: 'card' }, el('h2', { textContent: `Home pages (${S.pages.length} of 10)` }), strip,
      el('div', { className: 'row' }, btn('Add page', () => { if (S.pages.length >= 10) throw new Error('A theme can have at most 10 pages.'); S.pages.push(newPage(null)); ui.page = S.pages.length - 1; touch(); renderTab(); }),
        btn('Move up', () => move(-1)), btn('Move down', () => move(1)),
        btn('Remove this page', () => { if (S.pages.length < 2) throw new Error('A theme needs at least one page.'); S.pages.splice(ui.page, 1); ui.page = Math.max(0, ui.page - 1); touch(); renderTab(); }, 'link bad'))));

    const c = el('div', { className: 'card stack' });
    c.append(picture(p.img, ...SIZE.page, `Page ${ui.page + 1} wallpaper`, (cv) => { if (p.thumbAuto) setSlot(p.thumb, thumbOf(cv)); }, { removable: false, empty: 'No picture yet.' }));
    const auto = el('input', { type: 'checkbox', checked: p.thumbAuto, onchange: () => { p.thumbAuto = auto.checked; if (p.thumbAuto && p.img.cv) setSlot(p.thumb, thumbOf(p.img.cv)); touch(); renderTab(); } });
    c.append(el('label', { className: 'check' }, auto, 'Make the small version (shown in Settings) from the wallpaper'));
    if (!p.thumbAuto) c.append(picture(p.thumb, ...SIZE.thumb, 'Small version', null, { max: 360 }));
    const wave = el('select', { onchange: () => { p.wave = +wave.value; touch(); } }, [...Array(WAVES).keys()].map((i) => option(i, 'Wave ' + i, p.wave === i)));
    const shadow = el('input', { type: 'checkbox', checked: p.fontShadow !== false, onchange: () => { p.fontShadow = shadow.checked; touch(); } });
    c.append(el('div', { className: 'fields' }, el('label', {}, 'Wave color', wave), colorField('Text color', () => p.fontColor || 'ffffffff', (v) => { p.fontColor = v; }), el('label', { className: 'check' }, shadow, 'Text shadow')),
      el('p', { className: 'muted', style: 'margin:0', textContent: 'Wave colors are numbered in the order of the wave choices in the Vita\'s Settings. The preview does not draw the moving waves.' }));
    wrap.append(c);
    return wrap;
  }

  function tabLock() {
    const L = S.m.lock, wrap = el('div', { className: 'stack' });
    const card = el('div', { className: 'card stack' }, picture(S.lock, ...SIZE.lock, 'Lock screen wallpaper', null, { removable: false, empty: 'No picture yet. The first home page wallpaper is used when you save.' }));
    const pos = el('select', { onchange: () => { L.dateLayout = +pos.value; ui.view = 'lock'; touch(); } }, [[0, 'Bottom left'], [1, 'Top left'], [2, 'Bottom right'], [3, 'Top right']].map(([v, t]) => option(v, t, L.dateLayout === v)));
    card.append(el('div', { className: 'fields' }, colorField('Clock and date', () => L.dateColor, (v) => { L.dateColor = v; ui.view = 'lock'; }), el('label', {}, 'Clock position', pos)));
    card.append(el('h2', { textContent: 'Notification box', style: 'margin:8px 0 0' }), el('div', { className: 'fields' },
      colorField('Background', () => L.notifyBg, (v) => { L.notifyBg = v; ui.view = 'lock'; }), colorField('Border', () => L.notifyBorder, (v) => { L.notifyBorder = v; ui.view = 'lock'; }), colorField('Text', () => L.notifyFont, (v) => { L.notifyFont = v; ui.view = 'lock'; })));
    card.append(btn('Use the first home page wallpaper', () => { const c = S.pages[0].img.cv; if (!c) throw new Error('The first home page has no picture yet.'); setSlot(S.lock, drawFit(c, 960, 512, 'cover', '#000')); touch(); renderTab(); }));
    wrap.append(card);
    ui.view = 'lock'; setTimeout(draw);
    return wrap;
  }

  function tabIcons() {
    const grid = el('div', { className: 'grid' });
    for (const [k, name] of V.ICONS) {
      const s = S.icons[k] || (S.icons[k] = slot());
      const set = async (f) => { const c = await choosePicture(128, 128, name, f); if (!c) return; setSlot(s, c); touch(); renderTab(); };
      const t = el('button', { type: 'button', className: 'tile' + (s.edited && s.cv ? ' changed' : ''), title: name, onclick: () => guard(() => iconDialog(k, name, s, set)) },
        el('span', { className: 'pic dark' }, s.cv ? drawFit(s.cv, 84, 84, 'contain', null) : el('span', { className: 'muted', textContent: 'System' })), el('span', { className: 'cap', textContent: name }));
      dropTarget(t, (f) => set(f));
      grid.append(t);
    }
    return el('div', {}, el('p', { className: 'muted', style: 'margin-top:0', textContent: 'Icons for the Vita\'s built-in apps (128 × 128). Click one to choose a picture, or drop a picture on it. Apps without an icon here keep the system icon. Game and homebrew icons can\'t be changed by a theme.' }), grid);
  }
  function iconDialog(k, name, s, set) {
    const d = $('dlg'); d.classList.remove('wide');
    d.replaceChildren(el('h2', { textContent: name }), el('div', { className: 'big dark' }, s.cv ? drawFit(s.cv, 128, 128, 'contain', null) : el('span', { className: 'muted', textContent: 'Uses the system icon' })),
      el('div', { className: 'row' }, btn('Choose picture', async () => { d.close(); await set(); }, 'primary'),
        s.cv ? btn('Use the system icon', () => { s.cv = null; s.bytes = null; s.edited = true; touch(); d.close(); renderTab(); }) : null,
        el('span', { className: 'grow' }), btn('Close', () => d.close(), 'ghost')));
    d.showModal();
  }

  function tabColors() {
    const b = S.m.bar, wrap = el('div', { className: 'stack' });
    const opt = (k, text, def) => {
      const on = el('input', { type: 'checkbox', checked: !!b[k], onchange: () => { b[k] = on.checked ? def : null; touch(); renderTab(); } });
      return el('div', { className: 'fields' }, el('label', { className: 'check' }, on, text), b[k] ? colorField('Color', () => b[k], (v) => { b[k] = v; }) : null);
    };
    wrap.append(el('div', { className: 'card stack' }, el('h2', { textContent: 'Top bar', style: 'margin:0' }),
      el('div', { className: 'fields' }, colorField('Bar', () => b.color, (v) => { b.color = v; ui.view = 'home'; }), colorField('Clock and icons', () => b.indicator, (v) => { b.indicator = v; ui.view = 'home'; })),
      opt('noticeFont', 'Own color for the notification count', 'ffffffff'), opt('noticeGlow', 'Own glow color for new notifications', 'ffffffbf')));
    wrap.append(el('div', { className: 'card look' }, picture(S.notice.none, ...SIZE.notice, 'Notification bubble', null), picture(S.notice.new, ...SIZE.notice, 'Bubble with news', null)));
    wrap.append(el('div', { className: 'card look' }, picture(S.dots.base, ...SIZE.dot, 'Page dot', null), picture(S.dots.cur, ...SIZE.dot, 'Current page dot', null)));
    return wrap;
  }

  function tabMusic() {
    const wrap = el('div', { className: 'stack' }), c = el('div', { className: 'card' }, el('h2', { textContent: 'Home screen music' }));
    if (S.bgm) {
      const i = S.bgm.info;
      c.append(el('dl', { className: 'facts' }, ...[['File', S.bgm.name], ['Length', `${Math.floor(i.seconds / 60)}:${String(Math.round(i.seconds % 60)).padStart(2, '0')}`], ['Sound', `${i.rate / 1000} kHz, ${i.channels === 2 ? 'stereo' : i.channels + ' channels'}, ${i.kbps} kbps`], ['Repeats', i.loop ? 'Yes' : 'No']].flatMap(([k, v]) => [el('dt', { textContent: k }), el('dd', { textContent: v })])),
        el('div', { id: 'listen' }),
        el('div', { className: 'row' }, HELPER && HELPER.ffmpeg ? btn('Play', async () => { const mp3 = await (await api('/api/listen', S.bgm.bytes)).blob(); $('listen').replaceChildren(el('audio', { controls: true, autoplay: true, src: URL.createObjectURL(mp3) })); }) : null,
          btn('Save .at9', () => download(S.bgm.bytes, 'BGM.at9')), btn('Remove', () => { S.bgm = null; touch(); renderTab(); }, 'link bad')));
      if (i.rate !== 48000) c.append(el('p', { className: 'warn', textContent: 'Your themes all use 48 kHz music. This file uses a different rate and may not play.' }));
    } else c.append(el('p', { className: 'muted', textContent: 'None. The home screen stays silent.' }));
    wrap.append(c);

    const n = el('div', { className: 'card' }, el('h2', { textContent: 'Choose music' }));
    const start = el('input', { type: 'number', value: 0, min: 0, step: 1 }), length = el('input', { type: 'number', value: 0, min: 0, step: 1 });
    const use = async (f) => {
      const d = await bytesOf(f);
      let info = null; try { info = V.at9Info(d); } catch (e) { /* not ATRAC9 yet */ }
      if (info) { S.bgm = { bytes: d, name: f.name, info }; touch(); renderTab(); return toast('That file is already ATRAC9, so it was used as it is.', 'good'); }
      if (!HELPER) throw new Error('mp3 and other files must be converted to .at9. Open the app with "Start Vita Theme Studio.bat" for that.');
      if (!HELPER.at9) throw new Error('Converting needs Sony\'s at9tool.exe in the "bin" folder next to the app. You can still use .at9 files directly.');
      toast('Converting "' + f.name + '"…');
      const out = new Uint8Array(await (await api('/api/at9?' + new URLSearchParams({ start: +start.value || 0, length: +length.value || 0 }), d)).arrayBuffer());
      S.bgm = { bytes: out, name: f.name.replace(/\.[^.]+$/, '') + '.at9', info: V.at9Info(out) }; touch(); renderTab(); toast('Music converted.', 'good');
    };
    n.append(el('p', { className: 'muted', style: 'margin-top:0', textContent: 'The Vita only plays ATRAC9 (.at9) theme music. An .at9 file is used as it is. Other files (mp3, wav, m4a…) are converted to 48 kHz stereo at 144 kbps, repeating, like your existing themes.' }),
      el('div', { className: 'fields', style: 'margin-bottom:12px' }, el('label', {}, 'Start at (s)', start), el('label', {}, 'Length (s, 0 = all)', length)),
      el('div', { className: 'row' }, btn('Choose music file', async () => { const f = await pick('audio/*,.at9,.mp3,.wav,.m4a,.ogg,.flac'); if (f) await use(f); }, 'primary')),
      !HELPER ? el('p', { className: 'warn', textContent: 'Converting mp3 needs the app opened with "Start Vita Theme Studio.bat".' })
        : !HELPER.at9 ? el('p', { className: 'warn', textContent: 'Converting mp3 needs Sony\'s at9tool.exe, which isn\'t installed. There is no free ATRAC9 encoder. Put at9tool.exe in the "bin" folder next to the app and restart it. Until then, .at9 files work.' }) : '');
    dropTarget(n, (f) => use(f));
    wrap.append(n);
    return wrap;
  }

  function tabPreviews() {
    const wrap = el('div', { className: 'stack' });
    const auto = el('input', { type: 'checkbox', checked: S.prevAuto, onchange: () => { S.prevAuto = auto.checked; touch(); renderTab(); } });
    wrap.append(el('div', { className: 'card' }, el('label', { className: 'check' }, auto, 'Make the previews from my theme when I save'),
      el('p', { className: 'muted', style: 'margin-bottom:0', textContent: 'These pictures appear when you choose a theme in Settings.' })));
    if (S.prevAuto) {
      const [h, l, pk] = previews();
      wrap.append(el('div', { className: 'card look' }, el('div', { className: 'slot' }, el('h2', { textContent: 'Home preview', style: 'margin:0' }), h), el('div', { className: 'slot' }, el('h2', { textContent: 'Lock screen preview', style: 'margin:0' }), l), el('div', { className: 'slot' }, el('h2', { textContent: 'Theme picture', style: 'margin:0' }), pk)));
    } else {
      wrap.append(el('div', { className: 'card look' }, picture(S.prev.home, ...SIZE.home, 'Home preview', null, { removable: false }), picture(S.prev.lock, ...SIZE.lockPrev, 'Lock screen preview', null, { removable: false }), picture(S.prev.package, ...SIZE.package, 'Theme picture', null, { removable: false })));
    }
    return wrap;
  }
  function previews() {
    const home = drawFit(render('home', 0), 480, 272, 'cover', '#000'), lock = drawFit(render('lock', 0), 480, 272, 'cover', '#000');
    const src = S.pages[0].img.cv || home, pk = drawFit(src, 226, 128, 'cover', '#000');
    return [home, lock, pk];
  }

  // ---------------------------------------------------------------- save
  async function build() {
    const m = S.m;
    m.title.default = $('fTitle').value.trim(); m.provider.default = $('fAuthor').value.trim(); m.version = $('fVer').value.trim() || '01.00';
    if (!m.title.default) throw new Error('Give the theme a name first.');
    if (!/^\d\d\.\d\d$/.test(m.version)) throw new Error('Write the version like 01.00.');
    if (S.pages.some((p) => !p.img.cv)) throw new Error('Every home page needs a wallpaper. Choose one or remove the empty page.');
    const files = [], used = new Set();
    const put = async (name, s, w, h, photo) => {
      if (!s || !s.cv) return '';
      let data = s.bytes;
      if (!data || s.edited) {
        const c = s.cv.width === w && s.cv.height === h ? s.cv : drawFit(s.cv, w, h, 'cover', null);
        data = await V.pngIndexed(pixels(c), w, h, { dither: photo });
      }
      used.add(name.toLowerCase()); files.push({ name, data });
      return name;
    };
    const out = JSON.parse(JSON.stringify({ title: m.title, provider: m.provider, version: m.version, lock: m.lock, bar: m.bar }));
    out.pages = [];
    for (const [i, p] of S.pages.entries()) {
      if (p.thumbAuto || !p.thumb.cv) setSlot(p.thumb, thumbOf(p.img.cv));
      out.pages.push({ image: await put(`bg${i + 1}.png`, p.img, ...SIZE.page, true), thumb: await put(`bg${i + 1}t.png`, p.thumb, ...SIZE.thumb, true), wave: p.wave, fontColor: p.fontColor, fontShadow: p.fontShadow });
    }
    if (!S.lock.cv) setSlot(S.lock, drawFit(S.pages[0].img.cv, 960, 512, 'cover', '#000'));
    out.lock.image = await put('lockscreen.png', S.lock, ...SIZE.lock, true);
    out.bar.noNotice = await put('notice.png', S.notice.none, ...SIZE.notice, false);
    out.bar.newNotice = await put('notice_new.png', S.notice.new, ...SIZE.notice, false);
    out.basePage = await put('page_dot.png', S.dots.base, ...SIZE.dot, false);
    out.curPage = await put('page_dot_current.png', S.dots.cur, ...SIZE.dot, false);
    out.icons = {};
    for (const [k] of V.ICONS) if (S.icons[k] && S.icons[k].cv) out.icons[k] = await put(`icon_${k.toLowerCase()}.png`, S.icons[k], ...SIZE.icon, false);
    if (S.prevAuto) { const [h, l, pk] = previews(); setSlot(S.prev.home, h); setSlot(S.prev.lock, l); setSlot(S.prev.package, pk); }
    else for (const [k, f] of [['home', () => drawFit(render('home', 0), 480, 272, 'cover', '#000')], ['lock', () => drawFit(render('lock', 0), 480, 272, 'cover', '#000')], ['package', () => drawFit(S.pages[0].img.cv, 226, 128, 'cover', '#000')]]) if (!S.prev[k].cv) setSlot(S.prev[k], f());
    out.previews = { home: await put('preview_home.png', S.prev.home, ...SIZE.home, true), lock: await put('preview_lockscreen.png', S.prev.lock, ...SIZE.lockPrev, true), package: await put('package.png', S.prev.package, ...SIZE.package, true) };
    out.bgm = '';
    if (S.bgm) { files.push({ name: 'BGM.at9', data: S.bgm.bytes }); out.bgm = 'BGM.at9'; }
    const xml = V.buildXml(out);
    // Read our own file back to be sure every picture it names is there.
    const back = V.parseXml(xml), names = new Set(files.map((f) => f.name.toLowerCase()));
    const refs = [back.lock.image, back.bar.noNotice, back.bar.newNotice, back.basePage, back.curPage, back.bgm, back.previews.home, back.previews.lock, back.previews.package, ...back.pages.flatMap((p) => [p.image, p.thumb]), ...Object.values(back.icons)].filter(Boolean);
    if (refs.some((r) => !names.has(r.toLowerCase())) || back.pages.length !== S.pages.length) throw new Error('The theme failed its self-check, so nothing was saved.');
    files.unshift({ name: 'theme.xml', data: new TextEncoder().encode('﻿' + xml) });
    return files;
  }
  async function save() {
    const files = await build(), folder = folderName($('fFolder').value);
    const d = $('dlg'); d.classList.remove('wide');
    const total = files.reduce((n, f) => n + f.data.length, 0);
    d.replaceChildren(el('h2', { textContent: 'Save theme' }),
      el('p', { className: 'muted', textContent: `Folder "${folder}" with ${files.length} files (${(total / 1048576).toFixed(1)} MB). Put it in ux0:customtheme on the Vita, then install it with Custom Themes Manager.` }),
      el('div', { className: 'row' }, btn('Download as .zip', () => { download(V.zip(files.map((f) => ({ name: folder + '/' + f.name, data: f.data }))), folder + '.zip', 'application/zip'); d.close(); S.dirty = false; toast(`Saved ${folder}.zip. Unzip it into ux0:customtheme.`, 'good'); }, 'primary'),
        window.showDirectoryPicker ? btn('Write into a folder…', async () => {
          const root = await window.showDirectoryPicker({ mode: 'readwrite' }).catch(() => null); if (!root) return;
          const dir = await root.getDirectoryHandle(folder, { create: true });
          for (const f of files) { const h = await dir.getFileHandle(f.name, { create: true }), w = await h.createWritable(); await w.write(f.data); await w.close(); }
          d.close(); S.dirty = false; toast(`Wrote "${folder}" into the folder you chose.`, 'good');
        }) : null,
        el('span', { className: 'grow' }), btn('Cancel', () => d.close(), 'ghost')),
      window.showDirectoryPicker ? el('p', { className: 'muted', style: 'margin-bottom:0', textContent: 'Tip: with VitaShell\'s USB mode on, choose the Vita\'s customtheme folder to write it there directly.' }) : null);
    d.showModal();
    return files;
  }

  // ---------------------------------------------------------------- boot picture
  const splash = { cv: null };
  function showSplash() {
    $('start').hidden = true; $('editor').hidden = true;
    const box = $('splash'); box.hidden = false;
    const preview = splash.cv ? drawFit(splash.cv, 480, 272, 'contain', '#000') : null;
    if (preview) preview.className = 'sample';
    const set = async (f) => { const c = await choosePicture(V.SPLASH_W, V.SPLASH_H, 'Boot picture', f); if (c) { splash.cv = c; showSplash(); } };
    const card = el('div', { className: 'card' }, el('h2', { textContent: 'Boot picture (Custom Boot Splash plugin)' }),
      preview || el('p', { className: 'muted', textContent: 'Choose a picture. It is cut to the screen size, 960 × 544.' }),
      el('div', { className: 'row' }, btn(splash.cv ? 'Choose another picture' : 'Choose picture', () => set(), splash.cv ? '' : 'primary'),
        splash.cv ? btn('Save boot_splash.bin', () => download(V.bootSplash(pixels(splash.cv)), 'boot_splash.bin'), 'primary') : null,
        el('span', { className: 'grow' }), btn('Back', () => { $('splash').hidden = true; if (S) $('editor').hidden = false; else $('start').hidden = false; }, 'ghost')));
    dropTarget(card, (f) => set(f));
    const how = el('div', { className: 'card' }, el('h2', { textContent: 'How to use it' }),
      el('p', { className: 'warn', style: 'margin-top:0', textContent: 'This plugin needs Ensō, which only exists for firmware 3.60 and 3.65. On 3.73 with h-encore or HENlo it cannot work, because it must load before the Vita finishes starting. Downgrade with Modoru to 3.65 and install Ensō first.' }),
      el('ol', { className: 'steps2' },
        el('li', { textContent: 'In AutoPlugin II, install "Custom Boot Splash by Princess of Sleeping". It puts custom_boot_splash.skprx in ur0:tai.' }),
        el('li', { textContent: 'Copy boot_splash.bin to ur0:tai/boot_splash.bin (with VitaShell). It must be exactly 2,088,960 bytes, which this app makes.' }),
        el('li', { textContent: 'Open ur0:tai/boot_config.txt in VitaShell. Find the line "load os0:kd/clockgen.skprx" and add this line just above it: - load ur0:tai/custom_boot_splash.skprx' }),
        el('li', { textContent: 'Restart. The picture shows for about 3 seconds after the PlayStation logo, which the plugin cannot hide.' })),
      el('p', { className: 'muted', style: 'margin-bottom:0', textContent: 'If you use an old Ensō for 3.65 whose boot_config.txt is in vs0:tai, update Ensō first, as the plugin\'s author advises. A mistake in boot_config.txt can stop the Vita from starting; Ensō\'s safe mode (hold R at power-on) skips it.' }));
    box.replaceChildren(card, how);
  }

  // ---------------------------------------------------------------- wiring
  const openPicker = () => { const p = $('folderPicker'); p.value = ''; p.onchange = () => guard(() => openFolder([...p.files].map((f) => ({ path: f.webkitRelativePath || f.name, file: f })))); p.click(); };
  const start = () => { if (S && S.dirty && !confirm('Discard your unsaved changes?')) return; show(blank(), 'New theme'); };
  $('newStart').onclick = start; $('newBtn').onclick = start;
  $('drop').onclick = openPicker; $('openBtn').onclick = openPicker;
  $('saveBtn').onclick = () => guard(save);
  $('splashBtn').onclick = () => showSplash();
  const dropFolder = async (e) => { const list = await filesFromDrop(e); if (list.length) await openFolder(list); };
  // A folder dropped anywhere outside the editing cards opens it as a theme.
  document.body.addEventListener('dragover', (e) => e.preventDefault());
  document.body.addEventListener('drop', (e) => { e.preventDefault(); if (e.target.closest('#editor .card, #splash')) return; guard(() => dropFolder(e)); });
  $('tabs').onclick = (e) => { const t = e.target.closest('[data-tab]'); if (t) { ui.tab = t.dataset.tab; if (ui.tab !== 'lock') ui.view = 'home'; renderTab(); draw(); } };
  $('view').onclick = (e) => { const b = e.target.closest('[data-view]'); if (b) { ui.view = b.dataset.view; draw(); } };
  for (const id of ['fTitle', 'fAuthor', 'fVer']) $(id).oninput = () => { if (S) S.dirty = true; };
  addEventListener('beforeunload', (e) => { if (S && S.dirty) { e.preventDefault(); e.returnValue = ''; } });
  window.VitaStudio = { openFolder, build, save, start, show, blank, showSplash, splash, get state() { return S; }, ui, renderTab, choosePicture };
})();
