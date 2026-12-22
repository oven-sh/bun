// Loops that read the characters of ropes, pieces and flat strings.
const source = JSON.parse('"aabbca zz~ab é日本 {|}a longer text for ropes, aab"');
let lines = 0,
  hash = 0,
  effects = 0;
function say(line) {
  lines++;
  for (let i = 0; i < line.length; i++) hash = (hash * 31 + line.charCodeAt(i)) | 0;
  if (lines % 23 === 0) console.log(lines, hash);
}
const box = { n: 0, on: true },
  list = [];
let steps = 0;
const bump = () => {
  steps++;
};
const rope = k => {
  let s = "";
  for (let i = 0; i < k; i++) s = (i & 1 ? source.slice(i % 9, (i % 9) + 3) : "q") + s;
  return s;
};
const inputs = () => [
  source,
  source.slice(0, 7),
  source.slice(3, 9) + source.slice(0, 4),
  rope(5),
  rope(40),
  "",
  source.slice(2, 2),
  "a" + source[0],
  source.slice(16),
  rope(3) + source.slice(16, 20),
];
function plain_code_var(text, m, other) {
  let n = 0,
    out = "";
  const own = [];
  for (let i = 0; i < text.length; i++) {
    effects++;
    n = (n * 31 + text.charCodeAt(i)) | 0;
  }
  return n + " " + out.length + " " + own.length;
}
function plain_code_own(text, m, other) {
  let n = 0,
    out = "";
  const own = [];
  for (let i = 0; i < text.length; i++) {
    own.push(n);
    n = (n * 31 + text.charCodeAt(i)) | 0;
  }
  return n + " " + out.length + " " + own.length;
}
function plain_code_text(text, m, other) {
  let n = 0,
    out = "";
  const own = [];
  for (let i = 0; i < text.length; i++) {
    out += "x";
    n = (n * 31 + text.charCodeAt(i)) | 0;
  }
  return n + " " + out.length + " " + own.length;
}
function plain_index_var(text, m, other) {
  let n = 0,
    out = "";
  const own = [];
  for (let i = 0; i < text.length; i++) {
    effects++;
    n = (n * 31 + (text[i] === "a" ? 1 : 2)) | 0;
  }
  return n + " " + out.length + " " + own.length;
}
function plain_index_own(text, m, other) {
  let n = 0,
    out = "";
  const own = [];
  for (let i = 0; i < text.length; i++) {
    own.push(n);
    n = (n * 31 + (text[i] === "a" ? 1 : 2)) | 0;
  }
  return n + " " + out.length + " " + own.length;
}
function plain_index_text(text, m, other) {
  let n = 0,
    out = "";
  const own = [];
  for (let i = 0; i < text.length; i++) {
    out += "x";
    n = (n * 31 + (text[i] === "a" ? 1 : 2)) | 0;
  }
  return n + " " + out.length + " " + own.length;
}
function first_code_var(text, m, other) {
  let n = 0,
    out = "";
  const own = [];
  for (let i = 0; i < text.length; i++) {
    n = (n * 31 + text.charCodeAt(i)) | 0;
    effects++;
  }
  return n + " " + out.length + " " + own.length;
}
function first_code_own(text, m, other) {
  let n = 0,
    out = "";
  const own = [];
  for (let i = 0; i < text.length; i++) {
    n = (n * 31 + text.charCodeAt(i)) | 0;
    own.push(n);
  }
  return n + " " + out.length + " " + own.length;
}
function first_code_text(text, m, other) {
  let n = 0,
    out = "";
  const own = [];
  for (let i = 0; i < text.length; i++) {
    n = (n * 31 + text.charCodeAt(i)) | 0;
    out += "x";
  }
  return n + " " + out.length + " " + own.length;
}
function first_index_var(text, m, other) {
  let n = 0,
    out = "";
  const own = [];
  for (let i = 0; i < text.length; i++) {
    n = (n * 31 + (text[i] === "a" ? 1 : 2)) | 0;
    effects++;
  }
  return n + " " + out.length + " " + own.length;
}
function first_index_own(text, m, other) {
  let n = 0,
    out = "";
  const own = [];
  for (let i = 0; i < text.length; i++) {
    n = (n * 31 + (text[i] === "a" ? 1 : 2)) | 0;
    own.push(n);
  }
  return n + " " + out.length + " " + own.length;
}
function first_index_text(text, m, other) {
  let n = 0,
    out = "";
  const own = [];
  for (let i = 0; i < text.length; i++) {
    n = (n * 31 + (text[i] === "a" ? 1 : 2)) | 0;
    out += "x";
  }
  return n + " " + out.length + " " + own.length;
}
function branch_code_var(text, m, other) {
  let n = 0,
    out = "";
  const own = [];
  for (let i = 0; i < text.length; i++) {
    if (i >= m) n = (n * 31 + text.charCodeAt(i)) | 0;
    else {
      effects++;
    }
  }
  return n + " " + out.length + " " + own.length;
}
function branch_code_own(text, m, other) {
  let n = 0,
    out = "";
  const own = [];
  for (let i = 0; i < text.length; i++) {
    if (i >= m) n = (n * 31 + text.charCodeAt(i)) | 0;
    else {
      own.push(n);
    }
  }
  return n + " " + out.length + " " + own.length;
}
function branch_code_text(text, m, other) {
  let n = 0,
    out = "";
  const own = [];
  for (let i = 0; i < text.length; i++) {
    if (i >= m) n = (n * 31 + text.charCodeAt(i)) | 0;
    else {
      out += "x";
    }
  }
  return n + " " + out.length + " " + own.length;
}
function branch_index_var(text, m, other) {
  let n = 0,
    out = "";
  const own = [];
  for (let i = 0; i < text.length; i++) {
    if (i >= m) n = (n * 31 + (text[i] === "a" ? 1 : 2)) | 0;
    else {
      effects++;
    }
  }
  return n + " " + out.length + " " + own.length;
}
function branch_index_own(text, m, other) {
  let n = 0,
    out = "";
  const own = [];
  for (let i = 0; i < text.length; i++) {
    if (i >= m) n = (n * 31 + (text[i] === "a" ? 1 : 2)) | 0;
    else {
      own.push(n);
    }
  }
  return n + " " + out.length + " " + own.length;
}
function branch_index_text(text, m, other) {
  let n = 0,
    out = "";
  const own = [];
  for (let i = 0; i < text.length; i++) {
    if (i >= m) n = (n * 31 + (text[i] === "a" ? 1 : 2)) | 0;
    else {
      out += "x";
    }
  }
  return n + " " + out.length + " " + own.length;
}
function other_code_var(text, m, other) {
  let n = 0,
    out = "";
  const own = [];
  for (let i = 0; i < text.length; i++) {
    if (i < m) {
      effects++;
    } else n += text.charCodeAt(i);
  }
  return n + " " + out.length + " " + own.length;
}
function other_code_own(text, m, other) {
  let n = 0,
    out = "";
  const own = [];
  for (let i = 0; i < text.length; i++) {
    if (i < m) {
      own.push(n);
    } else n += text.charCodeAt(i);
  }
  return n + " " + out.length + " " + own.length;
}
function other_code_text(text, m, other) {
  let n = 0,
    out = "";
  const own = [];
  for (let i = 0; i < text.length; i++) {
    if (i < m) {
      out += "x";
    } else n += text.charCodeAt(i);
  }
  return n + " " + out.length + " " + own.length;
}
function other_index_var(text, m, other) {
  let n = 0,
    out = "";
  const own = [];
  for (let i = 0; i < text.length; i++) {
    if (i < m) {
      effects++;
    } else n += text[i] === "a" ? 1 : 2;
  }
  return n + " " + out.length + " " + own.length;
}
function other_index_own(text, m, other) {
  let n = 0,
    out = "";
  const own = [];
  for (let i = 0; i < text.length; i++) {
    if (i < m) {
      own.push(n);
    } else n += text[i] === "a" ? 1 : 2;
  }
  return n + " " + out.length + " " + own.length;
}
function other_index_text(text, m, other) {
  let n = 0,
    out = "";
  const own = [];
  for (let i = 0; i < text.length; i++) {
    if (i < m) {
      out += "x";
    } else n += text[i] === "a" ? 1 : 2;
  }
  return n + " " + out.length + " " + own.length;
}
function skip_code_var(text, m, other) {
  let n = 0,
    out = "";
  const own = [];
  for (let k = 0; k < 3; k++) {
    if (k < m) {
      let i = k;
      effects++;
      continue;
    }
    for (let i = 0; i < text.length; i++) n += text.charCodeAt(i);
  }
  return n + " " + out.length + " " + own.length;
}
function skip_code_own(text, m, other) {
  let n = 0,
    out = "";
  const own = [];
  for (let k = 0; k < 3; k++) {
    if (k < m) {
      let i = k;
      own.push(n);
      continue;
    }
    for (let i = 0; i < text.length; i++) n += text.charCodeAt(i);
  }
  return n + " " + out.length + " " + own.length;
}
function skip_code_text(text, m, other) {
  let n = 0,
    out = "";
  const own = [];
  for (let k = 0; k < 3; k++) {
    if (k < m) {
      let i = k;
      out += "x";
      continue;
    }
    for (let i = 0; i < text.length; i++) n += text.charCodeAt(i);
  }
  return n + " " + out.length + " " + own.length;
}
function skip_index_var(text, m, other) {
  let n = 0,
    out = "";
  const own = [];
  for (let k = 0; k < 3; k++) {
    if (k < m) {
      let i = k;
      effects++;
      continue;
    }
    for (let i = 0; i < text.length; i++) n += text[i] === "a" ? 1 : 2;
  }
  return n + " " + out.length + " " + own.length;
}
function skip_index_own(text, m, other) {
  let n = 0,
    out = "";
  const own = [];
  for (let k = 0; k < 3; k++) {
    if (k < m) {
      let i = k;
      own.push(n);
      continue;
    }
    for (let i = 0; i < text.length; i++) n += text[i] === "a" ? 1 : 2;
  }
  return n + " " + out.length + " " + own.length;
}
function skip_index_text(text, m, other) {
  let n = 0,
    out = "";
  const own = [];
  for (let k = 0; k < 3; k++) {
    if (k < m) {
      let i = k;
      out += "x";
      continue;
    }
    for (let i = 0; i < text.length; i++) n += text[i] === "a" ? 1 : 2;
  }
  return n + " " + out.length + " " + own.length;
}
function nested_code_var(text, m, other) {
  let n = 0,
    out = "";
  const own = [];
  for (let k = 0; k < m; k++) {
    let i = k;
    effects++;
    for (let i = 0; i < text.length; i++) n = (n * 31 + text.charCodeAt(i)) | 0;
  }
  return n + " " + out.length + " " + own.length;
}
function nested_code_own(text, m, other) {
  let n = 0,
    out = "";
  const own = [];
  for (let k = 0; k < m; k++) {
    let i = k;
    own.push(n);
    for (let i = 0; i < text.length; i++) n = (n * 31 + text.charCodeAt(i)) | 0;
  }
  return n + " " + out.length + " " + own.length;
}
function nested_code_text(text, m, other) {
  let n = 0,
    out = "";
  const own = [];
  for (let k = 0; k < m; k++) {
    let i = k;
    out += "x";
    for (let i = 0; i < text.length; i++) n = (n * 31 + text.charCodeAt(i)) | 0;
  }
  return n + " " + out.length + " " + own.length;
}
function nested_index_var(text, m, other) {
  let n = 0,
    out = "";
  const own = [];
  for (let k = 0; k < m; k++) {
    let i = k;
    effects++;
    for (let i = 0; i < text.length; i++) n = (n * 31 + (text[i] === "a" ? 1 : 2)) | 0;
  }
  return n + " " + out.length + " " + own.length;
}
function nested_index_own(text, m, other) {
  let n = 0,
    out = "";
  const own = [];
  for (let k = 0; k < m; k++) {
    let i = k;
    own.push(n);
    for (let i = 0; i < text.length; i++) n = (n * 31 + (text[i] === "a" ? 1 : 2)) | 0;
  }
  return n + " " + out.length + " " + own.length;
}
function nested_index_text(text, m, other) {
  let n = 0,
    out = "";
  const own = [];
  for (let k = 0; k < m; k++) {
    let i = k;
    out += "x";
    for (let i = 0; i < text.length; i++) n = (n * 31 + (text[i] === "a" ? 1 : 2)) | 0;
  }
  return n + " " + out.length + " " + own.length;
}
function bound_code_var(text, m, other) {
  let n = 0,
    out = "";
  const own = [];
  for (let k = 0; k < 4; k++) {
    for (let i = 0; i < k * m; i++) n += text.charCodeAt(i) | 0;
    let i = k;
    effects++;
  }
  return n + " " + out.length + " " + own.length;
}
function bound_code_own(text, m, other) {
  let n = 0,
    out = "";
  const own = [];
  for (let k = 0; k < 4; k++) {
    for (let i = 0; i < k * m; i++) n += text.charCodeAt(i) | 0;
    let i = k;
    own.push(n);
  }
  return n + " " + out.length + " " + own.length;
}
function bound_code_text(text, m, other) {
  let n = 0,
    out = "";
  const own = [];
  for (let k = 0; k < 4; k++) {
    for (let i = 0; i < k * m; i++) n += text.charCodeAt(i) | 0;
    let i = k;
    out += "x";
  }
  return n + " " + out.length + " " + own.length;
}
function bound_index_var(text, m, other) {
  let n = 0,
    out = "";
  const own = [];
  for (let k = 0; k < 4; k++) {
    for (let i = 0; i < k * m; i++) n += (text[i] === "a" ? 1 : 2) | 0;
    let i = k;
    effects++;
  }
  return n + " " + out.length + " " + own.length;
}
function bound_index_own(text, m, other) {
  let n = 0,
    out = "";
  const own = [];
  for (let k = 0; k < 4; k++) {
    for (let i = 0; i < k * m; i++) n += (text[i] === "a" ? 1 : 2) | 0;
    let i = k;
    own.push(n);
  }
  return n + " " + out.length + " " + own.length;
}
function bound_index_text(text, m, other) {
  let n = 0,
    out = "";
  const own = [];
  for (let k = 0; k < 4; k++) {
    for (let i = 0; i < k * m; i++) n += (text[i] === "a" ? 1 : 2) | 0;
    let i = k;
    out += "x";
  }
  return n + " " + out.length + " " + own.length;
}
function invariant_code_var(text, m, other) {
  let n = 0,
    out = "";
  const own = [];
  for (let k = 0; k < 3; k++) {
    for (let i = 0; i < m; i++) n += text.charCodeAt(i) | 0;
    let i = k;
    effects++;
  }
  return n + " " + out.length + " " + own.length;
}
function invariant_code_own(text, m, other) {
  let n = 0,
    out = "";
  const own = [];
  for (let k = 0; k < 3; k++) {
    for (let i = 0; i < m; i++) n += text.charCodeAt(i) | 0;
    let i = k;
    own.push(n);
  }
  return n + " " + out.length + " " + own.length;
}
function invariant_code_text(text, m, other) {
  let n = 0,
    out = "";
  const own = [];
  for (let k = 0; k < 3; k++) {
    for (let i = 0; i < m; i++) n += text.charCodeAt(i) | 0;
    let i = k;
    out += "x";
  }
  return n + " " + out.length + " " + own.length;
}
function invariant_index_var(text, m, other) {
  let n = 0,
    out = "";
  const own = [];
  for (let k = 0; k < 3; k++) {
    for (let i = 0; i < m; i++) n += (text[i] === "a" ? 1 : 2) | 0;
    let i = k;
    effects++;
  }
  return n + " " + out.length + " " + own.length;
}
function invariant_index_own(text, m, other) {
  let n = 0,
    out = "";
  const own = [];
  for (let k = 0; k < 3; k++) {
    for (let i = 0; i < m; i++) n += (text[i] === "a" ? 1 : 2) | 0;
    let i = k;
    own.push(n);
  }
  return n + " " + out.length + " " + own.length;
}
function invariant_index_text(text, m, other) {
  let n = 0,
    out = "";
  const own = [];
  for (let k = 0; k < 3; k++) {
    for (let i = 0; i < m; i++) n += (text[i] === "a" ? 1 : 2) | 0;
    let i = k;
    out += "x";
  }
  return n + " " + out.length + " " + own.length;
}
function listed_code_var(text, m, other) {
  let n = 0,
    out = "";
  const own = [];
  for (const z of [0, m, 2]) {
    let i = z;
    effects++;
    for (let i = 0; i < z; i++) n += text.charCodeAt(i) | 0;
  }
  return n + " " + out.length + " " + own.length;
}
function listed_code_own(text, m, other) {
  let n = 0,
    out = "";
  const own = [];
  for (const z of [0, m, 2]) {
    let i = z;
    own.push(n);
    for (let i = 0; i < z; i++) n += text.charCodeAt(i) | 0;
  }
  return n + " " + out.length + " " + own.length;
}
function listed_code_text(text, m, other) {
  let n = 0,
    out = "";
  const own = [];
  for (const z of [0, m, 2]) {
    let i = z;
    out += "x";
    for (let i = 0; i < z; i++) n += text.charCodeAt(i) | 0;
  }
  return n + " " + out.length + " " + own.length;
}
function listed_index_var(text, m, other) {
  let n = 0,
    out = "";
  const own = [];
  for (const z of [0, m, 2]) {
    let i = z;
    effects++;
    for (let i = 0; i < z; i++) n += (text[i] === "a" ? 1 : 2) | 0;
  }
  return n + " " + out.length + " " + own.length;
}
function listed_index_own(text, m, other) {
  let n = 0,
    out = "";
  const own = [];
  for (const z of [0, m, 2]) {
    let i = z;
    own.push(n);
    for (let i = 0; i < z; i++) n += (text[i] === "a" ? 1 : 2) | 0;
  }
  return n + " " + out.length + " " + own.length;
}
function listed_index_text(text, m, other) {
  let n = 0,
    out = "";
  const own = [];
  for (const z of [0, m, 2]) {
    let i = z;
    out += "x";
    for (let i = 0; i < z; i++) n += (text[i] === "a" ? 1 : 2) | 0;
  }
  return n + " " + out.length + " " + own.length;
}
function while_code_var(text, m, other) {
  let n = 0,
    out = "";
  const own = [];
  let i = 0;
  while (i < text.length) {
    effects++;
    n += text.charCodeAt(i);
    i++;
  }
  return n + " " + out.length + " " + own.length;
}
function while_code_own(text, m, other) {
  let n = 0,
    out = "";
  const own = [];
  let i = 0;
  while (i < text.length) {
    own.push(n);
    n += text.charCodeAt(i);
    i++;
  }
  return n + " " + out.length + " " + own.length;
}
function while_code_text(text, m, other) {
  let n = 0,
    out = "";
  const own = [];
  let i = 0;
  while (i < text.length) {
    out += "x";
    n += text.charCodeAt(i);
    i++;
  }
  return n + " " + out.length + " " + own.length;
}
function while_index_var(text, m, other) {
  let n = 0,
    out = "";
  const own = [];
  let i = 0;
  while (i < text.length) {
    effects++;
    n += text[i] === "a" ? 1 : 2;
    i++;
  }
  return n + " " + out.length + " " + own.length;
}
function while_index_own(text, m, other) {
  let n = 0,
    out = "";
  const own = [];
  let i = 0;
  while (i < text.length) {
    own.push(n);
    n += text[i] === "a" ? 1 : 2;
    i++;
  }
  return n + " " + out.length + " " + own.length;
}
function while_index_text(text, m, other) {
  let n = 0,
    out = "";
  const own = [];
  let i = 0;
  while (i < text.length) {
    out += "x";
    n += text[i] === "a" ? 1 : 2;
    i++;
  }
  return n + " " + out.length + " " + own.length;
}
function header_code_var(text, m, other) {
  let n = 0,
    out = "";
  const own = [];
  let i = 0;
  while (box.on && i < text.length) {
    n += text.charCodeAt(i);
    i++;
    effects++;
  }
  return n + " " + out.length + " " + own.length;
}
function header_code_own(text, m, other) {
  let n = 0,
    out = "";
  const own = [];
  let i = 0;
  while (box.on && i < text.length) {
    n += text.charCodeAt(i);
    i++;
    own.push(n);
  }
  return n + " " + out.length + " " + own.length;
}
function header_code_text(text, m, other) {
  let n = 0,
    out = "";
  const own = [];
  let i = 0;
  while (box.on && i < text.length) {
    n += text.charCodeAt(i);
    i++;
    out += "x";
  }
  return n + " " + out.length + " " + own.length;
}
function header_index_var(text, m, other) {
  let n = 0,
    out = "";
  const own = [];
  let i = 0;
  while (box.on && i < text.length) {
    n += text[i] === "a" ? 1 : 2;
    i++;
    effects++;
  }
  return n + " " + out.length + " " + own.length;
}
function header_index_own(text, m, other) {
  let n = 0,
    out = "";
  const own = [];
  let i = 0;
  while (box.on && i < text.length) {
    n += text[i] === "a" ? 1 : 2;
    i++;
    own.push(n);
  }
  return n + " " + out.length + " " + own.length;
}
function header_index_text(text, m, other) {
  let n = 0,
    out = "";
  const own = [];
  let i = 0;
  while (box.on && i < text.length) {
    n += text[i] === "a" ? 1 : 2;
    i++;
    out += "x";
  }
  return n + " " + out.length + " " + own.length;
}
function scan_code_var(text, m, other) {
  let n = 0,
    out = "";
  const own = [];
  let i = 0;
  while (i < text.length && text.charCodeAt(i) > 60) {
    effects++;
    i++;
  }
  n += i;
  while (i < text.length) {
    n = (n * 3 + text.charCodeAt(i)) | 0;
    i++;
  }
  return n + " " + out.length + " " + own.length;
}
function scan_code_own(text, m, other) {
  let n = 0,
    out = "";
  const own = [];
  let i = 0;
  while (i < text.length && text.charCodeAt(i) > 60) {
    own.push(n);
    i++;
  }
  n += i;
  while (i < text.length) {
    n = (n * 3 + text.charCodeAt(i)) | 0;
    i++;
  }
  return n + " " + out.length + " " + own.length;
}
function scan_code_text(text, m, other) {
  let n = 0,
    out = "";
  const own = [];
  let i = 0;
  while (i < text.length && text.charCodeAt(i) > 60) {
    out += "x";
    i++;
  }
  n += i;
  while (i < text.length) {
    n = (n * 3 + text.charCodeAt(i)) | 0;
    i++;
  }
  return n + " " + out.length + " " + own.length;
}
function scan_index_var(text, m, other) {
  let n = 0,
    out = "";
  const own = [];
  let i = 0;
  while (i < text.length && text.charCodeAt(i) > 60) {
    effects++;
    i++;
  }
  n += i;
  while (i < text.length) {
    n = (n * 3 + (text[i] === "a" ? 1 : 2)) | 0;
    i++;
  }
  return n + " " + out.length + " " + own.length;
}
function scan_index_own(text, m, other) {
  let n = 0,
    out = "";
  const own = [];
  let i = 0;
  while (i < text.length && text.charCodeAt(i) > 60) {
    own.push(n);
    i++;
  }
  n += i;
  while (i < text.length) {
    n = (n * 3 + (text[i] === "a" ? 1 : 2)) | 0;
    i++;
  }
  return n + " " + out.length + " " + own.length;
}
function scan_index_text(text, m, other) {
  let n = 0,
    out = "";
  const own = [];
  let i = 0;
  while (i < text.length && text.charCodeAt(i) > 60) {
    out += "x";
    i++;
  }
  n += i;
  while (i < text.length) {
    n = (n * 3 + (text[i] === "a" ? 1 : 2)) | 0;
    i++;
  }
  return n + " " + out.length + " " + own.length;
}
function do_code_var(text, m, other) {
  let n = 0,
    out = "";
  const own = [];
  let i = 0;
  do {
    effects++;
    if (i > m) n += text.charCodeAt(i) | 0;
    i++;
  } while (i < text.length);
  return n + " " + out.length + " " + own.length;
}
function do_code_own(text, m, other) {
  let n = 0,
    out = "";
  const own = [];
  let i = 0;
  do {
    own.push(n);
    if (i > m) n += text.charCodeAt(i) | 0;
    i++;
  } while (i < text.length);
  return n + " " + out.length + " " + own.length;
}
function do_code_text(text, m, other) {
  let n = 0,
    out = "";
  const own = [];
  let i = 0;
  do {
    out += "x";
    if (i > m) n += text.charCodeAt(i) | 0;
    i++;
  } while (i < text.length);
  return n + " " + out.length + " " + own.length;
}
function do_index_var(text, m, other) {
  let n = 0,
    out = "";
  const own = [];
  let i = 0;
  do {
    effects++;
    if (i > m) n += (text[i] === "a" ? 1 : 2) | 0;
    i++;
  } while (i < text.length);
  return n + " " + out.length + " " + own.length;
}
function do_index_own(text, m, other) {
  let n = 0,
    out = "";
  const own = [];
  let i = 0;
  do {
    own.push(n);
    if (i > m) n += (text[i] === "a" ? 1 : 2) | 0;
    i++;
  } while (i < text.length);
  return n + " " + out.length + " " + own.length;
}
function do_index_text(text, m, other) {
  let n = 0,
    out = "";
  const own = [];
  let i = 0;
  do {
    out += "x";
    if (i > m) n += (text[i] === "a" ? 1 : 2) | 0;
    i++;
  } while (i < text.length);
  return n + " " + out.length + " " + own.length;
}
function left_code_var(text, m, other) {
  let n = 0,
    out = "";
  const own = [];
  for (let i = 0; i < text.length; i++) {
    if (i === m) break;
    effects++;
    n += text.charCodeAt(i);
  }
  return n + " " + out.length + " " + own.length;
}
function left_code_own(text, m, other) {
  let n = 0,
    out = "";
  const own = [];
  for (let i = 0; i < text.length; i++) {
    if (i === m) break;
    own.push(n);
    n += text.charCodeAt(i);
  }
  return n + " " + out.length + " " + own.length;
}
function left_code_text(text, m, other) {
  let n = 0,
    out = "";
  const own = [];
  for (let i = 0; i < text.length; i++) {
    if (i === m) break;
    out += "x";
    n += text.charCodeAt(i);
  }
  return n + " " + out.length + " " + own.length;
}
function left_index_var(text, m, other) {
  let n = 0,
    out = "";
  const own = [];
  for (let i = 0; i < text.length; i++) {
    if (i === m) break;
    effects++;
    n += text[i] === "a" ? 1 : 2;
  }
  return n + " " + out.length + " " + own.length;
}
function left_index_own(text, m, other) {
  let n = 0,
    out = "";
  const own = [];
  for (let i = 0; i < text.length; i++) {
    if (i === m) break;
    own.push(n);
    n += text[i] === "a" ? 1 : 2;
  }
  return n + " " + out.length + " " + own.length;
}
function left_index_text(text, m, other) {
  let n = 0,
    out = "";
  const own = [];
  for (let i = 0; i < text.length; i++) {
    if (i === m) break;
    out += "x";
    n += text[i] === "a" ? 1 : 2;
  }
  return n + " " + out.length + " " + own.length;
}
function leftlate_code_var(text, m, other) {
  let n = 0,
    out = "";
  const own = [];
  for (let i = 0; i < text.length; i++) {
    if (n > 4000) break;
    n += text.charCodeAt(i);
    effects++;
    if (n % 7 === m) break;
  }
  return n + " " + out.length + " " + own.length;
}
function leftlate_code_own(text, m, other) {
  let n = 0,
    out = "";
  const own = [];
  for (let i = 0; i < text.length; i++) {
    if (n > 4000) break;
    n += text.charCodeAt(i);
    own.push(n);
    if (n % 7 === m) break;
  }
  return n + " " + out.length + " " + own.length;
}
function leftlate_code_text(text, m, other) {
  let n = 0,
    out = "";
  const own = [];
  for (let i = 0; i < text.length; i++) {
    if (n > 4000) break;
    n += text.charCodeAt(i);
    out += "x";
    if (n % 7 === m) break;
  }
  return n + " " + out.length + " " + own.length;
}
function leftlate_index_var(text, m, other) {
  let n = 0,
    out = "";
  const own = [];
  for (let i = 0; i < text.length; i++) {
    if (n > 4000) break;
    n += text[i] === "a" ? 1 : 2;
    effects++;
    if (n % 7 === m) break;
  }
  return n + " " + out.length + " " + own.length;
}
function leftlate_index_own(text, m, other) {
  let n = 0,
    out = "";
  const own = [];
  for (let i = 0; i < text.length; i++) {
    if (n > 4000) break;
    n += text[i] === "a" ? 1 : 2;
    own.push(n);
    if (n % 7 === m) break;
  }
  return n + " " + out.length + " " + own.length;
}
function leftlate_index_text(text, m, other) {
  let n = 0,
    out = "";
  const own = [];
  for (let i = 0; i < text.length; i++) {
    if (n > 4000) break;
    n += text[i] === "a" ? 1 : 2;
    out += "x";
    if (n % 7 === m) break;
  }
  return n + " " + out.length + " " + own.length;
}
function three_code_var(text, m, other) {
  let n = 0,
    out = "";
  const own = [];
  for (let k = 0; k < 2; k++)
    for (let q = 0; q < m; q++) {
      for (let i = 0; i < text.length; i++) n += text.charCodeAt(i);
      let i = q;
      effects++;
    }
  return n + " " + out.length + " " + own.length;
}
function three_code_own(text, m, other) {
  let n = 0,
    out = "";
  const own = [];
  for (let k = 0; k < 2; k++)
    for (let q = 0; q < m; q++) {
      for (let i = 0; i < text.length; i++) n += text.charCodeAt(i);
      let i = q;
      own.push(n);
    }
  return n + " " + out.length + " " + own.length;
}
function three_code_text(text, m, other) {
  let n = 0,
    out = "";
  const own = [];
  for (let k = 0; k < 2; k++)
    for (let q = 0; q < m; q++) {
      for (let i = 0; i < text.length; i++) n += text.charCodeAt(i);
      let i = q;
      out += "x";
    }
  return n + " " + out.length + " " + own.length;
}
function three_index_var(text, m, other) {
  let n = 0,
    out = "";
  const own = [];
  for (let k = 0; k < 2; k++)
    for (let q = 0; q < m; q++) {
      for (let i = 0; i < text.length; i++) n += text[i] === "a" ? 1 : 2;
      let i = q;
      effects++;
    }
  return n + " " + out.length + " " + own.length;
}
function three_index_own(text, m, other) {
  let n = 0,
    out = "";
  const own = [];
  for (let k = 0; k < 2; k++)
    for (let q = 0; q < m; q++) {
      for (let i = 0; i < text.length; i++) n += text[i] === "a" ? 1 : 2;
      let i = q;
      own.push(n);
    }
  return n + " " + out.length + " " + own.length;
}
function three_index_text(text, m, other) {
  let n = 0,
    out = "";
  const own = [];
  for (let k = 0; k < 2; k++)
    for (let q = 0; q < m; q++) {
      for (let i = 0; i < text.length; i++) n += text[i] === "a" ? 1 : 2;
      let i = q;
      out += "x";
    }
  return n + " " + out.length + " " + own.length;
}
function twice_code_var(text, m, other) {
  let n = 0,
    out = "";
  const own = [];
  for (let i = 0; i < text.length; i++) {
    const a = text.charCodeAt(i);
    effects++;
    n = (n * 5 + a + text.charCodeAt(i >> 1)) | 0;
  }
  return n + " " + out.length + " " + own.length;
}
function twice_code_own(text, m, other) {
  let n = 0,
    out = "";
  const own = [];
  for (let i = 0; i < text.length; i++) {
    const a = text.charCodeAt(i);
    own.push(n);
    n = (n * 5 + a + text.charCodeAt(i >> 1)) | 0;
  }
  return n + " " + out.length + " " + own.length;
}
function twice_code_text(text, m, other) {
  let n = 0,
    out = "";
  const own = [];
  for (let i = 0; i < text.length; i++) {
    const a = text.charCodeAt(i);
    out += "x";
    n = (n * 5 + a + text.charCodeAt(i >> 1)) | 0;
  }
  return n + " " + out.length + " " + own.length;
}
function twice_index_var(text, m, other) {
  let n = 0,
    out = "";
  const own = [];
  for (let i = 0; i < text.length; i++) {
    const a = text[i] === "a" ? 1 : 2;
    effects++;
    n = (n * 5 + a + text.charCodeAt(i >> 1)) | 0;
  }
  return n + " " + out.length + " " + own.length;
}
function twice_index_own(text, m, other) {
  let n = 0,
    out = "";
  const own = [];
  for (let i = 0; i < text.length; i++) {
    const a = text[i] === "a" ? 1 : 2;
    own.push(n);
    n = (n * 5 + a + text.charCodeAt(i >> 1)) | 0;
  }
  return n + " " + out.length + " " + own.length;
}
function twice_index_text(text, m, other) {
  let n = 0,
    out = "";
  const own = [];
  for (let i = 0; i < text.length; i++) {
    const a = text[i] === "a" ? 1 : 2;
    out += "x";
    n = (n * 5 + a + text.charCodeAt(i >> 1)) | 0;
  }
  return n + " " + out.length + " " + own.length;
}
function pair_code_var(text, m, other) {
  let n = 0,
    out = "";
  const own = [];
  for (let k = 0; k < other.length; k++) {
    const row = [k];
    let i = 0;
    effects++;
    for (let i = 0; i < text.length; i++) {
      row.push(other[k] === text[i] ? 1 : 0);
      n += row[i + 1] + (text.charCodeAt(i) | 0);
    }
  }
  return n + " " + out.length + " " + own.length;
}
function pair_code_own(text, m, other) {
  let n = 0,
    out = "";
  const own = [];
  for (let k = 0; k < other.length; k++) {
    const row = [k];
    let i = 0;
    own.push(n);
    for (let i = 0; i < text.length; i++) {
      row.push(other[k] === text[i] ? 1 : 0);
      n += row[i + 1] + (text.charCodeAt(i) | 0);
    }
  }
  return n + " " + out.length + " " + own.length;
}
function pair_code_text(text, m, other) {
  let n = 0,
    out = "";
  const own = [];
  for (let k = 0; k < other.length; k++) {
    const row = [k];
    let i = 0;
    out += "x";
    for (let i = 0; i < text.length; i++) {
      row.push(other[k] === text[i] ? 1 : 0);
      n += row[i + 1] + (text.charCodeAt(i) | 0);
    }
  }
  return n + " " + out.length + " " + own.length;
}
function pair_index_var(text, m, other) {
  let n = 0,
    out = "";
  const own = [];
  for (let k = 0; k < other.length; k++) {
    const row = [k];
    let i = 0;
    effects++;
    for (let i = 0; i < text.length; i++) {
      row.push(other[k] === text[i] ? 1 : 0);
      n += row[i + 1] + ((text[i] === "a" ? 1 : 2) | 0);
    }
  }
  return n + " " + out.length + " " + own.length;
}
function pair_index_own(text, m, other) {
  let n = 0,
    out = "";
  const own = [];
  for (let k = 0; k < other.length; k++) {
    const row = [k];
    let i = 0;
    own.push(n);
    for (let i = 0; i < text.length; i++) {
      row.push(other[k] === text[i] ? 1 : 0);
      n += row[i + 1] + ((text[i] === "a" ? 1 : 2) | 0);
    }
  }
  return n + " " + out.length + " " + own.length;
}
function pair_index_text(text, m, other) {
  let n = 0,
    out = "";
  const own = [];
  for (let k = 0; k < other.length; k++) {
    const row = [k];
    let i = 0;
    out += "x";
    for (let i = 0; i < text.length; i++) {
      row.push(other[k] === text[i] ? 1 : 0);
      n += row[i + 1] + ((text[i] === "a" ? 1 : 2) | 0);
    }
  }
  return n + " " + out.length + " " + own.length;
}
function mixed_code_var(text, m, other) {
  let n = 0,
    out = "";
  const own = [];
  for (let k = 0; k < 3; k++) {
    for (let i = 0; i < m; i++) if (i < text.length) n += text.charCodeAt(i);
    let i = k;
    effects++;
    for (let i = 0; i < text.length; i++) n = (n * 3 + text.charCodeAt(i)) | 0;
  }
  return n + " " + out.length + " " + own.length;
}
function mixed_code_own(text, m, other) {
  let n = 0,
    out = "";
  const own = [];
  for (let k = 0; k < 3; k++) {
    for (let i = 0; i < m; i++) if (i < text.length) n += text.charCodeAt(i);
    let i = k;
    own.push(n);
    for (let i = 0; i < text.length; i++) n = (n * 3 + text.charCodeAt(i)) | 0;
  }
  return n + " " + out.length + " " + own.length;
}
function mixed_code_text(text, m, other) {
  let n = 0,
    out = "";
  const own = [];
  for (let k = 0; k < 3; k++) {
    for (let i = 0; i < m; i++) if (i < text.length) n += text.charCodeAt(i);
    let i = k;
    out += "x";
    for (let i = 0; i < text.length; i++) n = (n * 3 + text.charCodeAt(i)) | 0;
  }
  return n + " " + out.length + " " + own.length;
}
function mixed_index_var(text, m, other) {
  let n = 0,
    out = "";
  const own = [];
  for (let k = 0; k < 3; k++) {
    for (let i = 0; i < m; i++) if (i < text.length) n += text[i] === "a" ? 1 : 2;
    let i = k;
    effects++;
    for (let i = 0; i < text.length; i++) n = (n * 3 + (text[i] === "a" ? 1 : 2)) | 0;
  }
  return n + " " + out.length + " " + own.length;
}
function mixed_index_own(text, m, other) {
  let n = 0,
    out = "";
  const own = [];
  for (let k = 0; k < 3; k++) {
    for (let i = 0; i < m; i++) if (i < text.length) n += text[i] === "a" ? 1 : 2;
    let i = k;
    own.push(n);
    for (let i = 0; i < text.length; i++) n = (n * 3 + (text[i] === "a" ? 1 : 2)) | 0;
  }
  return n + " " + out.length + " " + own.length;
}
function mixed_index_text(text, m, other) {
  let n = 0,
    out = "";
  const own = [];
  for (let k = 0; k < 3; k++) {
    for (let i = 0; i < m; i++) if (i < text.length) n += text[i] === "a" ? 1 : 2;
    let i = k;
    out += "x";
    for (let i = 0; i < text.length; i++) n = (n * 3 + (text[i] === "a" ? 1 : 2)) | 0;
  }
  return n + " " + out.length + " " + own.length;
}
function mixedin_code_var(text, m, other) {
  let n = 0,
    out = "";
  const own = [];
  const most = Math.min(m, text.length);
  for (let k = 0; k < 3; k++) {
    for (let i = 0; i < most; i++) n += text.charCodeAt(i);
    let i = k;
    effects++;
    for (let i = k; i < text.length; i++) n = (n * 3 + text.charCodeAt(i)) | 0;
  }
  return n + " " + out.length + " " + own.length;
}
function mixedin_code_own(text, m, other) {
  let n = 0,
    out = "";
  const own = [];
  const most = Math.min(m, text.length);
  for (let k = 0; k < 3; k++) {
    for (let i = 0; i < most; i++) n += text.charCodeAt(i);
    let i = k;
    own.push(n);
    for (let i = k; i < text.length; i++) n = (n * 3 + text.charCodeAt(i)) | 0;
  }
  return n + " " + out.length + " " + own.length;
}
function mixedin_code_text(text, m, other) {
  let n = 0,
    out = "";
  const own = [];
  const most = Math.min(m, text.length);
  for (let k = 0; k < 3; k++) {
    for (let i = 0; i < most; i++) n += text.charCodeAt(i);
    let i = k;
    out += "x";
    for (let i = k; i < text.length; i++) n = (n * 3 + text.charCodeAt(i)) | 0;
  }
  return n + " " + out.length + " " + own.length;
}
function mixedin_index_var(text, m, other) {
  let n = 0,
    out = "";
  const own = [];
  const most = Math.min(m, text.length);
  for (let k = 0; k < 3; k++) {
    for (let i = 0; i < most; i++) n += text[i] === "a" ? 1 : 2;
    let i = k;
    effects++;
    for (let i = k; i < text.length; i++) n = (n * 3 + (text[i] === "a" ? 1 : 2)) | 0;
  }
  return n + " " + out.length + " " + own.length;
}
function mixedin_index_own(text, m, other) {
  let n = 0,
    out = "";
  const own = [];
  const most = Math.min(m, text.length);
  for (let k = 0; k < 3; k++) {
    for (let i = 0; i < most; i++) n += text[i] === "a" ? 1 : 2;
    let i = k;
    own.push(n);
    for (let i = k; i < text.length; i++) n = (n * 3 + (text[i] === "a" ? 1 : 2)) | 0;
  }
  return n + " " + out.length + " " + own.length;
}
function mixedin_index_text(text, m, other) {
  let n = 0,
    out = "";
  const own = [];
  const most = Math.min(m, text.length);
  for (let k = 0; k < 3; k++) {
    for (let i = 0; i < most; i++) n += text[i] === "a" ? 1 : 2;
    let i = k;
    out += "x";
    for (let i = k; i < text.length; i++) n = (n * 3 + (text[i] === "a" ? 1 : 2)) | 0;
  }
  return n + " " + out.length + " " + own.length;
}
function mixedlast_code_var(text, m, other) {
  let n = 0,
    out = "";
  const own = [];
  for (let k = 0; k < 3; k++) {
    if (m > 1) for (let i = 0; i < text.length; i++) n += text.charCodeAt(i);
    let i = k;
    effects++;
    for (let i = k; i < text.length; i++) n = (n * 3 + text.charCodeAt(i)) | 0;
  }
  return n + " " + out.length + " " + own.length;
}
function mixedlast_code_own(text, m, other) {
  let n = 0,
    out = "";
  const own = [];
  for (let k = 0; k < 3; k++) {
    if (m > 1) for (let i = 0; i < text.length; i++) n += text.charCodeAt(i);
    let i = k;
    own.push(n);
    for (let i = k; i < text.length; i++) n = (n * 3 + text.charCodeAt(i)) | 0;
  }
  return n + " " + out.length + " " + own.length;
}
function mixedlast_code_text(text, m, other) {
  let n = 0,
    out = "";
  const own = [];
  for (let k = 0; k < 3; k++) {
    if (m > 1) for (let i = 0; i < text.length; i++) n += text.charCodeAt(i);
    let i = k;
    out += "x";
    for (let i = k; i < text.length; i++) n = (n * 3 + text.charCodeAt(i)) | 0;
  }
  return n + " " + out.length + " " + own.length;
}
function mixedlast_index_var(text, m, other) {
  let n = 0,
    out = "";
  const own = [];
  for (let k = 0; k < 3; k++) {
    if (m > 1) for (let i = 0; i < text.length; i++) n += text[i] === "a" ? 1 : 2;
    let i = k;
    effects++;
    for (let i = k; i < text.length; i++) n = (n * 3 + (text[i] === "a" ? 1 : 2)) | 0;
  }
  return n + " " + out.length + " " + own.length;
}
function mixedlast_index_own(text, m, other) {
  let n = 0,
    out = "";
  const own = [];
  for (let k = 0; k < 3; k++) {
    if (m > 1) for (let i = 0; i < text.length; i++) n += text[i] === "a" ? 1 : 2;
    let i = k;
    own.push(n);
    for (let i = k; i < text.length; i++) n = (n * 3 + (text[i] === "a" ? 1 : 2)) | 0;
  }
  return n + " " + out.length + " " + own.length;
}
function mixedlast_index_text(text, m, other) {
  let n = 0,
    out = "";
  const own = [];
  for (let k = 0; k < 3; k++) {
    if (m > 1) for (let i = 0; i < text.length; i++) n += text[i] === "a" ? 1 : 2;
    let i = k;
    out += "x";
    for (let i = k; i < text.length; i++) n = (n * 3 + (text[i] === "a" ? 1 : 2)) | 0;
  }
  return n + " " + out.length + " " + own.length;
}
function mixedown_code_var(text, m, other) {
  let n = 0,
    out = "";
  const own = [];
  const a = text.slice(0, m);
  for (let k = 0; k < 3; k++) {
    for (let i = 0; i < a.length; i++) n += a.charCodeAt(i) + text.charCodeAt(i);
    let i = k;
    effects++;
    for (let i = k; i < text.length; i++) n = (n * 3 + text.charCodeAt(i)) | 0;
  }
  return n + " " + out.length + " " + own.length;
}
function mixedown_code_own(text, m, other) {
  let n = 0,
    out = "";
  const own = [];
  const a = text.slice(0, m);
  for (let k = 0; k < 3; k++) {
    for (let i = 0; i < a.length; i++) n += a.charCodeAt(i) + text.charCodeAt(i);
    let i = k;
    own.push(n);
    for (let i = k; i < text.length; i++) n = (n * 3 + text.charCodeAt(i)) | 0;
  }
  return n + " " + out.length + " " + own.length;
}
function mixedown_code_text(text, m, other) {
  let n = 0,
    out = "";
  const own = [];
  const a = text.slice(0, m);
  for (let k = 0; k < 3; k++) {
    for (let i = 0; i < a.length; i++) n += a.charCodeAt(i) + text.charCodeAt(i);
    let i = k;
    out += "x";
    for (let i = k; i < text.length; i++) n = (n * 3 + text.charCodeAt(i)) | 0;
  }
  return n + " " + out.length + " " + own.length;
}
function mixedown_index_var(text, m, other) {
  let n = 0,
    out = "";
  const own = [];
  const a = text.slice(0, m);
  for (let k = 0; k < 3; k++) {
    for (let i = 0; i < a.length; i++) n += a.charCodeAt(i) + (text[i] === "a" ? 1 : 2);
    let i = k;
    effects++;
    for (let i = k; i < text.length; i++) n = (n * 3 + (text[i] === "a" ? 1 : 2)) | 0;
  }
  return n + " " + out.length + " " + own.length;
}
function mixedown_index_own(text, m, other) {
  let n = 0,
    out = "";
  const own = [];
  const a = text.slice(0, m);
  for (let k = 0; k < 3; k++) {
    for (let i = 0; i < a.length; i++) n += a.charCodeAt(i) + (text[i] === "a" ? 1 : 2);
    let i = k;
    own.push(n);
    for (let i = k; i < text.length; i++) n = (n * 3 + (text[i] === "a" ? 1 : 2)) | 0;
  }
  return n + " " + out.length + " " + own.length;
}
function mixedown_index_text(text, m, other) {
  let n = 0,
    out = "";
  const own = [];
  const a = text.slice(0, m);
  for (let k = 0; k < 3; k++) {
    for (let i = 0; i < a.length; i++) n += a.charCodeAt(i) + (text[i] === "a" ? 1 : 2);
    let i = k;
    out += "x";
    for (let i = k; i < text.length; i++) n = (n * 3 + (text[i] === "a" ? 1 : 2)) | 0;
  }
  return n + " " + out.length + " " + own.length;
}
function tried_code_var(text, m, other) {
  let n = 0,
    out = "";
  const own = [];
  try {
    for (let i = 0; i < text.length; i++) {
      effects++;
      if (i >= m) n += text.charCodeAt(i);
      if (i > 20) throw n;
    }
  } catch (e) {
    n = -e;
  }
  return n + " " + out.length + " " + own.length;
}
function tried_code_own(text, m, other) {
  let n = 0,
    out = "";
  const own = [];
  try {
    for (let i = 0; i < text.length; i++) {
      own.push(n);
      if (i >= m) n += text.charCodeAt(i);
      if (i > 20) throw n;
    }
  } catch (e) {
    n = -e;
  }
  return n + " " + out.length + " " + own.length;
}
function tried_code_text(text, m, other) {
  let n = 0,
    out = "";
  const own = [];
  try {
    for (let i = 0; i < text.length; i++) {
      out += "x";
      if (i >= m) n += text.charCodeAt(i);
      if (i > 20) throw n;
    }
  } catch (e) {
    n = -e;
  }
  return n + " " + out.length + " " + own.length;
}
function tried_index_var(text, m, other) {
  let n = 0,
    out = "";
  const own = [];
  try {
    for (let i = 0; i < text.length; i++) {
      effects++;
      if (i >= m) n += text[i] === "a" ? 1 : 2;
      if (i > 20) throw n;
    }
  } catch (e) {
    n = -e;
  }
  return n + " " + out.length + " " + own.length;
}
function tried_index_own(text, m, other) {
  let n = 0,
    out = "";
  const own = [];
  try {
    for (let i = 0; i < text.length; i++) {
      own.push(n);
      if (i >= m) n += text[i] === "a" ? 1 : 2;
      if (i > 20) throw n;
    }
  } catch (e) {
    n = -e;
  }
  return n + " " + out.length + " " + own.length;
}
function tried_index_text(text, m, other) {
  let n = 0,
    out = "";
  const own = [];
  try {
    for (let i = 0; i < text.length; i++) {
      out += "x";
      if (i >= m) n += text[i] === "a" ? 1 : 2;
      if (i > 20) throw n;
    }
  } catch (e) {
    n = -e;
  }
  return n + " " + out.length + " " + own.length;
}
let delay = 0;
const late = i => i & 1;
const fs = {
  plain_code_var,
  plain_code_own,
  plain_code_text,
  plain_index_var,
  plain_index_own,
  plain_index_text,
  first_code_var,
  first_code_own,
  first_code_text,
  first_index_var,
  first_index_own,
  first_index_text,
  branch_code_var,
  branch_code_own,
  branch_code_text,
  branch_index_var,
  branch_index_own,
  branch_index_text,
  other_code_var,
  other_code_own,
  other_code_text,
  other_index_var,
  other_index_own,
  other_index_text,
  skip_code_var,
  skip_code_own,
  skip_code_text,
  skip_index_var,
  skip_index_own,
  skip_index_text,
  nested_code_var,
  nested_code_own,
  nested_code_text,
  nested_index_var,
  nested_index_own,
  nested_index_text,
  bound_code_var,
  bound_code_own,
  bound_code_text,
  bound_index_var,
  bound_index_own,
  bound_index_text,
  invariant_code_var,
  invariant_code_own,
  invariant_code_text,
  invariant_index_var,
  invariant_index_own,
  invariant_index_text,
  listed_code_var,
  listed_code_own,
  listed_code_text,
  listed_index_var,
  listed_index_own,
  listed_index_text,
  while_code_var,
  while_code_own,
  while_code_text,
  while_index_var,
  while_index_own,
  while_index_text,
  header_code_var,
  header_code_own,
  header_code_text,
  header_index_var,
  header_index_own,
  header_index_text,
  scan_code_var,
  scan_code_own,
  scan_code_text,
  scan_index_var,
  scan_index_own,
  scan_index_text,
  do_code_var,
  do_code_own,
  do_code_text,
  do_index_var,
  do_index_own,
  do_index_text,
  left_code_var,
  left_code_own,
  left_code_text,
  left_index_var,
  left_index_own,
  left_index_text,
  leftlate_code_var,
  leftlate_code_own,
  leftlate_code_text,
  leftlate_index_var,
  leftlate_index_own,
  leftlate_index_text,
  three_code_var,
  three_code_own,
  three_code_text,
  three_index_var,
  three_index_own,
  three_index_text,
  twice_code_var,
  twice_code_own,
  twice_code_text,
  twice_index_var,
  twice_index_own,
  twice_index_text,
  pair_code_var,
  pair_code_own,
  pair_code_text,
  pair_index_var,
  pair_index_own,
  pair_index_text,
  mixed_code_var,
  mixed_code_own,
  mixed_code_text,
  mixed_index_var,
  mixed_index_own,
  mixed_index_text,
  mixedin_code_var,
  mixedin_code_own,
  mixedin_code_text,
  mixedin_index_var,
  mixedin_index_own,
  mixedin_index_text,
  mixedlast_code_var,
  mixedlast_code_own,
  mixedlast_code_text,
  mixedlast_index_var,
  mixedlast_index_own,
  mixedlast_index_text,
  mixedown_code_var,
  mixedown_code_own,
  mixedown_code_text,
  mixedown_index_var,
  mixedown_index_own,
  mixedown_index_text,
  tried_code_var,
  tried_code_own,
  tried_code_text,
  tried_index_var,
  tried_index_own,
  tried_index_text,
};
for (const name in fs)
  for (const m of [0, 1, 2, 5]) {
    let i = 0;
    for (const text of inputs()) {
      effects = steps = 0;
      box.n = 0;
      list.length = 0;
      box.on = (i++ & 3) !== 3;
      let r;
      try {
        r = fs[name](text, m, "ab");
      } catch (e) {
        r = e.name + e.message;
      }
      say(name + m + " " + r + " " + effects + " " + steps + " " + box.n + " " + list.length);
    }
  }
console.log("sum", lines, hash);
