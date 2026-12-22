// rows as arrays, as typed arrays, flat; in-place transposes, determinants, convolution
"use strict";
function zeros(r, c, Type) {
  var m = new Array(r);
  for (var i = 0; i < r; i++) {
    m[i] = Type ? new Type(c) : [];
    for (var j = 0; j < c; j++) m[i][j] = 0;
  }
  return m;
}
function multiply(a, b, Type) {
  var r = a.length,
    c = b[0].length,
    n = b.length,
    out = zeros(r, c, Type);
  for (var i = 0; i < r; i++)
    for (var j = 0; j < c; j++) {
      var s = 0;
      for (var k = 0; k < n; k++) s += a[i][k] * b[k][j];
      out[i][j] = s;
    }
  return out;
}
function transpose(m) {
  var n = m.length;
  for (var i = 0; i < n; i++)
    for (var j = i + 1; j < n; j++) {
      var t = m[i][j];
      m[i][j] = m[j][i];
      m[j][i] = t;
    }
  return m;
}
function determinant(m) {
  var a = m.map(function (r) {
      return Array.prototype.slice.call(r);
    }),
    n = a.length,
    d = 1;
  for (var i = 0; i < n; i++) {
    var p = i;
    for (var k = i + 1; k < n; k++) if (Math.abs(a[k][i]) > Math.abs(a[p][i])) p = k;
    if (a[p][i] === 0) return 0;
    if (p !== i) {
      var t = a[p];
      a[p] = a[i];
      a[i] = t;
      d = -d;
    }
    d *= a[i][i];
    for (k = i + 1; k < n; k++) {
      var f = a[k][i] / a[i][i];
      for (var j = i; j < n; j++) a[k][j] -= f * a[i][j];
    }
  }
  return d;
}
function convolve(img, w, h, kernel) {
  var out = new img.constructor(img.length),
    s = Math.sqrt(kernel.length) | 0,
    o = s >> 1;
  for (var y = 0; y < h; y++)
    for (var x = 0; x < w; x++) {
      var v = 0;
      for (var i = 0; i < s; i++)
        for (var j = 0; j < s; j++) {
          var yy = y + i - o,
            xx = x + j - o;
          if (yy >= 0 && yy < h && xx >= 0 && xx < w) v += img[yy * w + xx] * kernel[i * s + j];
        }
      out[y * w + x] = v;
    }
  return out;
}
function spiral(m) {
  var out = [],
    t = 0,
    b = m.length - 1,
    l = 0,
    r = m[0].length - 1,
    i;
  while (t <= b && l <= r) {
    for (i = l; i <= r; i++) out.push(m[t][i]);
    t++;
    for (i = t; i <= b; i++) out.push(m[i][r]);
    r--;
    if (t <= b) {
      for (i = r; i >= l; i--) out.push(m[b][i]);
      b--;
    }
    if (l <= r) {
      for (i = b; i >= t; i--) out.push(m[i][l]);
      l++;
    }
  }
  return out;
}
function checksum(m) {
  var s = 0;
  for (var i = 0; i < m.length; i++) for (var j = 0; j < (m[i].length || 0); j++) s = (s * 31 + m[i][j]) % 1000003;
  return s;
}
module.exports = {
  zeros: zeros,
  multiply: multiply,
  transpose: transpose,
  determinant: determinant,
  convolve: convolve,
  spiral: spiral,
  checksum: checksum,
};
