// Element methods under k === 2 ? -0 : k in loops, over lists of one function and lists that are handed in.
function show(x) {
  return Array.isArray(x)
    ? "[" + x.length + ":" + Array.from(x, show).join() + "]"
    : typeof x === "number"
      ? Object.is(x, -0)
        ? "-0"
        : String(x)
      : typeof x === "object" && x !== null
        ? "o" + x.x
        : typeof x + String(x);
}
function f0_0(n) {
  const list = [1, 2, 3, 4];
  let answer = "";
  for (let k = 0; k < n; k++) {
    answer += show(list.at(k === 2 ? -0 : k));
    answer += show(list.slice(k === 2 ? -0 : k));
    answer += show(list.slice(0, k === 2 ? -0 : k));
    answer += show(list.lastIndexOf(3, k === 2 ? -0 : k));
    answer += show(list.indexOf(3, k === 2 ? -0 : k));
    answer += show(list.includes(3, k === 2 ? -0 : k));
    try {
      answer += show(list.with(k === 2 ? -0 : k, 9));
    } catch (e) {
      answer += e.constructor.name;
    }
    answer += show(list.slice().splice(k === 2 ? -0 : k, 1));
    {
      const p = list.at(k === 2 ? -0 : k);
      answer += p === undefined ? "u" : typeof p;
    }
    answer += show(list.at(k === 2 ? -0 : k) + list.at(-1));
    answer += ";";
  }
  return answer;
}
function f0_1(n) {
  const list = [1, 2, 3, 4];
  let answer = "";
  for (let k = 0; k < n; k++) {
    answer += show(list.at(k === 2 ? -0 : k));
    answer += show(list.slice(k === 2 ? -0 : k));
    answer += show(list.slice(0, k === 2 ? -0 : k));
    answer += show(list.lastIndexOf(3, k === 2 ? -0 : k));
    answer += show(list.indexOf(3, k === 2 ? -0 : k));
    answer += show(list.includes(3, k === 2 ? -0 : k));
    try {
      answer += show(list.with(k === 2 ? -0 : k, 9));
    } catch (e) {
      answer += e.constructor.name;
    }
    answer += show(list.slice().splice(k === 2 ? -0 : k, 1));
    {
      const p = list.at(k === 2 ? -0 : k);
      answer += p === undefined ? "u" : typeof p;
    }
    answer += show(list.at(k === 2 ? -0 : k) + list.at(-1));
    answer += ";";
    if (k === 1) list.push(k);
  }
  return answer;
}
function f0_2(n) {
  const list = [1, 2, 3, 4];
  let answer = "";
  for (let k = 0; k < n; k++) {
    answer += show(list.at(k === 2 ? -0 : k));
    answer += show(list.slice(k === 2 ? -0 : k));
    answer += show(list.slice(0, k === 2 ? -0 : k));
    answer += show(list.lastIndexOf(3, k === 2 ? -0 : k));
    answer += show(list.indexOf(3, k === 2 ? -0 : k));
    answer += show(list.includes(3, k === 2 ? -0 : k));
    try {
      answer += show(list.with(k === 2 ? -0 : k, 9));
    } catch (e) {
      answer += e.constructor.name;
    }
    answer += show(list.slice().splice(k === 2 ? -0 : k, 1));
    {
      const p = list.at(k === 2 ? -0 : k);
      answer += p === undefined ? "u" : typeof p;
    }
    answer += show(list.at(k === 2 ? -0 : k) + list.at(-1));
    answer += ";";
    if (k === 1) delete list[1];
  }
  return answer;
}
function f0_3(n) {
  const list = [1, 2, 3, 4];
  let answer = "";
  for (let k = 0; k < n; k++) {
    answer += show(list.at(k === 2 ? -0 : k));
    answer += show(list.slice(k === 2 ? -0 : k));
    answer += show(list.slice(0, k === 2 ? -0 : k));
    answer += show(list.lastIndexOf(3, k === 2 ? -0 : k));
    answer += show(list.indexOf(3, k === 2 ? -0 : k));
    answer += show(list.includes(3, k === 2 ? -0 : k));
    try {
      answer += show(list.with(k === 2 ? -0 : k, 9));
    } catch (e) {
      answer += e.constructor.name;
    }
    answer += show(list.slice().splice(k === 2 ? -0 : k, 1));
    {
      const p = list.at(k === 2 ? -0 : k);
      answer += p === undefined ? "u" : typeof p;
    }
    answer += show(list.at(k === 2 ? -0 : k) + list.at(-1));
    answer += ";";
    if (k === 1) list.length = 2;
  }
  return answer;
}
function f0_4(n) {
  const list = [1, 2, 3, 4];
  let answer = "";
  for (let k = 0; k < n; k++) {
    answer += show(list.at(k === 2 ? -0 : k));
    answer += show(list.slice(k === 2 ? -0 : k));
    answer += show(list.slice(0, k === 2 ? -0 : k));
    answer += show(list.lastIndexOf(3, k === 2 ? -0 : k));
    answer += show(list.indexOf(3, k === 2 ? -0 : k));
    answer += show(list.includes(3, k === 2 ? -0 : k));
    try {
      answer += show(list.with(k === 2 ? -0 : k, 9));
    } catch (e) {
      answer += e.constructor.name;
    }
    answer += show(list.slice().splice(k === 2 ? -0 : k, 1));
    {
      const p = list.at(k === 2 ? -0 : k);
      answer += p === undefined ? "u" : typeof p;
    }
    answer += show(list.at(k === 2 ? -0 : k) + list.at(-1));
    answer += ";";
    if (k === 1) list[6] = 0.5;
  }
  return answer;
}
function f0_5(n) {
  const list = [1, 2, 3, 4];
  let answer = "";
  for (let k = 0; k < n; k++) {
    answer += show(list.at(k === 2 ? -0 : k));
    answer += show(list.slice(k === 2 ? -0 : k));
    answer += show(list.slice(0, k === 2 ? -0 : k));
    answer += show(list.lastIndexOf(3, k === 2 ? -0 : k));
    answer += show(list.indexOf(3, k === 2 ? -0 : k));
    answer += show(list.includes(3, k === 2 ? -0 : k));
    try {
      answer += show(list.with(k === 2 ? -0 : k, 9));
    } catch (e) {
      answer += e.constructor.name;
    }
    answer += show(list.slice().splice(k === 2 ? -0 : k, 1));
    {
      const p = list.at(k === 2 ? -0 : k);
      answer += p === undefined ? "u" : typeof p;
    }
    answer += show(list.at(k === 2 ? -0 : k) + list.at(-1));
    answer += ";";
    if (k === 2) list[0] = "t";
  }
  return answer;
}
function f0_6(n) {
  const list = [1, 2, 3, 4];
  let answer = "";
  for (let k = 0; k < n; k++) {
    answer += show(list.at(k === 2 ? -0 : k));
    answer += show(list.slice(k === 2 ? -0 : k));
    answer += show(list.slice(0, k === 2 ? -0 : k));
    answer += show(list.lastIndexOf(3, k === 2 ? -0 : k));
    answer += show(list.indexOf(3, k === 2 ? -0 : k));
    answer += show(list.includes(3, k === 2 ? -0 : k));
    try {
      answer += show(list.with(k === 2 ? -0 : k, 9));
    } catch (e) {
      answer += e.constructor.name;
    }
    answer += show(list.slice().splice(k === 2 ? -0 : k, 1));
    {
      const p = list.at(k === 2 ? -0 : k);
      answer += p === undefined ? "u" : typeof p;
    }
    answer += show(list.at(k === 2 ? -0 : k) + list.at(-1));
    answer += ";";
    if (k === 1) list.pop();
  }
  return answer;
}
function f1_0(n) {
  const list = [1.5, 2.5, 3, 4.5];
  let answer = "";
  for (let k = 0; k < n; k++) {
    answer += show(list.at(k === 2 ? -0 : k));
    answer += show(list.slice(k === 2 ? -0 : k));
    answer += show(list.slice(0, k === 2 ? -0 : k));
    answer += show(list.lastIndexOf(3, k === 2 ? -0 : k));
    answer += show(list.indexOf(3, k === 2 ? -0 : k));
    answer += show(list.includes(3, k === 2 ? -0 : k));
    try {
      answer += show(list.with(k === 2 ? -0 : k, 9));
    } catch (e) {
      answer += e.constructor.name;
    }
    answer += show(list.slice().splice(k === 2 ? -0 : k, 1));
    {
      const p = list.at(k === 2 ? -0 : k);
      answer += p === undefined ? "u" : typeof p;
    }
    answer += show(list.at(k === 2 ? -0 : k) + list.at(-1));
    answer += ";";
  }
  return answer;
}
function f1_1(n) {
  const list = [1.5, 2.5, 3, 4.5];
  let answer = "";
  for (let k = 0; k < n; k++) {
    answer += show(list.at(k === 2 ? -0 : k));
    answer += show(list.slice(k === 2 ? -0 : k));
    answer += show(list.slice(0, k === 2 ? -0 : k));
    answer += show(list.lastIndexOf(3, k === 2 ? -0 : k));
    answer += show(list.indexOf(3, k === 2 ? -0 : k));
    answer += show(list.includes(3, k === 2 ? -0 : k));
    try {
      answer += show(list.with(k === 2 ? -0 : k, 9));
    } catch (e) {
      answer += e.constructor.name;
    }
    answer += show(list.slice().splice(k === 2 ? -0 : k, 1));
    {
      const p = list.at(k === 2 ? -0 : k);
      answer += p === undefined ? "u" : typeof p;
    }
    answer += show(list.at(k === 2 ? -0 : k) + list.at(-1));
    answer += ";";
    if (k === 1) list.push(k);
  }
  return answer;
}
function f1_2(n) {
  const list = [1.5, 2.5, 3, 4.5];
  let answer = "";
  for (let k = 0; k < n; k++) {
    answer += show(list.at(k === 2 ? -0 : k));
    answer += show(list.slice(k === 2 ? -0 : k));
    answer += show(list.slice(0, k === 2 ? -0 : k));
    answer += show(list.lastIndexOf(3, k === 2 ? -0 : k));
    answer += show(list.indexOf(3, k === 2 ? -0 : k));
    answer += show(list.includes(3, k === 2 ? -0 : k));
    try {
      answer += show(list.with(k === 2 ? -0 : k, 9));
    } catch (e) {
      answer += e.constructor.name;
    }
    answer += show(list.slice().splice(k === 2 ? -0 : k, 1));
    {
      const p = list.at(k === 2 ? -0 : k);
      answer += p === undefined ? "u" : typeof p;
    }
    answer += show(list.at(k === 2 ? -0 : k) + list.at(-1));
    answer += ";";
    if (k === 1) delete list[1];
  }
  return answer;
}
function f1_3(n) {
  const list = [1.5, 2.5, 3, 4.5];
  let answer = "";
  for (let k = 0; k < n; k++) {
    answer += show(list.at(k === 2 ? -0 : k));
    answer += show(list.slice(k === 2 ? -0 : k));
    answer += show(list.slice(0, k === 2 ? -0 : k));
    answer += show(list.lastIndexOf(3, k === 2 ? -0 : k));
    answer += show(list.indexOf(3, k === 2 ? -0 : k));
    answer += show(list.includes(3, k === 2 ? -0 : k));
    try {
      answer += show(list.with(k === 2 ? -0 : k, 9));
    } catch (e) {
      answer += e.constructor.name;
    }
    answer += show(list.slice().splice(k === 2 ? -0 : k, 1));
    {
      const p = list.at(k === 2 ? -0 : k);
      answer += p === undefined ? "u" : typeof p;
    }
    answer += show(list.at(k === 2 ? -0 : k) + list.at(-1));
    answer += ";";
    if (k === 1) list.length = 2;
  }
  return answer;
}
function f1_4(n) {
  const list = [1.5, 2.5, 3, 4.5];
  let answer = "";
  for (let k = 0; k < n; k++) {
    answer += show(list.at(k === 2 ? -0 : k));
    answer += show(list.slice(k === 2 ? -0 : k));
    answer += show(list.slice(0, k === 2 ? -0 : k));
    answer += show(list.lastIndexOf(3, k === 2 ? -0 : k));
    answer += show(list.indexOf(3, k === 2 ? -0 : k));
    answer += show(list.includes(3, k === 2 ? -0 : k));
    try {
      answer += show(list.with(k === 2 ? -0 : k, 9));
    } catch (e) {
      answer += e.constructor.name;
    }
    answer += show(list.slice().splice(k === 2 ? -0 : k, 1));
    {
      const p = list.at(k === 2 ? -0 : k);
      answer += p === undefined ? "u" : typeof p;
    }
    answer += show(list.at(k === 2 ? -0 : k) + list.at(-1));
    answer += ";";
    if (k === 1) list[6] = 0.5;
  }
  return answer;
}
function f1_5(n) {
  const list = [1.5, 2.5, 3, 4.5];
  let answer = "";
  for (let k = 0; k < n; k++) {
    answer += show(list.at(k === 2 ? -0 : k));
    answer += show(list.slice(k === 2 ? -0 : k));
    answer += show(list.slice(0, k === 2 ? -0 : k));
    answer += show(list.lastIndexOf(3, k === 2 ? -0 : k));
    answer += show(list.indexOf(3, k === 2 ? -0 : k));
    answer += show(list.includes(3, k === 2 ? -0 : k));
    try {
      answer += show(list.with(k === 2 ? -0 : k, 9));
    } catch (e) {
      answer += e.constructor.name;
    }
    answer += show(list.slice().splice(k === 2 ? -0 : k, 1));
    {
      const p = list.at(k === 2 ? -0 : k);
      answer += p === undefined ? "u" : typeof p;
    }
    answer += show(list.at(k === 2 ? -0 : k) + list.at(-1));
    answer += ";";
    if (k === 2) list[0] = "t";
  }
  return answer;
}
function f1_6(n) {
  const list = [1.5, 2.5, 3, 4.5];
  let answer = "";
  for (let k = 0; k < n; k++) {
    answer += show(list.at(k === 2 ? -0 : k));
    answer += show(list.slice(k === 2 ? -0 : k));
    answer += show(list.slice(0, k === 2 ? -0 : k));
    answer += show(list.lastIndexOf(3, k === 2 ? -0 : k));
    answer += show(list.indexOf(3, k === 2 ? -0 : k));
    answer += show(list.includes(3, k === 2 ? -0 : k));
    try {
      answer += show(list.with(k === 2 ? -0 : k, 9));
    } catch (e) {
      answer += e.constructor.name;
    }
    answer += show(list.slice().splice(k === 2 ? -0 : k, 1));
    {
      const p = list.at(k === 2 ? -0 : k);
      answer += p === undefined ? "u" : typeof p;
    }
    answer += show(list.at(k === 2 ? -0 : k) + list.at(-1));
    answer += ";";
    if (k === 1) list.pop();
  }
  return answer;
}
function f2_0(n) {
  const list = ["a", "b", 3];
  let answer = "";
  for (let k = 0; k < n; k++) {
    answer += show(list.at(k === 2 ? -0 : k));
    answer += show(list.slice(k === 2 ? -0 : k));
    answer += show(list.slice(0, k === 2 ? -0 : k));
    answer += show(list.lastIndexOf(3, k === 2 ? -0 : k));
    answer += show(list.indexOf(3, k === 2 ? -0 : k));
    answer += show(list.includes(3, k === 2 ? -0 : k));
    try {
      answer += show(list.with(k === 2 ? -0 : k, 9));
    } catch (e) {
      answer += e.constructor.name;
    }
    answer += show(list.slice().splice(k === 2 ? -0 : k, 1));
    {
      const p = list.at(k === 2 ? -0 : k);
      answer += p === undefined ? "u" : typeof p;
    }
    answer += show(list.at(k === 2 ? -0 : k) + list.at(-1));
    answer += ";";
  }
  return answer;
}
function f2_1(n) {
  const list = ["a", "b", 3];
  let answer = "";
  for (let k = 0; k < n; k++) {
    answer += show(list.at(k === 2 ? -0 : k));
    answer += show(list.slice(k === 2 ? -0 : k));
    answer += show(list.slice(0, k === 2 ? -0 : k));
    answer += show(list.lastIndexOf(3, k === 2 ? -0 : k));
    answer += show(list.indexOf(3, k === 2 ? -0 : k));
    answer += show(list.includes(3, k === 2 ? -0 : k));
    try {
      answer += show(list.with(k === 2 ? -0 : k, 9));
    } catch (e) {
      answer += e.constructor.name;
    }
    answer += show(list.slice().splice(k === 2 ? -0 : k, 1));
    {
      const p = list.at(k === 2 ? -0 : k);
      answer += p === undefined ? "u" : typeof p;
    }
    answer += show(list.at(k === 2 ? -0 : k) + list.at(-1));
    answer += ";";
    if (k === 1) list.push(k);
  }
  return answer;
}
function f2_2(n) {
  const list = ["a", "b", 3];
  let answer = "";
  for (let k = 0; k < n; k++) {
    answer += show(list.at(k === 2 ? -0 : k));
    answer += show(list.slice(k === 2 ? -0 : k));
    answer += show(list.slice(0, k === 2 ? -0 : k));
    answer += show(list.lastIndexOf(3, k === 2 ? -0 : k));
    answer += show(list.indexOf(3, k === 2 ? -0 : k));
    answer += show(list.includes(3, k === 2 ? -0 : k));
    try {
      answer += show(list.with(k === 2 ? -0 : k, 9));
    } catch (e) {
      answer += e.constructor.name;
    }
    answer += show(list.slice().splice(k === 2 ? -0 : k, 1));
    {
      const p = list.at(k === 2 ? -0 : k);
      answer += p === undefined ? "u" : typeof p;
    }
    answer += show(list.at(k === 2 ? -0 : k) + list.at(-1));
    answer += ";";
    if (k === 1) delete list[1];
  }
  return answer;
}
function f2_3(n) {
  const list = ["a", "b", 3];
  let answer = "";
  for (let k = 0; k < n; k++) {
    answer += show(list.at(k === 2 ? -0 : k));
    answer += show(list.slice(k === 2 ? -0 : k));
    answer += show(list.slice(0, k === 2 ? -0 : k));
    answer += show(list.lastIndexOf(3, k === 2 ? -0 : k));
    answer += show(list.indexOf(3, k === 2 ? -0 : k));
    answer += show(list.includes(3, k === 2 ? -0 : k));
    try {
      answer += show(list.with(k === 2 ? -0 : k, 9));
    } catch (e) {
      answer += e.constructor.name;
    }
    answer += show(list.slice().splice(k === 2 ? -0 : k, 1));
    {
      const p = list.at(k === 2 ? -0 : k);
      answer += p === undefined ? "u" : typeof p;
    }
    answer += show(list.at(k === 2 ? -0 : k) + list.at(-1));
    answer += ";";
    if (k === 1) list.length = 2;
  }
  return answer;
}
function f2_4(n) {
  const list = ["a", "b", 3];
  let answer = "";
  for (let k = 0; k < n; k++) {
    answer += show(list.at(k === 2 ? -0 : k));
    answer += show(list.slice(k === 2 ? -0 : k));
    answer += show(list.slice(0, k === 2 ? -0 : k));
    answer += show(list.lastIndexOf(3, k === 2 ? -0 : k));
    answer += show(list.indexOf(3, k === 2 ? -0 : k));
    answer += show(list.includes(3, k === 2 ? -0 : k));
    try {
      answer += show(list.with(k === 2 ? -0 : k, 9));
    } catch (e) {
      answer += e.constructor.name;
    }
    answer += show(list.slice().splice(k === 2 ? -0 : k, 1));
    {
      const p = list.at(k === 2 ? -0 : k);
      answer += p === undefined ? "u" : typeof p;
    }
    answer += show(list.at(k === 2 ? -0 : k) + list.at(-1));
    answer += ";";
    if (k === 1) list[6] = 0.5;
  }
  return answer;
}
function f2_5(n) {
  const list = ["a", "b", 3];
  let answer = "";
  for (let k = 0; k < n; k++) {
    answer += show(list.at(k === 2 ? -0 : k));
    answer += show(list.slice(k === 2 ? -0 : k));
    answer += show(list.slice(0, k === 2 ? -0 : k));
    answer += show(list.lastIndexOf(3, k === 2 ? -0 : k));
    answer += show(list.indexOf(3, k === 2 ? -0 : k));
    answer += show(list.includes(3, k === 2 ? -0 : k));
    try {
      answer += show(list.with(k === 2 ? -0 : k, 9));
    } catch (e) {
      answer += e.constructor.name;
    }
    answer += show(list.slice().splice(k === 2 ? -0 : k, 1));
    {
      const p = list.at(k === 2 ? -0 : k);
      answer += p === undefined ? "u" : typeof p;
    }
    answer += show(list.at(k === 2 ? -0 : k) + list.at(-1));
    answer += ";";
    if (k === 2) list[0] = "t";
  }
  return answer;
}
function f2_6(n) {
  const list = ["a", "b", 3];
  let answer = "";
  for (let k = 0; k < n; k++) {
    answer += show(list.at(k === 2 ? -0 : k));
    answer += show(list.slice(k === 2 ? -0 : k));
    answer += show(list.slice(0, k === 2 ? -0 : k));
    answer += show(list.lastIndexOf(3, k === 2 ? -0 : k));
    answer += show(list.indexOf(3, k === 2 ? -0 : k));
    answer += show(list.includes(3, k === 2 ? -0 : k));
    try {
      answer += show(list.with(k === 2 ? -0 : k, 9));
    } catch (e) {
      answer += e.constructor.name;
    }
    answer += show(list.slice().splice(k === 2 ? -0 : k, 1));
    {
      const p = list.at(k === 2 ? -0 : k);
      answer += p === undefined ? "u" : typeof p;
    }
    answer += show(list.at(k === 2 ? -0 : k) + list.at(-1));
    answer += ";";
    if (k === 1) list.pop();
  }
  return answer;
}
function f3_0(n) {
  const list = [1, , 3, , 5];
  let answer = "";
  for (let k = 0; k < n; k++) {
    answer += show(list.at(k === 2 ? -0 : k));
    answer += show(list.slice(k === 2 ? -0 : k));
    answer += show(list.slice(0, k === 2 ? -0 : k));
    answer += show(list.lastIndexOf(3, k === 2 ? -0 : k));
    answer += show(list.indexOf(3, k === 2 ? -0 : k));
    answer += show(list.includes(3, k === 2 ? -0 : k));
    try {
      answer += show(list.with(k === 2 ? -0 : k, 9));
    } catch (e) {
      answer += e.constructor.name;
    }
    answer += show(list.slice().splice(k === 2 ? -0 : k, 1));
    {
      const p = list.at(k === 2 ? -0 : k);
      answer += p === undefined ? "u" : typeof p;
    }
    answer += show(list.at(k === 2 ? -0 : k) + list.at(-1));
    answer += ";";
  }
  return answer;
}
function f3_1(n) {
  const list = [1, , 3, , 5];
  let answer = "";
  for (let k = 0; k < n; k++) {
    answer += show(list.at(k === 2 ? -0 : k));
    answer += show(list.slice(k === 2 ? -0 : k));
    answer += show(list.slice(0, k === 2 ? -0 : k));
    answer += show(list.lastIndexOf(3, k === 2 ? -0 : k));
    answer += show(list.indexOf(3, k === 2 ? -0 : k));
    answer += show(list.includes(3, k === 2 ? -0 : k));
    try {
      answer += show(list.with(k === 2 ? -0 : k, 9));
    } catch (e) {
      answer += e.constructor.name;
    }
    answer += show(list.slice().splice(k === 2 ? -0 : k, 1));
    {
      const p = list.at(k === 2 ? -0 : k);
      answer += p === undefined ? "u" : typeof p;
    }
    answer += show(list.at(k === 2 ? -0 : k) + list.at(-1));
    answer += ";";
    if (k === 1) list.push(k);
  }
  return answer;
}
function f3_2(n) {
  const list = [1, , 3, , 5];
  let answer = "";
  for (let k = 0; k < n; k++) {
    answer += show(list.at(k === 2 ? -0 : k));
    answer += show(list.slice(k === 2 ? -0 : k));
    answer += show(list.slice(0, k === 2 ? -0 : k));
    answer += show(list.lastIndexOf(3, k === 2 ? -0 : k));
    answer += show(list.indexOf(3, k === 2 ? -0 : k));
    answer += show(list.includes(3, k === 2 ? -0 : k));
    try {
      answer += show(list.with(k === 2 ? -0 : k, 9));
    } catch (e) {
      answer += e.constructor.name;
    }
    answer += show(list.slice().splice(k === 2 ? -0 : k, 1));
    {
      const p = list.at(k === 2 ? -0 : k);
      answer += p === undefined ? "u" : typeof p;
    }
    answer += show(list.at(k === 2 ? -0 : k) + list.at(-1));
    answer += ";";
    if (k === 1) delete list[1];
  }
  return answer;
}
function f3_3(n) {
  const list = [1, , 3, , 5];
  let answer = "";
  for (let k = 0; k < n; k++) {
    answer += show(list.at(k === 2 ? -0 : k));
    answer += show(list.slice(k === 2 ? -0 : k));
    answer += show(list.slice(0, k === 2 ? -0 : k));
    answer += show(list.lastIndexOf(3, k === 2 ? -0 : k));
    answer += show(list.indexOf(3, k === 2 ? -0 : k));
    answer += show(list.includes(3, k === 2 ? -0 : k));
    try {
      answer += show(list.with(k === 2 ? -0 : k, 9));
    } catch (e) {
      answer += e.constructor.name;
    }
    answer += show(list.slice().splice(k === 2 ? -0 : k, 1));
    {
      const p = list.at(k === 2 ? -0 : k);
      answer += p === undefined ? "u" : typeof p;
    }
    answer += show(list.at(k === 2 ? -0 : k) + list.at(-1));
    answer += ";";
    if (k === 1) list.length = 2;
  }
  return answer;
}
function f3_4(n) {
  const list = [1, , 3, , 5];
  let answer = "";
  for (let k = 0; k < n; k++) {
    answer += show(list.at(k === 2 ? -0 : k));
    answer += show(list.slice(k === 2 ? -0 : k));
    answer += show(list.slice(0, k === 2 ? -0 : k));
    answer += show(list.lastIndexOf(3, k === 2 ? -0 : k));
    answer += show(list.indexOf(3, k === 2 ? -0 : k));
    answer += show(list.includes(3, k === 2 ? -0 : k));
    try {
      answer += show(list.with(k === 2 ? -0 : k, 9));
    } catch (e) {
      answer += e.constructor.name;
    }
    answer += show(list.slice().splice(k === 2 ? -0 : k, 1));
    {
      const p = list.at(k === 2 ? -0 : k);
      answer += p === undefined ? "u" : typeof p;
    }
    answer += show(list.at(k === 2 ? -0 : k) + list.at(-1));
    answer += ";";
    if (k === 1) list[6] = 0.5;
  }
  return answer;
}
function f3_5(n) {
  const list = [1, , 3, , 5];
  let answer = "";
  for (let k = 0; k < n; k++) {
    answer += show(list.at(k === 2 ? -0 : k));
    answer += show(list.slice(k === 2 ? -0 : k));
    answer += show(list.slice(0, k === 2 ? -0 : k));
    answer += show(list.lastIndexOf(3, k === 2 ? -0 : k));
    answer += show(list.indexOf(3, k === 2 ? -0 : k));
    answer += show(list.includes(3, k === 2 ? -0 : k));
    try {
      answer += show(list.with(k === 2 ? -0 : k, 9));
    } catch (e) {
      answer += e.constructor.name;
    }
    answer += show(list.slice().splice(k === 2 ? -0 : k, 1));
    {
      const p = list.at(k === 2 ? -0 : k);
      answer += p === undefined ? "u" : typeof p;
    }
    answer += show(list.at(k === 2 ? -0 : k) + list.at(-1));
    answer += ";";
    if (k === 2) list[0] = "t";
  }
  return answer;
}
function f3_6(n) {
  const list = [1, , 3, , 5];
  let answer = "";
  for (let k = 0; k < n; k++) {
    answer += show(list.at(k === 2 ? -0 : k));
    answer += show(list.slice(k === 2 ? -0 : k));
    answer += show(list.slice(0, k === 2 ? -0 : k));
    answer += show(list.lastIndexOf(3, k === 2 ? -0 : k));
    answer += show(list.indexOf(3, k === 2 ? -0 : k));
    answer += show(list.includes(3, k === 2 ? -0 : k));
    try {
      answer += show(list.with(k === 2 ? -0 : k, 9));
    } catch (e) {
      answer += e.constructor.name;
    }
    answer += show(list.slice().splice(k === 2 ? -0 : k, 1));
    {
      const p = list.at(k === 2 ? -0 : k);
      answer += p === undefined ? "u" : typeof p;
    }
    answer += show(list.at(k === 2 ? -0 : k) + list.at(-1));
    answer += ";";
    if (k === 1) list.pop();
  }
  return answer;
}
function f4_0(n) {
  const list = [{ x: 1 }, { x: 2 }];
  let answer = "";
  for (let k = 0; k < n; k++) {
    answer += show(list.at(k === 2 ? -0 : k));
    answer += show(list.slice(k === 2 ? -0 : k));
    answer += show(list.slice(0, k === 2 ? -0 : k));
    answer += show(list.lastIndexOf(3, k === 2 ? -0 : k));
    answer += show(list.indexOf(3, k === 2 ? -0 : k));
    answer += show(list.includes(3, k === 2 ? -0 : k));
    try {
      answer += show(list.with(k === 2 ? -0 : k, 9));
    } catch (e) {
      answer += e.constructor.name;
    }
    answer += show(list.slice().splice(k === 2 ? -0 : k, 1));
    {
      const p = list.at(k === 2 ? -0 : k);
      answer += p === undefined ? "u" : typeof p;
    }
    answer += show(list.at(k === 2 ? -0 : k) + list.at(-1));
    answer += ";";
  }
  return answer;
}
function f4_1(n) {
  const list = [{ x: 1 }, { x: 2 }];
  let answer = "";
  for (let k = 0; k < n; k++) {
    answer += show(list.at(k === 2 ? -0 : k));
    answer += show(list.slice(k === 2 ? -0 : k));
    answer += show(list.slice(0, k === 2 ? -0 : k));
    answer += show(list.lastIndexOf(3, k === 2 ? -0 : k));
    answer += show(list.indexOf(3, k === 2 ? -0 : k));
    answer += show(list.includes(3, k === 2 ? -0 : k));
    try {
      answer += show(list.with(k === 2 ? -0 : k, 9));
    } catch (e) {
      answer += e.constructor.name;
    }
    answer += show(list.slice().splice(k === 2 ? -0 : k, 1));
    {
      const p = list.at(k === 2 ? -0 : k);
      answer += p === undefined ? "u" : typeof p;
    }
    answer += show(list.at(k === 2 ? -0 : k) + list.at(-1));
    answer += ";";
    if (k === 1) list.push(k);
  }
  return answer;
}
function f4_2(n) {
  const list = [{ x: 1 }, { x: 2 }];
  let answer = "";
  for (let k = 0; k < n; k++) {
    answer += show(list.at(k === 2 ? -0 : k));
    answer += show(list.slice(k === 2 ? -0 : k));
    answer += show(list.slice(0, k === 2 ? -0 : k));
    answer += show(list.lastIndexOf(3, k === 2 ? -0 : k));
    answer += show(list.indexOf(3, k === 2 ? -0 : k));
    answer += show(list.includes(3, k === 2 ? -0 : k));
    try {
      answer += show(list.with(k === 2 ? -0 : k, 9));
    } catch (e) {
      answer += e.constructor.name;
    }
    answer += show(list.slice().splice(k === 2 ? -0 : k, 1));
    {
      const p = list.at(k === 2 ? -0 : k);
      answer += p === undefined ? "u" : typeof p;
    }
    answer += show(list.at(k === 2 ? -0 : k) + list.at(-1));
    answer += ";";
    if (k === 1) delete list[1];
  }
  return answer;
}
function f4_3(n) {
  const list = [{ x: 1 }, { x: 2 }];
  let answer = "";
  for (let k = 0; k < n; k++) {
    answer += show(list.at(k === 2 ? -0 : k));
    answer += show(list.slice(k === 2 ? -0 : k));
    answer += show(list.slice(0, k === 2 ? -0 : k));
    answer += show(list.lastIndexOf(3, k === 2 ? -0 : k));
    answer += show(list.indexOf(3, k === 2 ? -0 : k));
    answer += show(list.includes(3, k === 2 ? -0 : k));
    try {
      answer += show(list.with(k === 2 ? -0 : k, 9));
    } catch (e) {
      answer += e.constructor.name;
    }
    answer += show(list.slice().splice(k === 2 ? -0 : k, 1));
    {
      const p = list.at(k === 2 ? -0 : k);
      answer += p === undefined ? "u" : typeof p;
    }
    answer += show(list.at(k === 2 ? -0 : k) + list.at(-1));
    answer += ";";
    if (k === 1) list.length = 2;
  }
  return answer;
}
function f4_4(n) {
  const list = [{ x: 1 }, { x: 2 }];
  let answer = "";
  for (let k = 0; k < n; k++) {
    answer += show(list.at(k === 2 ? -0 : k));
    answer += show(list.slice(k === 2 ? -0 : k));
    answer += show(list.slice(0, k === 2 ? -0 : k));
    answer += show(list.lastIndexOf(3, k === 2 ? -0 : k));
    answer += show(list.indexOf(3, k === 2 ? -0 : k));
    answer += show(list.includes(3, k === 2 ? -0 : k));
    try {
      answer += show(list.with(k === 2 ? -0 : k, 9));
    } catch (e) {
      answer += e.constructor.name;
    }
    answer += show(list.slice().splice(k === 2 ? -0 : k, 1));
    {
      const p = list.at(k === 2 ? -0 : k);
      answer += p === undefined ? "u" : typeof p;
    }
    answer += show(list.at(k === 2 ? -0 : k) + list.at(-1));
    answer += ";";
    if (k === 1) list[6] = 0.5;
  }
  return answer;
}
function f4_5(n) {
  const list = [{ x: 1 }, { x: 2 }];
  let answer = "";
  for (let k = 0; k < n; k++) {
    answer += show(list.at(k === 2 ? -0 : k));
    answer += show(list.slice(k === 2 ? -0 : k));
    answer += show(list.slice(0, k === 2 ? -0 : k));
    answer += show(list.lastIndexOf(3, k === 2 ? -0 : k));
    answer += show(list.indexOf(3, k === 2 ? -0 : k));
    answer += show(list.includes(3, k === 2 ? -0 : k));
    try {
      answer += show(list.with(k === 2 ? -0 : k, 9));
    } catch (e) {
      answer += e.constructor.name;
    }
    answer += show(list.slice().splice(k === 2 ? -0 : k, 1));
    {
      const p = list.at(k === 2 ? -0 : k);
      answer += p === undefined ? "u" : typeof p;
    }
    answer += show(list.at(k === 2 ? -0 : k) + list.at(-1));
    answer += ";";
    if (k === 2) list[0] = "t";
  }
  return answer;
}
function f4_6(n) {
  const list = [{ x: 1 }, { x: 2 }];
  let answer = "";
  for (let k = 0; k < n; k++) {
    answer += show(list.at(k === 2 ? -0 : k));
    answer += show(list.slice(k === 2 ? -0 : k));
    answer += show(list.slice(0, k === 2 ? -0 : k));
    answer += show(list.lastIndexOf(3, k === 2 ? -0 : k));
    answer += show(list.indexOf(3, k === 2 ? -0 : k));
    answer += show(list.includes(3, k === 2 ? -0 : k));
    try {
      answer += show(list.with(k === 2 ? -0 : k, 9));
    } catch (e) {
      answer += e.constructor.name;
    }
    answer += show(list.slice().splice(k === 2 ? -0 : k, 1));
    {
      const p = list.at(k === 2 ? -0 : k);
      answer += p === undefined ? "u" : typeof p;
    }
    answer += show(list.at(k === 2 ? -0 : k) + list.at(-1));
    answer += ";";
    if (k === 1) list.pop();
  }
  return answer;
}
function f5_0(n) {
  const list = [];
  let answer = "";
  for (let k = 0; k < n; k++) {
    answer += show(list.at(k === 2 ? -0 : k));
    answer += show(list.slice(k === 2 ? -0 : k));
    answer += show(list.slice(0, k === 2 ? -0 : k));
    answer += show(list.lastIndexOf(3, k === 2 ? -0 : k));
    answer += show(list.indexOf(3, k === 2 ? -0 : k));
    answer += show(list.includes(3, k === 2 ? -0 : k));
    try {
      answer += show(list.with(k === 2 ? -0 : k, 9));
    } catch (e) {
      answer += e.constructor.name;
    }
    answer += show(list.slice().splice(k === 2 ? -0 : k, 1));
    {
      const p = list.at(k === 2 ? -0 : k);
      answer += p === undefined ? "u" : typeof p;
    }
    answer += show(list.at(k === 2 ? -0 : k) + list.at(-1));
    answer += ";";
  }
  return answer;
}
function f5_1(n) {
  const list = [];
  let answer = "";
  for (let k = 0; k < n; k++) {
    answer += show(list.at(k === 2 ? -0 : k));
    answer += show(list.slice(k === 2 ? -0 : k));
    answer += show(list.slice(0, k === 2 ? -0 : k));
    answer += show(list.lastIndexOf(3, k === 2 ? -0 : k));
    answer += show(list.indexOf(3, k === 2 ? -0 : k));
    answer += show(list.includes(3, k === 2 ? -0 : k));
    try {
      answer += show(list.with(k === 2 ? -0 : k, 9));
    } catch (e) {
      answer += e.constructor.name;
    }
    answer += show(list.slice().splice(k === 2 ? -0 : k, 1));
    {
      const p = list.at(k === 2 ? -0 : k);
      answer += p === undefined ? "u" : typeof p;
    }
    answer += show(list.at(k === 2 ? -0 : k) + list.at(-1));
    answer += ";";
    if (k === 1) list.push(k);
  }
  return answer;
}
function f5_2(n) {
  const list = [];
  let answer = "";
  for (let k = 0; k < n; k++) {
    answer += show(list.at(k === 2 ? -0 : k));
    answer += show(list.slice(k === 2 ? -0 : k));
    answer += show(list.slice(0, k === 2 ? -0 : k));
    answer += show(list.lastIndexOf(3, k === 2 ? -0 : k));
    answer += show(list.indexOf(3, k === 2 ? -0 : k));
    answer += show(list.includes(3, k === 2 ? -0 : k));
    try {
      answer += show(list.with(k === 2 ? -0 : k, 9));
    } catch (e) {
      answer += e.constructor.name;
    }
    answer += show(list.slice().splice(k === 2 ? -0 : k, 1));
    {
      const p = list.at(k === 2 ? -0 : k);
      answer += p === undefined ? "u" : typeof p;
    }
    answer += show(list.at(k === 2 ? -0 : k) + list.at(-1));
    answer += ";";
    if (k === 1) delete list[1];
  }
  return answer;
}
function f5_3(n) {
  const list = [];
  let answer = "";
  for (let k = 0; k < n; k++) {
    answer += show(list.at(k === 2 ? -0 : k));
    answer += show(list.slice(k === 2 ? -0 : k));
    answer += show(list.slice(0, k === 2 ? -0 : k));
    answer += show(list.lastIndexOf(3, k === 2 ? -0 : k));
    answer += show(list.indexOf(3, k === 2 ? -0 : k));
    answer += show(list.includes(3, k === 2 ? -0 : k));
    try {
      answer += show(list.with(k === 2 ? -0 : k, 9));
    } catch (e) {
      answer += e.constructor.name;
    }
    answer += show(list.slice().splice(k === 2 ? -0 : k, 1));
    {
      const p = list.at(k === 2 ? -0 : k);
      answer += p === undefined ? "u" : typeof p;
    }
    answer += show(list.at(k === 2 ? -0 : k) + list.at(-1));
    answer += ";";
    if (k === 1) list.length = 2;
  }
  return answer;
}
function f5_4(n) {
  const list = [];
  let answer = "";
  for (let k = 0; k < n; k++) {
    answer += show(list.at(k === 2 ? -0 : k));
    answer += show(list.slice(k === 2 ? -0 : k));
    answer += show(list.slice(0, k === 2 ? -0 : k));
    answer += show(list.lastIndexOf(3, k === 2 ? -0 : k));
    answer += show(list.indexOf(3, k === 2 ? -0 : k));
    answer += show(list.includes(3, k === 2 ? -0 : k));
    try {
      answer += show(list.with(k === 2 ? -0 : k, 9));
    } catch (e) {
      answer += e.constructor.name;
    }
    answer += show(list.slice().splice(k === 2 ? -0 : k, 1));
    {
      const p = list.at(k === 2 ? -0 : k);
      answer += p === undefined ? "u" : typeof p;
    }
    answer += show(list.at(k === 2 ? -0 : k) + list.at(-1));
    answer += ";";
    if (k === 1) list[6] = 0.5;
  }
  return answer;
}
function f5_5(n) {
  const list = [];
  let answer = "";
  for (let k = 0; k < n; k++) {
    answer += show(list.at(k === 2 ? -0 : k));
    answer += show(list.slice(k === 2 ? -0 : k));
    answer += show(list.slice(0, k === 2 ? -0 : k));
    answer += show(list.lastIndexOf(3, k === 2 ? -0 : k));
    answer += show(list.indexOf(3, k === 2 ? -0 : k));
    answer += show(list.includes(3, k === 2 ? -0 : k));
    try {
      answer += show(list.with(k === 2 ? -0 : k, 9));
    } catch (e) {
      answer += e.constructor.name;
    }
    answer += show(list.slice().splice(k === 2 ? -0 : k, 1));
    {
      const p = list.at(k === 2 ? -0 : k);
      answer += p === undefined ? "u" : typeof p;
    }
    answer += show(list.at(k === 2 ? -0 : k) + list.at(-1));
    answer += ";";
    if (k === 2) list[0] = "t";
  }
  return answer;
}
function f5_6(n) {
  const list = [];
  let answer = "";
  for (let k = 0; k < n; k++) {
    answer += show(list.at(k === 2 ? -0 : k));
    answer += show(list.slice(k === 2 ? -0 : k));
    answer += show(list.slice(0, k === 2 ? -0 : k));
    answer += show(list.lastIndexOf(3, k === 2 ? -0 : k));
    answer += show(list.indexOf(3, k === 2 ? -0 : k));
    answer += show(list.includes(3, k === 2 ? -0 : k));
    try {
      answer += show(list.with(k === 2 ? -0 : k, 9));
    } catch (e) {
      answer += e.constructor.name;
    }
    answer += show(list.slice().splice(k === 2 ? -0 : k, 1));
    {
      const p = list.at(k === 2 ? -0 : k);
      answer += p === undefined ? "u" : typeof p;
    }
    answer += show(list.at(k === 2 ? -0 : k) + list.at(-1));
    answer += ";";
    if (k === 1) list.pop();
  }
  return answer;
}
function g0(list, n) {
  let answer = "";
  for (let k = 0; k < n; k++) {
    answer += show(list.at(k === 2 ? -0 : k));
    answer += ";";
  }
  return answer;
}
function g1(list, n) {
  let answer = "";
  for (let k = 0; k < n; k++) {
    answer += show(list.slice(k === 2 ? -0 : k));
    answer += ";";
  }
  return answer;
}
function g2(list, n) {
  let answer = "";
  for (let k = 0; k < n; k++) {
    answer += show(list.slice(0, k === 2 ? -0 : k));
    answer += ";";
  }
  return answer;
}
function g3(list, n) {
  let answer = "";
  for (let k = 0; k < n; k++) {
    answer += show(list.lastIndexOf(3, k === 2 ? -0 : k));
    answer += ";";
  }
  return answer;
}
function g4(list, n) {
  let answer = "";
  for (let k = 0; k < n; k++) {
    answer += show(list.indexOf(3, k === 2 ? -0 : k));
    answer += ";";
  }
  return answer;
}
function g5(list, n) {
  let answer = "";
  for (let k = 0; k < n; k++) {
    answer += show(list.includes(3, k === 2 ? -0 : k));
    answer += ";";
  }
  return answer;
}
function g6(list, n) {
  let answer = "";
  for (let k = 0; k < n; k++) {
    try {
      answer += show(list.with(k === 2 ? -0 : k, 9));
    } catch (e) {
      answer += e.constructor.name;
    }
    answer += ";";
  }
  return answer;
}
function g7(list, n) {
  let answer = "";
  for (let k = 0; k < n; k++) {
    answer += show(list.slice().splice(k === 2 ? -0 : k, 1));
    answer += ";";
  }
  return answer;
}
function g8(list, n) {
  let answer = "";
  for (let k = 0; k < n; k++) {
    {
      const p = list.at(k === 2 ? -0 : k);
      answer += p === undefined ? "u" : typeof p;
    }
    answer += ";";
  }
  return answer;
}
function g9(list, n) {
  let answer = "";
  for (let k = 0; k < n; k++) {
    answer += show(list.at(k === 2 ? -0 : k) + list.at(-1));
    answer += ";";
  }
  return answer;
}
for (const f of [
  f0_0,
  f0_1,
  f0_2,
  f0_3,
  f0_4,
  f0_5,
  f0_6,
  f1_0,
  f1_1,
  f1_2,
  f1_3,
  f1_4,
  f1_5,
  f1_6,
  f2_0,
  f2_1,
  f2_2,
  f2_3,
  f2_4,
  f2_5,
  f2_6,
  f3_0,
  f3_1,
  f3_2,
  f3_3,
  f3_4,
  f3_5,
  f3_6,
  f4_0,
  f4_1,
  f4_2,
  f4_3,
  f4_4,
  f4_5,
  f4_6,
  f5_0,
  f5_1,
  f5_2,
  f5_3,
  f5_4,
  f5_5,
  f5_6,
])
  for (const n of [4, 1]) {
    let a;
    try {
      a = f(n);
    } catch (e) {
      a = e.constructor.name;
    }
    console.log(f.name, n, a);
  }
const handed = [
  () => [1, 2, 3],
  () => [1.5, , 3],
  () => JSON.parse('[1,"b",3]'),
  () => new Array(4),
  () => Object.freeze([3, 3, 3]),
];
for (const g of [g0, g1, g2, g3, g4, g5, g6, g7, g8, g9])
  for (const make of handed) {
    let a;
    try {
      a = g(make(), 4);
    } catch (e) {
      a = e.constructor.name;
    }
    console.log(g.name, a);
  }
