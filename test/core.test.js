// node test/core.test.js "D:/PSVITA/PSVITA MEMORY STICK/customtheme" [outDir]
const fs = require('fs'), path = require('path');
const V = require('../src/core.js');
const dir = process.argv[2], out = process.argv[3];
let fails = 0; const ok = (c, m) => { if (!c) { fails++; console.log('  FAIL', m); } };
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

(async () => {
  for (const t of fs.readdirSync(dir).sort()) {
    const folder = path.join(dir, t), files = new Map(fs.readdirSync(folder).map((f) => [f.toLowerCase(), f]));
    const m = V.parseXml(fs.readFileSync(path.join(folder, 'theme.xml'), 'utf8'));
    const again = V.parseXml(V.buildXml(m));
    ok(same(m, again), t + ': theme.xml round trip changed something');
    const refs = [m.lock.image, m.bar.noNotice, m.bar.newNotice, m.previews.home, m.previews.lock, m.previews.package, m.basePage, m.curPage, m.bgm, ...m.pages.flatMap((p) => [p.image, p.thumb]), ...Object.values(m.icons)].filter(Boolean);
    const missing = refs.filter((r) => !files.has(r.toLowerCase()));
    let at9 = '';
    if (m.bgm && files.has(m.bgm.toLowerCase())) { const i = V.at9Info(new Uint8Array(fs.readFileSync(path.join(folder, files.get(m.bgm.toLowerCase()))))); at9 = `${i.rate}Hz ${i.channels}ch ${i.kbps}kbps ${i.seconds.toFixed(0)}s loop=${i.loop}`; }
    console.log(t.padEnd(8), JSON.stringify(m.title.default).padEnd(30), 'pages', m.pages.length, 'icons', Object.keys(m.icons).length, 'missing files', missing.length ? missing.join(',') : 0, at9);
  }
  // palette PNG: exact for few colours, close for photos
  const w = 96, h = 64, few = new Uint8ClampedArray(w * h * 4), photo = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < w * h; i++) {
    few.set([i % 7 * 30, 100, 200, i % 3 ? 255 : 0], i * 4);
    photo.set([(i % w) * 2.6, Math.floor(i / w) * 4, 128 + Math.sin(i) * 60, 255], i * 4);
  }
  const p1 = await V.pngIndexed(few, w, h), p2 = await V.pngIndexed(photo, w, h, { dither: true });
  ok(V.pngInfo(p1).type === 3 && V.pngInfo(p1).w === w, 'png header');
  if (out) { fs.writeFileSync(path.join(out, 'few.png'), p1); fs.writeFileSync(path.join(out, 'photo.png'), p2); fs.writeFileSync(path.join(out, 'few.raw'), few); fs.writeFileSync(path.join(out, 'photo.raw'), photo); }
  // xml escaping and languages
  const m = V.parseXml(fs.readFileSync(path.join(dir, fs.readdirSync(dir)[0], 'theme.xml'), 'utf8'));
  m.title = { default: 'A & B <Ночь> 夜', langs: { ja: '夜のテーマ', ru: 'Ночь' } };
  ok(same(V.parseXml(V.buildXml(m)).title, m.title), 'escaping / languages');
  const splash = V.bootSplash(new Uint8ClampedArray(V.SPLASH_SIZE).fill(7));
  ok(splash.length === 0x1fe000 && splash[3] === 255 && splash[0] === 7, 'boot splash size');
  for (const bad of ['', '<x/>', 'garbage']) { let e = 0; try { V.parseXml(bad); } catch (x) { e = 1; } ok(e, 'bad xml accepted'); }
  for (const bad of [new Uint8Array(0), new Uint8Array(200)]) { let e = 0; try { V.at9Info(bad); } catch (x) { e = 1; } ok(e, 'bad at9 accepted'); }
  console.log(fails ? fails + ' FAILED' : 'ALL PASSED'); process.exitCode = fails ? 1 : 0;
})();
