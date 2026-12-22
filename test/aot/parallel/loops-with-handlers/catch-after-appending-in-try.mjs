// What a handler is handed stands under several names by the time of the throw: each way through the test in front of the try has one.
function check(letter) {
  if (letter === "z") throw new Error(letter);
  return letter;
}

function collect(letters, start) {
  let result = start,
    caught = "";
  for (let i = 0; i < letters.length; i++) {
    if (result[i] === "a" || result.charCodeAt(0) === 97) check("b");
    try {
      result += check(letters[i]);
    } catch (error) {
      caught += error.message + typeof result + String(result).length;
    }
  }
  return String(result) + "|" + caught;
}

for (const letters of ["", "a", "abcab", "zab", "abz", "azbzz", "bzazb"])
  for (const start of ["", []]) {
    try {
      console.log(collect(letters, start));
    } catch (error) {
      console.log(error.name);
    }
  }
