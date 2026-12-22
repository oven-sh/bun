const view = new Uint8Array(3);
function wide0(p3, p5, p9) {
  let v0,
    v2 = "";
  for (let i1 = 0; i1 < 3; i1++) {
    for (let i2 = 0; i2 < 4; i2++) {
      try {
        v0 = view.length;
        if (v2 < v2) throw p3;
        globalThis.v1 = +(p9 ? p5[0] | 0 : 1);
        p3 = ("" + i2 * 37).slice(0, 8);
      } catch {
        v0 = -v0;
        continue;
      }
    }
    v2 = v2 + v0;
  }
  return v2 + "|" + v0 + "|" + p3;
}
console.log(wide0(JSON.parse('"0"'), [4, 7], 255));
