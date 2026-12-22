const find = (list, count) => {
  let i = 0;
  do {
    let j = 3;
    while (--j >= 0) {
      if (list[count] < 2) break;
    }
  } while (++i < 3);
  for (let k = 0; k < count; k++) {}
  return i;
};
console.log(find(["text"], 4));
