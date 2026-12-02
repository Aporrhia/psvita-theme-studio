// Packs src/ into one double-clickable file: node build.js
const fs = require('fs'), path = require('path');
const src = (f) => fs.readFileSync(path.join(__dirname, 'src', f), 'utf8');
const html = src('index.html')
  .replace('<link rel="stylesheet" href="style.css">', () => '<style>\n' + src('style.css') + '</style>')
  .replace(/<script src="(\w+\.js)"><\/script>/g, (_, f) => '<script>\n' + src(f) + '</script>');
fs.writeFileSync(path.join(__dirname, 'Vita Theme Studio.html'), html);
console.log('Vita Theme Studio.html', html.length, 'bytes');
