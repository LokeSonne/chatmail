// Fills {{name}} holes in a template with wave paths (the Coast wave from the brand canvas).
import { readFileSync, writeFileSync } from 'node:fs';

const r = (n) => Math.round(n * 10) / 10;
function wave(c, a, p, L, W, H) {
  let x = p - L;
  let d = `M${r(x)} ${H} V${r(c + a)}`;
  while (x < W + L) {
    d += ` C${r(x + L / 4)} ${r(c + a)} ${r(x + L / 4)} ${r(c - a)} ${r(x + L / 2)} ${r(c - a)}`;
    d += ` C${r(x + (3 * L) / 4)} ${r(c - a)} ${r(x + (3 * L) / 4)} ${r(c + a)} ${r(x + L)} ${r(c + a)}`;
    x += L;
  }
  return d + ` V${H} Z`;
}

const hero = (c, p) => wave(c, 34, p, 520, 1440, 420);
const mark = (c, p) => wave(c, 8, p, 64, 120, 120);
const band = (c, p) => wave(c, 18, p, 360, 1440, 120);

const vals = {
  h1: hero(120, 0), h2: hero(180, -260), h3: hero(240, -130),
  h4: hero(300, -390), h5: hero(350, -40),
  m1: mark(66, 0), m2: mark(82, -32), m3: mark(98, -16),
  b1: band(40, 0), b2: band(66, -180), b3: band(92, -90),
};

const [, , src, out] = process.argv;
const html = readFileSync(src, 'utf8').replace(/\{\{(\w+)\}\}/g, (_, k) => {
  if (!(k in vals)) throw new Error(`unknown hole ${k}`);
  return vals[k];
});
writeFileSync(out, html);
