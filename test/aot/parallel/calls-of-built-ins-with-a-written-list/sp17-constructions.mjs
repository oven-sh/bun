console.log(
  new Date(...[0]).getTime(),
  new Map(...[[["a", 1]]]).get("a"),
  new Array(...[3]).length,
  new RegExp(...["a", "g"]).flags,
  new Error(...["m"]).message,
  new Set(...[[1, 1]]).size,
  new Uint8Array(...[2]).length,
);
export {};
