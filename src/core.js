/* PS Vita custom theme engine: theme.xml, palette PNGs, zip, boot splash, ATRAC9 checks.
 * No dependencies. Browser global `VitaTheme`, or Node module. */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.VitaTheme = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';
  const concat = (list) => {
    const out = new Uint8Array(list.reduce((n, x) => n + x.length, 0));
    let o = 0; for (const x of list) { out.set(x, o); o += x.length; }
    return out;
  };
  const be32 = (v) => [v >>> 24, (v >>> 16) & 255, (v >>> 8) & 255, v & 255];
  const le = (b, o, n) => { let v = 0; for (let i = n - 1; i >= 0; i--) v = v * 256 + b[o + i]; return v; };

  // ------------------------------------------------------------ crc32 / zip / deflate
  let CRC = null;
  function crc32(d, c) {
    if (!CRC) { CRC = new Uint32Array(256); for (let n = 0; n < 256; n++) { let x = n; for (let k = 0; k < 8; k++) x = x & 1 ? 0xedb88320 ^ (x >>> 1) : x >>> 1; CRC[n] = x >>> 0; } }
    c = c === undefined ? 0xffffffff : c ^ 0xffffffff;
    for (let i = 0; i < d.length; i++) c = CRC[(c ^ d[i]) & 255] ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  }
  async function deflate(src) {
    const s = new Blob([src]).stream().pipeThrough(new CompressionStream('deflate'));
    return new Uint8Array(await new Response(s).arrayBuffer());
  }
  // Uncompressed zip (PNG and AT9 are already compressed). files: [{ name, data }]
  function zip(files) {
    const out = [], dir = []; let pos = 0;
    const p16 = (b, o, v) => { b[o] = v; b[o + 1] = v >> 8; }, p32 = (b, o, v) => { b[o] = v; b[o + 1] = v >> 8; b[o + 2] = v >> 16; b[o + 3] = v >>> 24; };
    for (const f of files) {
      const name = new TextEncoder().encode(f.name), h = new Uint8Array(30 + name.length), c = new Uint8Array(46 + name.length), crc = crc32(f.data);
      const common = (b, o) => { p16(b, o, 20); p16(b, o + 2, 0x800); p16(b, o + 8, 0x21); p32(b, o + 10, crc); p32(b, o + 14, f.data.length); p32(b, o + 18, f.data.length); p16(b, o + 22, name.length); };
      p32(h, 0, 0x04034b50); common(h, 4); h.set(name, 30);
      p32(c, 0, 0x02014b50); p16(c, 4, 20); common(c, 6); p32(c, 42, pos); c.set(name, 46);
      out.push(h, f.data); dir.push(c); pos += h.length + f.data.length;
    }
    const size = dir.reduce((n, x) => n + x.length, 0), end = new Uint8Array(22);
    p32(end, 0, 0x06054b50); p16(end, 8, files.length); p16(end, 10, files.length); p32(end, 12, size); p32(end, 16, pos);
    return concat([...out, ...dir, end]);
  }

  // ------------------------------------------------------------ palette PNG
  // Median cut over the colours actually used; exact when there are 256 or fewer.
  function palette(rgba, max) {
    const counts = new Map();
    for (let i = 0; i < rgba.length; i += 4) {
      const k = ((rgba[i + 3] << 24) | (rgba[i] << 16) | (rgba[i + 1] << 8) | rgba[i + 2]) >>> 0;
      counts.set(k, (counts.get(k) || 0) + 1);
    }
    const all = [...counts].map(([k, n]) => [(k >>> 16) & 255, (k >>> 8) & 255, k & 255, k >>> 24, n]);
    if (all.length <= max) return { exact: true, colors: all.map((c) => c.slice(0, 4)) };
    const range = (box) => {
      let best = -1, ch = 0;
      for (let k = 0; k < 4; k++) {
        let lo = 255, hi = 0;
        for (const c of box) { if (c[k] < lo) lo = c[k]; if (c[k] > hi) hi = c[k]; }
        const w = k === 1 ? 1.2 : 1;
        if ((hi - lo) * w > best) { best = (hi - lo) * w; ch = k; }
      }
      return [best, ch];
    };
    const boxes = [{ list: all, r: range(all) }];
    while (boxes.length < max) {
      let pick = -1, score = 0;
      boxes.forEach((b, i) => {
        if (b.list.length < 2) return;
        const n = b.list.reduce((s, c) => s + c[4], 0), s = b.r[0] * Math.sqrt(n);
        if (s > score) { score = s; pick = i; }
      });
      if (pick < 0) break;
      const b = boxes[pick], ch = b.r[1];
      b.list.sort((x, y) => x[ch] - y[ch]);
      const total = b.list.reduce((s, c) => s + c[4], 0);
      let acc = 0, cut = 1;
      for (let i = 0; i < b.list.length - 1; i++) { acc += b.list[i][4]; cut = i + 1; if (acc >= total / 2) break; }
      const L = b.list.slice(0, cut), R = b.list.slice(cut);
      boxes.splice(pick, 1, { list: L, r: range(L) }, { list: R, r: range(R) });
    }
    return {
      exact: false,
      colors: boxes.map((b) => {
        const w = b.list.reduce((s, c) => s + c[4], 0);
        return [0, 1, 2, 3].map((k) => Math.round(b.list.reduce((s, c) => s + c[k] * c[4], 0) / w));
      }),
    };
  }
  // Indexes each pixel into the palette, with error diffusion for photos.
  function indexed(rgba, w, h, colors, dither) {
    const n = colors.length, out = new Uint8Array(w * h), cache = new Map();
    const near = (r, g, b, a) => {
      const key = ((a >> 3) << 15) | ((r >> 3) << 10) | ((g >> 3) << 5) | (b >> 3);
      let j = cache.get(key);
      if (j !== undefined) return j;
      let best = Infinity; j = 0;
      for (let k = 0; k < n; k++) {
        const c = colors[k], e = (r - c[0]) ** 2 * 2 + (g - c[1]) ** 2 * 4 + (b - c[2]) ** 2 * 3 + (a - c[3]) ** 2 * 6;
        if (e < best) { best = e; j = k; }
      }
      cache.set(key, j);
      return j;
    };
    if (!dither) {
      for (let i = 0; i < w * h; i++) out[i] = near(rgba[i * 4], rgba[i * 4 + 1], rgba[i * 4 + 2], rgba[i * 4 + 3]);
      return out;
    }
    const err = new Float32Array((w + 2) * 2 * 3);
    for (let y = 0; y < h; y++) {
      const cur = (y & 1) * (w + 2) * 3, nxt = ((y + 1) & 1) * (w + 2) * 3;
      err.fill(0, nxt, nxt + (w + 2) * 3);
      for (let x = 0; x < w; x++) {
        const i = (y * w + x) * 4, e = cur + (x + 1) * 3, v = [];
        for (let k = 0; k < 3; k++) v.push(Math.min(255, Math.max(0, rgba[i + k] + err[e + k])));
        const j = near(Math.round(v[0]), Math.round(v[1]), Math.round(v[2]), rgba[i + 3]), c = colors[j];
        out[y * w + x] = j;
        for (let k = 0; k < 3; k++) {
          const d = (v[k] - c[k]) * (rgba[i + 3] / 255);
          err[e + 3 + k] += (d * 7) / 16; err[nxt + x * 3 + k] += (d * 3) / 16; err[nxt + (x + 1) * 3 + k] += (d * 5) / 16; err[nxt + (x + 2) * 3 + k] += d / 16;
        }
      }
    }
    return out;
  }
  function chunk(type, data) {
    const t = new TextEncoder().encode(type), body = concat([t, data]);
    return concat([new Uint8Array(be32(data.length)), body, new Uint8Array(be32(crc32(body)))]);
  }
  // 8-bit palette PNG, the format the Vita's own themes use.
  async function pngIndexed(rgba, w, h, opt) {
    const pal = palette(rgba, 256), idx = indexed(rgba, w, h, pal.colors, opt && opt.dither && !pal.exact);
    const raw = new Uint8Array((w + 1) * h);
    for (let y = 0; y < h; y++) raw.set(idx.subarray(y * w, (y + 1) * w), y * (w + 1) + 1);
    const hdr = new Uint8Array([...be32(w), ...be32(h), 8, 3, 0, 0, 0]);
    const plte = new Uint8Array(pal.colors.length * 3), alpha = pal.colors.map((c) => c[3]);
    pal.colors.forEach((c, i) => plte.set(c.slice(0, 3), i * 3));
    let last = alpha.length; while (last > 0 && alpha[last - 1] === 255) last--;
    const parts = [new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', hdr), chunk('PLTE', plte)];
    if (last) parts.push(chunk('tRNS', new Uint8Array(alpha.slice(0, last))));
    parts.push(chunk('IDAT', await deflate(raw)), chunk('IEND', new Uint8Array(0)));
    return concat(parts);
  }
  function pngInfo(d) {
    if (d.length < 33 || d[0] !== 137 || d[1] !== 80 || d[2] !== 78 || d[3] !== 71) return null;
    const v = (o) => ((d[o] << 24) | (d[o + 1] << 16) | (d[o + 2] << 8) | d[o + 3]) >>> 0;
    return { w: v(16), h: v(20), depth: d[24], type: d[25], interlace: d[28] };
  }

  // ------------------------------------------------------------ theme.xml
  const ICONS = [
    ['browser', 'Browser'], ['video', 'Videos'], ['music', 'Music'], ['ps3Link', 'PS3 Remote Play'], ['party', 'Party'], ['trophy', 'Trophies'],
    ['near', 'near'], ['hostCollabo', 'Content Manager'], ['ps4Link', 'PS4 Link'], ['friend', 'Friends'], ['email', 'Email'], ['calendar', 'Calendar'],
    ['message', 'Messages'], ['parental', 'Parental Controls'], ['camera', 'Photos / Camera'], ['settings', 'Settings'], ['power', 'Power'], ['store', 'PS Store'], ['maps', 'Maps'],
  ];
  const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const unesc = (s) => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&');

  // Tiny XML reader for this file's simple element-only structure.
  function xmlTree(text) {
    text = text.replace(/^﻿/, '').replace(/<!--[\s\S]*?-->/g, '').replace(/<\?[\s\S]*?\?>/g, '');
    const root = { name: '#', kids: [], text: '' }, stack = [root], re = /<(\/?)([A-Za-z_][\w.-]*)([^>]*?)(\/?)>|([^<]+)/g;
    let m;
    while ((m = re.exec(text))) {
      const top = stack[stack.length - 1];
      if (m[5] !== undefined) { top.text += m[5]; continue; }
      if (m[1]) { if (stack.length > 1 && top.name === m[2]) stack.pop(); continue; }
      const node = { name: m[2], kids: [], text: '' };
      top.kids.push(node);
      if (!m[4]) stack.push(node);
    }
    return root;
  }
  const kid = (n, name) => n && n.kids.find((k) => k.name.toLowerCase() === name.toLowerCase());
  const val = (n, name) => { const k = kid(n, name); return k ? unesc(k.text.trim()) : ''; };

  const COLOR = /^[0-9a-f]{8}$/i;
  const color = (s, d) => (COLOR.test(s) ? s.toLowerCase() : d);

  // Turns theme.xml into a plain object. Image fields hold the file names it refers to.
  function parseXml(text) {
    const t = kid(xmlTree(text), 'theme');
    if (!t) throw new Error('This theme.xml has no <theme> element.');
    const ss = kid(t, 'StartScreenProperty'), bar = kid(t, 'InfomationBarProperty'), info = kid(t, 'InfomationProperty'), home = kid(t, 'HomeProperty');
    const names = (n) => {
      const out = { default: val(n, 'm_default'), langs: {} }, p = kid(n, 'm_param');
      if (p) for (const k of p.kids) if (k.text.trim()) out.langs[k.name.replace(/^m_/, '')] = unesc(k.text.trim());
      return out;
    };
    const pages = [];
    for (const b of (kid(home, 'm_bgParam') || { kids: [] }).kids.filter((k) => k.name === 'BackgroundParam')) {
      pages.push({
        image: val(b, 'm_imageFilePath'), thumb: val(b, 'm_thumbnailFilePath'), wave: parseInt(val(b, 'm_waveType') || '0', 10) || 0,
        fontColor: color(val(b, 'm_fontColor'), null), fontShadow: val(b, 'm_fontShadow') === '' ? null : val(b, 'm_fontShadow') === '1',
      });
    }
    const icons = {};
    for (const [k] of ICONS) { const n = kid(home, 'm_' + k); if (n) icons[k] = val(n, 'm_iconFilePath'); }
    return {
      title: names(kid(info, 'm_title')), provider: names(kid(info, 'm_provider')), version: val(info, 'm_contentVer') || '01.00',
      previews: { home: val(info, 'm_homePreviewFilePath'), lock: val(info, 'm_startPreviewFilePath'), package: val(info, 'm_packageImageFilePath') },
      lock: {
        image: val(ss, 'm_filePath'), dateColor: color(val(ss, 'm_dateColor'), 'ffffffff'), dateLayout: parseInt(val(ss, 'm_dateLayout') || '0', 10) || 0,
        notifyBg: color(val(ss, 'm_notifyBgColor'), 'c8000000'), notifyBorder: color(val(ss, 'm_notifyBorderColor'), 'ffcccccc'), notifyFont: color(val(ss, 'm_notifyFontColor'), 'ffffffff'),
      },
      bar: {
        color: color(val(bar, 'm_barColor'), 'ff000000'), indicator: color(val(bar, 'm_indicatorColor'), 'ffffffff'),
        noticeFont: color(val(bar, 'm_noticeFontColor'), null), noticeGlow: color(val(bar, 'm_noticeGlowColor'), null),
        noNotice: val(bar, 'm_noNoticeFilePath'), newNotice: val(bar, 'm_newNoticeFilePath'),
      },
      pages, basePage: val(home, 'm_basePageFilePath'), curPage: val(home, 'm_curPageFilePath'), bgm: val(home, 'm_bgmFilePath'), icons,
    };
  }

  function buildXml(m) {
    const L = [], tag = (ind, name, v) => { if (v !== null && v !== undefined && v !== '') L.push(`${'  '.repeat(ind)}<${name}>${esc(v)}</${name}>`); };
    const names = (name, n) => {
      L.push(`    <${name}>`); tag(3, 'm_default', n.default);
      const langs = Object.entries(n.langs || {}).filter(([, v]) => v);
      if (langs.length) { L.push('      <m_param>'); langs.forEach(([k, v]) => tag(4, 'm_' + k, v)); L.push('      </m_param>'); }
      L.push(`    </${name}>`);
    };
    L.push('<?xml version="1.0" encoding="utf-8"?>', '<theme format-ver="01.00" package="0">');
    L.push('  <StartScreenProperty>'); tag(2, 'm_filePath', m.lock.image); tag(2, 'm_dateColor', m.lock.dateColor); tag(2, 'm_dateLayout', String(m.lock.dateLayout));
    tag(2, 'm_notifyBgColor', m.lock.notifyBg); tag(2, 'm_notifyBorderColor', m.lock.notifyBorder); tag(2, 'm_notifyFontColor', m.lock.notifyFont); L.push('  </StartScreenProperty>');
    L.push('  <InfomationBarProperty>'); tag(2, 'm_barColor', m.bar.color); tag(2, 'm_indicatorColor', m.bar.indicator); tag(2, 'm_noticeFontColor', m.bar.noticeFont);
    tag(2, 'm_noticeGlowColor', m.bar.noticeGlow); tag(2, 'm_noNoticeFilePath', m.bar.noNotice); tag(2, 'm_newNoticeFilePath', m.bar.newNotice); L.push('  </InfomationBarProperty>');
    L.push('  <InfomationProperty>'); tag(2, 'm_contentVer', m.version); names('m_title', m.title); names('m_provider', m.provider);
    tag(2, 'm_homePreviewFilePath', m.previews.home); tag(2, 'm_startPreviewFilePath', m.previews.lock); tag(2, 'm_packageImageFilePath', m.previews.package); L.push('  </InfomationProperty>');
    L.push('  <HomeProperty>', '    <m_bgParam>');
    for (const p of m.pages) {
      L.push('      <BackgroundParam>'); tag(4, 'm_thumbnailFilePath', p.thumb); tag(4, 'm_imageFilePath', p.image); tag(4, 'm_waveType', String(p.wave));
      if (p.fontColor) tag(4, 'm_fontColor', p.fontColor);
      if (p.fontShadow !== null && p.fontShadow !== undefined) tag(4, 'm_fontShadow', p.fontShadow ? '1' : '0');
      L.push('      </BackgroundParam>');
    }
    L.push('    </m_bgParam>'); tag(2, 'm_bgmFilePath', m.bgm); tag(2, 'm_basePageFilePath', m.basePage); tag(2, 'm_curPageFilePath', m.curPage);
    for (const [k] of ICONS) if (m.icons[k]) { L.push(`    <m_${k}>`); tag(3, 'm_iconFilePath', m.icons[k]); L.push(`    </m_${k}>`); }
    L.push('  </HomeProperty>', '</theme>', '');
    return L.join('\r\n');
  }

  // ------------------------------------------------------------ boot splash (Custom Boot Splash plugin)
  const SPLASH_W = 960, SPLASH_H = 544, SPLASH_SIZE = 960 * 544 * 4;
  // The plugin copies the file straight into the screen: 960x544, 4 bytes per pixel R,G,B,A, no header.
  function bootSplash(rgba) {
    if (rgba.length !== SPLASH_SIZE) throw new Error('The boot picture must be 960 × 544.');
    const out = new Uint8Array(rgba);
    for (let i = 3; i < out.length; i += 4) out[i] = 255;
    return out;
  }

  // ------------------------------------------------------------ ATRAC9 (.at9) check
  const AT9_GUID = [0xd2, 0x42, 0xe1, 0x47, 0xba, 0x36, 0x8d, 0x4d, 0x88, 0xfc, 0x61, 0x65, 0x4f, 0x8c, 0x83, 0x6c];
  function at9Info(d) {
    const tag = (o) => String.fromCharCode(d[o], d[o + 1], d[o + 2], d[o + 3]);
    if (d.length < 64 || tag(0) !== 'RIFF' || tag(8) !== 'WAVE') throw new Error('This is not an ATRAC9 (.at9) file.');
    let fmt = -1, samples = 0, loop = false;
    for (let o = 12; o + 8 <= d.length;) {
      const len = le(d, o + 4, 4), t = tag(o);
      if (t === 'fmt ') fmt = o + 8;
      if (t === 'fact') samples = le(d, o + 8, 4);
      if (t === 'smpl') loop = le(d, o + 8 + 28, 4) > 0;
      if (t === 'data') break;
      o += 8 + len + (len & 1);
    }
    if (fmt < 0 || le(d, fmt, 2) !== 0xfffe || AT9_GUID.some((v, i) => d[fmt + 24 + i] !== v)) throw new Error('This is not an ATRAC9 (.at9) file.');
    const rate = le(d, fmt + 4, 4), channels = le(d, fmt + 2, 2), bytesPerSec = le(d, fmt + 8, 4);
    return { rate, channels, kbps: Math.round((bytesPerSec * 8) / 1000), seconds: samples && rate ? samples / rate : 0, loop };
  }

  return { crc32, zip, deflate, palette, indexed, pngIndexed, pngInfo, ICONS, parseXml, buildXml, bootSplash, SPLASH_W, SPLASH_H, SPLASH_SIZE, at9Info, concat };
});
