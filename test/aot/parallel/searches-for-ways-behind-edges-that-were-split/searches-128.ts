class Box {
  v = 0;
}
const sink = new Box();
function make(n: number): Box {
  let w = 0;
  for (let i = 0; i < 2; i++) w = (w + i) | 0;
  const b = new Box();
  b.v = (n + w) | 0;
  return b;
}
function side(n: number): number {
  let w = 0;
  for (let i = 0; i < 2; i++) w = (w + i) | 0;
  return (Math.imul(n, 3) + w) | 0;
}
function run(c: number, k: number): number {
  let w = 0;
  for (let i = 0; i < 2; i++) w = (w + i) | 0;
  const m0 = (k + 901) | 0,
    m1 = (k + 902) | 0,
    m2 = (k + 903) | 0,
    m3 = (k + 904) | 0,
    m4 = (k + 905) | 0,
    m5 = (k + 906) | 0;
  const keep1 = make(k),
    keep2 = make(k + 1);
  let x: Box | null = (c & 1) !== 0 ? keep1 : make(k + 2);
  let t = (x.v + w) | 0;
  x = null;
  t = (t + side(t)) | 0;
  if ((c & 2) !== 0) sink.v = (sink.v + keep1.v) | 0;
  const a0 = (k + 1) | 0,
    b0 = (k + 2) | 0;
  if ((c & 4) !== 0) sink.v = (side(0) + b0 + a0) | 0;
  t = (t ^ a0 ^ b0) | 0;
  const a1 = (k + 3) | 0,
    b1 = (k + 4) | 0;
  if ((c & 8) !== 0) sink.v = (side(1) + b1 + a1) | 0;
  t = (t ^ a1 ^ b1) | 0;
  const a2 = (k + 5) | 0,
    b2 = (k + 6) | 0;
  if ((c & 16) !== 0) sink.v = (side(2) + b2 + a2) | 0;
  t = (t ^ a2 ^ b2) | 0;
  const a3 = (k + 7) | 0,
    b3 = (k + 8) | 0;
  if ((c & 32) !== 0) sink.v = (side(3) + b3 + a3) | 0;
  t = (t ^ a3 ^ b3) | 0;
  const a4 = (k + 9) | 0,
    b4 = (k + 10) | 0;
  if ((c & 64) !== 0) sink.v = (side(4) + b4 + a4) | 0;
  t = (t ^ a4 ^ b4) | 0;
  const a5 = (k + 11) | 0,
    b5 = (k + 12) | 0;
  if ((c & 128) !== 0) sink.v = (side(5) + b5 + a5) | 0;
  t = (t ^ a5 ^ b5) | 0;
  const a6 = (k + 13) | 0,
    b6 = (k + 14) | 0;
  if ((c & 256) !== 0) sink.v = (side(6) + b6 + a6) | 0;
  t = (t ^ a6 ^ b6) | 0;
  const a7 = (k + 15) | 0,
    b7 = (k + 16) | 0;
  if ((c & 512) !== 0) sink.v = (side(7) + b7 + a7) | 0;
  t = (t ^ a7 ^ b7) | 0;
  const a8 = (k + 17) | 0,
    b8 = (k + 18) | 0;
  if ((c & 1024) !== 0) sink.v = (side(8) + b8 + a8) | 0;
  t = (t ^ a8 ^ b8) | 0;
  const a9 = (k + 19) | 0,
    b9 = (k + 20) | 0;
  if ((c & 2048) !== 0) sink.v = (side(9) + b9 + a9) | 0;
  t = (t ^ a9 ^ b9) | 0;
  const a10 = (k + 21) | 0,
    b10 = (k + 22) | 0;
  if ((c & 4096) !== 0) sink.v = (side(10) + b10 + a10) | 0;
  t = (t ^ a10 ^ b10) | 0;
  const a11 = (k + 23) | 0,
    b11 = (k + 24) | 0;
  if ((c & 8192) !== 0) sink.v = (side(11) + b11 + a11) | 0;
  t = (t ^ a11 ^ b11) | 0;
  const a12 = (k + 25) | 0,
    b12 = (k + 26) | 0;
  if ((c & 4) !== 0) sink.v = (side(12) + b12 + a12) | 0;
  t = (t ^ a12 ^ b12) | 0;
  const a13 = (k + 27) | 0,
    b13 = (k + 28) | 0;
  if ((c & 8) !== 0) sink.v = (side(13) + b13 + a13) | 0;
  t = (t ^ a13 ^ b13) | 0;
  const a14 = (k + 29) | 0,
    b14 = (k + 30) | 0;
  if ((c & 16) !== 0) sink.v = (side(14) + b14 + a14) | 0;
  t = (t ^ a14 ^ b14) | 0;
  const a15 = (k + 31) | 0,
    b15 = (k + 32) | 0;
  if ((c & 32) !== 0) sink.v = (side(15) + b15 + a15) | 0;
  t = (t ^ a15 ^ b15) | 0;
  const a16 = (k + 33) | 0,
    b16 = (k + 34) | 0;
  if ((c & 64) !== 0) sink.v = (side(16) + b16 + a16) | 0;
  t = (t ^ a16 ^ b16) | 0;
  const a17 = (k + 35) | 0,
    b17 = (k + 36) | 0;
  if ((c & 128) !== 0) sink.v = (side(17) + b17 + a17) | 0;
  t = (t ^ a17 ^ b17) | 0;
  const a18 = (k + 37) | 0,
    b18 = (k + 38) | 0;
  if ((c & 256) !== 0) sink.v = (side(18) + b18 + a18) | 0;
  t = (t ^ a18 ^ b18) | 0;
  const a19 = (k + 39) | 0,
    b19 = (k + 40) | 0;
  if ((c & 512) !== 0) sink.v = (side(19) + b19 + a19) | 0;
  t = (t ^ a19 ^ b19) | 0;
  const a20 = (k + 41) | 0,
    b20 = (k + 42) | 0;
  if ((c & 1024) !== 0) sink.v = (side(20) + b20 + a20) | 0;
  t = (t ^ a20 ^ b20) | 0;
  const a21 = (k + 43) | 0,
    b21 = (k + 44) | 0;
  if ((c & 2048) !== 0) sink.v = (side(21) + b21 + a21) | 0;
  t = (t ^ a21 ^ b21) | 0;
  const a22 = (k + 45) | 0,
    b22 = (k + 46) | 0;
  if ((c & 4096) !== 0) sink.v = (side(22) + b22 + a22) | 0;
  t = (t ^ a22 ^ b22) | 0;
  const a23 = (k + 47) | 0,
    b23 = (k + 48) | 0;
  if ((c & 8192) !== 0) sink.v = (side(23) + b23 + a23) | 0;
  t = (t ^ a23 ^ b23) | 0;
  const a24 = (k + 49) | 0,
    b24 = (k + 50) | 0;
  if ((c & 4) !== 0) sink.v = (side(24) + b24 + a24) | 0;
  t = (t ^ a24 ^ b24) | 0;
  const a25 = (k + 51) | 0,
    b25 = (k + 52) | 0;
  if ((c & 8) !== 0) sink.v = (side(25) + b25 + a25) | 0;
  t = (t ^ a25 ^ b25) | 0;
  const a26 = (k + 53) | 0,
    b26 = (k + 54) | 0;
  if ((c & 16) !== 0) sink.v = (side(26) + b26 + a26) | 0;
  t = (t ^ a26 ^ b26) | 0;
  const a27 = (k + 55) | 0,
    b27 = (k + 56) | 0;
  if ((c & 32) !== 0) sink.v = (side(27) + b27 + a27) | 0;
  t = (t ^ a27 ^ b27) | 0;
  const a28 = (k + 57) | 0,
    b28 = (k + 58) | 0;
  if ((c & 64) !== 0) sink.v = (side(28) + b28 + a28) | 0;
  t = (t ^ a28 ^ b28) | 0;
  const a29 = (k + 59) | 0,
    b29 = (k + 60) | 0;
  if ((c & 128) !== 0) sink.v = (side(29) + b29 + a29) | 0;
  t = (t ^ a29 ^ b29) | 0;
  const a30 = (k + 61) | 0,
    b30 = (k + 62) | 0;
  if ((c & 256) !== 0) sink.v = (side(30) + b30 + a30) | 0;
  t = (t ^ a30 ^ b30) | 0;
  const a31 = (k + 63) | 0,
    b31 = (k + 64) | 0;
  if ((c & 512) !== 0) sink.v = (side(31) + b31 + a31) | 0;
  t = (t ^ a31 ^ b31) | 0;
  const a32 = (k + 65) | 0,
    b32 = (k + 66) | 0;
  if ((c & 1024) !== 0) sink.v = (side(32) + b32 + a32) | 0;
  t = (t ^ a32 ^ b32) | 0;
  const a33 = (k + 67) | 0,
    b33 = (k + 68) | 0;
  if ((c & 2048) !== 0) sink.v = (side(33) + b33 + a33) | 0;
  t = (t ^ a33 ^ b33) | 0;
  const a34 = (k + 69) | 0,
    b34 = (k + 70) | 0;
  if ((c & 4096) !== 0) sink.v = (side(34) + b34 + a34) | 0;
  t = (t ^ a34 ^ b34) | 0;
  const a35 = (k + 71) | 0,
    b35 = (k + 72) | 0;
  if ((c & 8192) !== 0) sink.v = (side(35) + b35 + a35) | 0;
  t = (t ^ a35 ^ b35) | 0;
  const a36 = (k + 73) | 0,
    b36 = (k + 74) | 0;
  if ((c & 4) !== 0) sink.v = (side(36) + b36 + a36) | 0;
  t = (t ^ a36 ^ b36) | 0;
  const a37 = (k + 75) | 0,
    b37 = (k + 76) | 0;
  if ((c & 8) !== 0) sink.v = (side(37) + b37 + a37) | 0;
  t = (t ^ a37 ^ b37) | 0;
  const a38 = (k + 77) | 0,
    b38 = (k + 78) | 0;
  if ((c & 16) !== 0) sink.v = (side(38) + b38 + a38) | 0;
  t = (t ^ a38 ^ b38) | 0;
  const a39 = (k + 79) | 0,
    b39 = (k + 80) | 0;
  if ((c & 32) !== 0) sink.v = (side(39) + b39 + a39) | 0;
  t = (t ^ a39 ^ b39) | 0;
  const a40 = (k + 81) | 0,
    b40 = (k + 82) | 0;
  if ((c & 64) !== 0) sink.v = (side(40) + b40 + a40) | 0;
  t = (t ^ a40 ^ b40) | 0;
  const a41 = (k + 83) | 0,
    b41 = (k + 84) | 0;
  if ((c & 128) !== 0) sink.v = (side(41) + b41 + a41) | 0;
  t = (t ^ a41 ^ b41) | 0;
  const a42 = (k + 85) | 0,
    b42 = (k + 86) | 0;
  if ((c & 256) !== 0) sink.v = (side(42) + b42 + a42) | 0;
  t = (t ^ a42 ^ b42) | 0;
  const a43 = (k + 87) | 0,
    b43 = (k + 88) | 0;
  if ((c & 512) !== 0) sink.v = (side(43) + b43 + a43) | 0;
  t = (t ^ a43 ^ b43) | 0;
  const a44 = (k + 89) | 0,
    b44 = (k + 90) | 0;
  if ((c & 1024) !== 0) sink.v = (side(44) + b44 + a44) | 0;
  t = (t ^ a44 ^ b44) | 0;
  const a45 = (k + 91) | 0,
    b45 = (k + 92) | 0;
  if ((c & 2048) !== 0) sink.v = (side(45) + b45 + a45) | 0;
  t = (t ^ a45 ^ b45) | 0;
  const a46 = (k + 93) | 0,
    b46 = (k + 94) | 0;
  if ((c & 4096) !== 0) sink.v = (side(46) + b46 + a46) | 0;
  t = (t ^ a46 ^ b46) | 0;
  const a47 = (k + 95) | 0,
    b47 = (k + 96) | 0;
  if ((c & 8192) !== 0) sink.v = (side(47) + b47 + a47) | 0;
  t = (t ^ a47 ^ b47) | 0;
  const a48 = (k + 97) | 0,
    b48 = (k + 98) | 0;
  if ((c & 4) !== 0) sink.v = (side(48) + b48 + a48) | 0;
  t = (t ^ a48 ^ b48) | 0;
  const a49 = (k + 99) | 0,
    b49 = (k + 100) | 0;
  if ((c & 8) !== 0) sink.v = (side(49) + b49 + a49) | 0;
  t = (t ^ a49 ^ b49) | 0;
  const a50 = (k + 101) | 0,
    b50 = (k + 102) | 0;
  if ((c & 16) !== 0) sink.v = (side(50) + b50 + a50) | 0;
  t = (t ^ a50 ^ b50) | 0;
  const a51 = (k + 103) | 0,
    b51 = (k + 104) | 0;
  if ((c & 32) !== 0) sink.v = (side(51) + b51 + a51) | 0;
  t = (t ^ a51 ^ b51) | 0;
  const a52 = (k + 105) | 0,
    b52 = (k + 106) | 0;
  if ((c & 64) !== 0) sink.v = (side(52) + b52 + a52) | 0;
  t = (t ^ a52 ^ b52) | 0;
  const a53 = (k + 107) | 0,
    b53 = (k + 108) | 0;
  if ((c & 128) !== 0) sink.v = (side(53) + b53 + a53) | 0;
  t = (t ^ a53 ^ b53) | 0;
  const a54 = (k + 109) | 0,
    b54 = (k + 110) | 0;
  if ((c & 256) !== 0) sink.v = (side(54) + b54 + a54) | 0;
  t = (t ^ a54 ^ b54) | 0;
  const a55 = (k + 111) | 0,
    b55 = (k + 112) | 0;
  if ((c & 512) !== 0) sink.v = (side(55) + b55 + a55) | 0;
  t = (t ^ a55 ^ b55) | 0;
  const a56 = (k + 113) | 0,
    b56 = (k + 114) | 0;
  if ((c & 1024) !== 0) sink.v = (side(56) + b56 + a56) | 0;
  t = (t ^ a56 ^ b56) | 0;
  const a57 = (k + 115) | 0,
    b57 = (k + 116) | 0;
  if ((c & 2048) !== 0) sink.v = (side(57) + b57 + a57) | 0;
  t = (t ^ a57 ^ b57) | 0;
  const a58 = (k + 117) | 0,
    b58 = (k + 118) | 0;
  if ((c & 4096) !== 0) sink.v = (side(58) + b58 + a58) | 0;
  t = (t ^ a58 ^ b58) | 0;
  const a59 = (k + 119) | 0,
    b59 = (k + 120) | 0;
  if ((c & 8192) !== 0) sink.v = (side(59) + b59 + a59) | 0;
  t = (t ^ a59 ^ b59) | 0;
  const a60 = (k + 121) | 0,
    b60 = (k + 122) | 0;
  if ((c & 4) !== 0) sink.v = (side(60) + b60 + a60) | 0;
  t = (t ^ a60 ^ b60) | 0;
  const a61 = (k + 123) | 0,
    b61 = (k + 124) | 0;
  if ((c & 8) !== 0) sink.v = (side(61) + b61 + a61) | 0;
  t = (t ^ a61 ^ b61) | 0;
  const a62 = (k + 125) | 0,
    b62 = (k + 126) | 0;
  if ((c & 16) !== 0) sink.v = (side(62) + b62 + a62) | 0;
  t = (t ^ a62 ^ b62) | 0;
  const a63 = (k + 127) | 0,
    b63 = (k + 128) | 0;
  if ((c & 32) !== 0) sink.v = (side(63) + b63 + a63) | 0;
  t = (t ^ a63 ^ b63) | 0;
  const a64 = (k + 129) | 0,
    b64 = (k + 130) | 0;
  if ((c & 64) !== 0) sink.v = (side(64) + b64 + a64) | 0;
  t = (t ^ a64 ^ b64) | 0;
  const a65 = (k + 131) | 0,
    b65 = (k + 132) | 0;
  if ((c & 128) !== 0) sink.v = (side(65) + b65 + a65) | 0;
  t = (t ^ a65 ^ b65) | 0;
  const a66 = (k + 133) | 0,
    b66 = (k + 134) | 0;
  if ((c & 256) !== 0) sink.v = (side(66) + b66 + a66) | 0;
  t = (t ^ a66 ^ b66) | 0;
  const a67 = (k + 135) | 0,
    b67 = (k + 136) | 0;
  if ((c & 512) !== 0) sink.v = (side(67) + b67 + a67) | 0;
  t = (t ^ a67 ^ b67) | 0;
  const a68 = (k + 137) | 0,
    b68 = (k + 138) | 0;
  if ((c & 1024) !== 0) sink.v = (side(68) + b68 + a68) | 0;
  t = (t ^ a68 ^ b68) | 0;
  const a69 = (k + 139) | 0,
    b69 = (k + 140) | 0;
  if ((c & 2048) !== 0) sink.v = (side(69) + b69 + a69) | 0;
  t = (t ^ a69 ^ b69) | 0;
  const a70 = (k + 141) | 0,
    b70 = (k + 142) | 0;
  if ((c & 4096) !== 0) sink.v = (side(70) + b70 + a70) | 0;
  t = (t ^ a70 ^ b70) | 0;
  const a71 = (k + 143) | 0,
    b71 = (k + 144) | 0;
  if ((c & 8192) !== 0) sink.v = (side(71) + b71 + a71) | 0;
  t = (t ^ a71 ^ b71) | 0;
  const a72 = (k + 145) | 0,
    b72 = (k + 146) | 0;
  if ((c & 4) !== 0) sink.v = (side(72) + b72 + a72) | 0;
  t = (t ^ a72 ^ b72) | 0;
  const a73 = (k + 147) | 0,
    b73 = (k + 148) | 0;
  if ((c & 8) !== 0) sink.v = (side(73) + b73 + a73) | 0;
  t = (t ^ a73 ^ b73) | 0;
  const a74 = (k + 149) | 0,
    b74 = (k + 150) | 0;
  if ((c & 16) !== 0) sink.v = (side(74) + b74 + a74) | 0;
  t = (t ^ a74 ^ b74) | 0;
  const a75 = (k + 151) | 0,
    b75 = (k + 152) | 0;
  if ((c & 32) !== 0) sink.v = (side(75) + b75 + a75) | 0;
  t = (t ^ a75 ^ b75) | 0;
  const a76 = (k + 153) | 0,
    b76 = (k + 154) | 0;
  if ((c & 64) !== 0) sink.v = (side(76) + b76 + a76) | 0;
  t = (t ^ a76 ^ b76) | 0;
  const a77 = (k + 155) | 0,
    b77 = (k + 156) | 0;
  if ((c & 128) !== 0) sink.v = (side(77) + b77 + a77) | 0;
  t = (t ^ a77 ^ b77) | 0;
  const a78 = (k + 157) | 0,
    b78 = (k + 158) | 0;
  if ((c & 256) !== 0) sink.v = (side(78) + b78 + a78) | 0;
  t = (t ^ a78 ^ b78) | 0;
  const a79 = (k + 159) | 0,
    b79 = (k + 160) | 0;
  if ((c & 512) !== 0) sink.v = (side(79) + b79 + a79) | 0;
  t = (t ^ a79 ^ b79) | 0;
  const a80 = (k + 161) | 0,
    b80 = (k + 162) | 0;
  if ((c & 1024) !== 0) sink.v = (side(80) + b80 + a80) | 0;
  t = (t ^ a80 ^ b80) | 0;
  const a81 = (k + 163) | 0,
    b81 = (k + 164) | 0;
  if ((c & 2048) !== 0) sink.v = (side(81) + b81 + a81) | 0;
  t = (t ^ a81 ^ b81) | 0;
  const a82 = (k + 165) | 0,
    b82 = (k + 166) | 0;
  if ((c & 4096) !== 0) sink.v = (side(82) + b82 + a82) | 0;
  t = (t ^ a82 ^ b82) | 0;
  const a83 = (k + 167) | 0,
    b83 = (k + 168) | 0;
  if ((c & 8192) !== 0) sink.v = (side(83) + b83 + a83) | 0;
  t = (t ^ a83 ^ b83) | 0;
  const a84 = (k + 169) | 0,
    b84 = (k + 170) | 0;
  if ((c & 4) !== 0) sink.v = (side(84) + b84 + a84) | 0;
  t = (t ^ a84 ^ b84) | 0;
  const a85 = (k + 171) | 0,
    b85 = (k + 172) | 0;
  if ((c & 8) !== 0) sink.v = (side(85) + b85 + a85) | 0;
  t = (t ^ a85 ^ b85) | 0;
  const a86 = (k + 173) | 0,
    b86 = (k + 174) | 0;
  if ((c & 16) !== 0) sink.v = (side(86) + b86 + a86) | 0;
  t = (t ^ a86 ^ b86) | 0;
  const a87 = (k + 175) | 0,
    b87 = (k + 176) | 0;
  if ((c & 32) !== 0) sink.v = (side(87) + b87 + a87) | 0;
  t = (t ^ a87 ^ b87) | 0;
  const a88 = (k + 177) | 0,
    b88 = (k + 178) | 0;
  if ((c & 64) !== 0) sink.v = (side(88) + b88 + a88) | 0;
  t = (t ^ a88 ^ b88) | 0;
  const a89 = (k + 179) | 0,
    b89 = (k + 180) | 0;
  if ((c & 128) !== 0) sink.v = (side(89) + b89 + a89) | 0;
  t = (t ^ a89 ^ b89) | 0;
  const a90 = (k + 181) | 0,
    b90 = (k + 182) | 0;
  if ((c & 256) !== 0) sink.v = (side(90) + b90 + a90) | 0;
  t = (t ^ a90 ^ b90) | 0;
  const a91 = (k + 183) | 0,
    b91 = (k + 184) | 0;
  if ((c & 512) !== 0) sink.v = (side(91) + b91 + a91) | 0;
  t = (t ^ a91 ^ b91) | 0;
  const a92 = (k + 185) | 0,
    b92 = (k + 186) | 0;
  if ((c & 1024) !== 0) sink.v = (side(92) + b92 + a92) | 0;
  t = (t ^ a92 ^ b92) | 0;
  const a93 = (k + 187) | 0,
    b93 = (k + 188) | 0;
  if ((c & 2048) !== 0) sink.v = (side(93) + b93 + a93) | 0;
  t = (t ^ a93 ^ b93) | 0;
  const a94 = (k + 189) | 0,
    b94 = (k + 190) | 0;
  if ((c & 4096) !== 0) sink.v = (side(94) + b94 + a94) | 0;
  t = (t ^ a94 ^ b94) | 0;
  const a95 = (k + 191) | 0,
    b95 = (k + 192) | 0;
  if ((c & 8192) !== 0) sink.v = (side(95) + b95 + a95) | 0;
  t = (t ^ a95 ^ b95) | 0;
  const a96 = (k + 193) | 0,
    b96 = (k + 194) | 0;
  if ((c & 4) !== 0) sink.v = (side(96) + b96 + a96) | 0;
  t = (t ^ a96 ^ b96) | 0;
  const a97 = (k + 195) | 0,
    b97 = (k + 196) | 0;
  if ((c & 8) !== 0) sink.v = (side(97) + b97 + a97) | 0;
  t = (t ^ a97 ^ b97) | 0;
  const a98 = (k + 197) | 0,
    b98 = (k + 198) | 0;
  if ((c & 16) !== 0) sink.v = (side(98) + b98 + a98) | 0;
  t = (t ^ a98 ^ b98) | 0;
  const a99 = (k + 199) | 0,
    b99 = (k + 200) | 0;
  if ((c & 32) !== 0) sink.v = (side(99) + b99 + a99) | 0;
  t = (t ^ a99 ^ b99) | 0;
  const a100 = (k + 201) | 0,
    b100 = (k + 202) | 0;
  if ((c & 64) !== 0) sink.v = (side(100) + b100 + a100) | 0;
  t = (t ^ a100 ^ b100) | 0;
  const a101 = (k + 203) | 0,
    b101 = (k + 204) | 0;
  if ((c & 128) !== 0) sink.v = (side(101) + b101 + a101) | 0;
  t = (t ^ a101 ^ b101) | 0;
  const a102 = (k + 205) | 0,
    b102 = (k + 206) | 0;
  if ((c & 256) !== 0) sink.v = (side(102) + b102 + a102) | 0;
  t = (t ^ a102 ^ b102) | 0;
  const a103 = (k + 207) | 0,
    b103 = (k + 208) | 0;
  if ((c & 512) !== 0) sink.v = (side(103) + b103 + a103) | 0;
  t = (t ^ a103 ^ b103) | 0;
  const a104 = (k + 209) | 0,
    b104 = (k + 210) | 0;
  if ((c & 1024) !== 0) sink.v = (side(104) + b104 + a104) | 0;
  t = (t ^ a104 ^ b104) | 0;
  const a105 = (k + 211) | 0,
    b105 = (k + 212) | 0;
  if ((c & 2048) !== 0) sink.v = (side(105) + b105 + a105) | 0;
  t = (t ^ a105 ^ b105) | 0;
  const a106 = (k + 213) | 0,
    b106 = (k + 214) | 0;
  if ((c & 4096) !== 0) sink.v = (side(106) + b106 + a106) | 0;
  t = (t ^ a106 ^ b106) | 0;
  const a107 = (k + 215) | 0,
    b107 = (k + 216) | 0;
  if ((c & 8192) !== 0) sink.v = (side(107) + b107 + a107) | 0;
  t = (t ^ a107 ^ b107) | 0;
  const a108 = (k + 217) | 0,
    b108 = (k + 218) | 0;
  if ((c & 4) !== 0) sink.v = (side(108) + b108 + a108) | 0;
  t = (t ^ a108 ^ b108) | 0;
  const a109 = (k + 219) | 0,
    b109 = (k + 220) | 0;
  if ((c & 8) !== 0) sink.v = (side(109) + b109 + a109) | 0;
  t = (t ^ a109 ^ b109) | 0;
  const a110 = (k + 221) | 0,
    b110 = (k + 222) | 0;
  if ((c & 16) !== 0) sink.v = (side(110) + b110 + a110) | 0;
  t = (t ^ a110 ^ b110) | 0;
  const a111 = (k + 223) | 0,
    b111 = (k + 224) | 0;
  if ((c & 32) !== 0) sink.v = (side(111) + b111 + a111) | 0;
  t = (t ^ a111 ^ b111) | 0;
  const a112 = (k + 225) | 0,
    b112 = (k + 226) | 0;
  if ((c & 64) !== 0) sink.v = (side(112) + b112 + a112) | 0;
  t = (t ^ a112 ^ b112) | 0;
  const a113 = (k + 227) | 0,
    b113 = (k + 228) | 0;
  if ((c & 128) !== 0) sink.v = (side(113) + b113 + a113) | 0;
  t = (t ^ a113 ^ b113) | 0;
  const a114 = (k + 229) | 0,
    b114 = (k + 230) | 0;
  if ((c & 256) !== 0) sink.v = (side(114) + b114 + a114) | 0;
  t = (t ^ a114 ^ b114) | 0;
  const a115 = (k + 231) | 0,
    b115 = (k + 232) | 0;
  if ((c & 512) !== 0) sink.v = (side(115) + b115 + a115) | 0;
  t = (t ^ a115 ^ b115) | 0;
  const a116 = (k + 233) | 0,
    b116 = (k + 234) | 0;
  if ((c & 1024) !== 0) sink.v = (side(116) + b116 + a116) | 0;
  t = (t ^ a116 ^ b116) | 0;
  const a117 = (k + 235) | 0,
    b117 = (k + 236) | 0;
  if ((c & 2048) !== 0) sink.v = (side(117) + b117 + a117) | 0;
  t = (t ^ a117 ^ b117) | 0;
  const a118 = (k + 237) | 0,
    b118 = (k + 238) | 0;
  if ((c & 4096) !== 0) sink.v = (side(118) + b118 + a118) | 0;
  t = (t ^ a118 ^ b118) | 0;
  const a119 = (k + 239) | 0,
    b119 = (k + 240) | 0;
  if ((c & 8192) !== 0) sink.v = (side(119) + b119 + a119) | 0;
  t = (t ^ a119 ^ b119) | 0;
  const a120 = (k + 241) | 0,
    b120 = (k + 242) | 0;
  if ((c & 4) !== 0) sink.v = (side(120) + b120 + a120) | 0;
  t = (t ^ a120 ^ b120) | 0;
  const a121 = (k + 243) | 0,
    b121 = (k + 244) | 0;
  if ((c & 8) !== 0) sink.v = (side(121) + b121 + a121) | 0;
  t = (t ^ a121 ^ b121) | 0;
  const a122 = (k + 245) | 0,
    b122 = (k + 246) | 0;
  if ((c & 16) !== 0) sink.v = (side(122) + b122 + a122) | 0;
  t = (t ^ a122 ^ b122) | 0;
  const a123 = (k + 247) | 0,
    b123 = (k + 248) | 0;
  if ((c & 32) !== 0) sink.v = (side(123) + b123 + a123) | 0;
  t = (t ^ a123 ^ b123) | 0;
  const a124 = (k + 249) | 0,
    b124 = (k + 250) | 0;
  if ((c & 64) !== 0) sink.v = (side(124) + b124 + a124) | 0;
  t = (t ^ a124 ^ b124) | 0;
  const a125 = (k + 251) | 0,
    b125 = (k + 252) | 0;
  if ((c & 128) !== 0) sink.v = (side(125) + b125 + a125) | 0;
  t = (t ^ a125 ^ b125) | 0;
  const a126 = (k + 253) | 0,
    b126 = (k + 254) | 0;
  if ((c & 256) !== 0) sink.v = (side(126) + b126 + a126) | 0;
  t = (t ^ a126 ^ b126) | 0;
  const a127 = (k + 255) | 0,
    b127 = (k + 256) | 0;
  if ((c & 512) !== 0) sink.v = (side(127) + b127 + a127) | 0;
  t = (t ^ a127 ^ b127) | 0;
  let y: Box | null = (c & 1) === 0 ? keep2 : make(k + 3);
  t = (t + y.v) | 0;
  y = null;
  if ((c & 2) !== 0) sink.v = (sink.v + keep2.v) | 0;
  return (t + m0 + m1 + m2 + m3 + m4 + m5 + sink.v) | 0;
}
let h = 0;
for (let c = 0; c < 70000; c = (c + 977) | 0) h = (Math.imul(h, 31) + run(c, c & 255)) | 0;
console.log(h);
