// Independent live JS engine reference. Exact existing ordinary wrapper;
// same assigned input fence. No fixture-controlled code or network.
const width = 14, values = 0x110000, records = Buffer.alloc(width * values);
const ordinary = text => text.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
const assigned = text => text.length <= 1024 && Buffer.byteLength(text, 'utf8') <= 1024
  && !!text.trim() && !/[\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}]/u.test(text);
for (let cp = 0; cp < values; cp++) {
  const s = String.fromCodePoint(cp), at = cp * width;
  for (const [i, text] of [s, 'A' + s + 'Z'].entries()) {
    const slug = ordinary(text), off = at + i * 6;
    if (slug.length > 4 || !/^[a-z0-9-]*$/.test(slug)) throw Error('Unexpected short-output shape');
    records[off] = slug.length;
    records.write(slug, off + 1, slug.length, 'ascii');
    records[off + 5] = assigned(text) ? 1 : 0;
  }
  records[at + 12] = /^\s$/u.test(s) ? 1 : 0;
  records[at + 13] = /^[\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}]$/u.test(s) ? 1 : 0;
}
process.stdout.write(JSON.stringify({ unicode: process.versions.unicode, node: process.version, values }) + '\n');
process.stdout.write(records);
