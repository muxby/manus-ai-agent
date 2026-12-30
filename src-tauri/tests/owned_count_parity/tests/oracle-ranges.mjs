// Test-only fixed ECMAScript cross-check. No inputs, files, URLs or modules.
function ranges(re) {
  const out = [];
  for (let cp = 0; cp <= 0x10ffff; cp++) {
    if (!re.test(String.fromCodePoint(cp))) continue;
    const prev = out[out.length - 1];
    if (prev && prev[1] + 1 === cp) prev[1] = cp;
    else out.push([cp, cp]);
  }
  return out;
}
process.stdout.write(JSON.stringify({
  unicode: process.versions.unicode,
  separator: ranges(/^\s$/u),
  forbidden: ranges(/^[\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}]$/u),
}));
