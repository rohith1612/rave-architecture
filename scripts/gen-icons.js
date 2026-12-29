// Keep both installations self-contained; ship only the icons the UIs use.
const fs = require('node:fs');
const path = require('node:path');
const source = path.resolve(__dirname, '../node_modules/lucide-static');
const names = `arrow-left arrow-right arrow-up-right badge-check check chevron-down chevron-left
  chevron-right circle-help circle-check clock-3 coffee copy fingerprint headphones heart
  lock-keyhole lock-keyhole-open maximize-2 minus pencil-line plus refresh-cw scan-line
  search shield-check shopping-bag star thumbs-up trash-2 triangle-alert truck watch x
  workflow messages-square settings-2 network file-check-2 eye layout-dashboard`.trim().split(/\s+/);
const symbols = names.map(name => {
  const svg = fs.readFileSync(path.join(source, `icons/${name}.svg`), 'utf8');
  return `<symbol id="${name}" viewBox="0 0 24 24">${svg.split(/<svg[^>]+>/)[1].split('</svg>')[0]}</symbol>`;
});
for (const dir of ['dashboard', 'extension']) {
  const target = path.resolve(__dirname, '..', dir, 'assets');
  fs.writeFileSync(path.join(target, 'icons.svg'), `<svg xmlns="http://www.w3.org/2000/svg">${symbols.join('\n')}</svg>`);
  fs.copyFileSync(path.join(source, 'LICENSE'), path.join(target, 'lucide-license.txt'));
}
