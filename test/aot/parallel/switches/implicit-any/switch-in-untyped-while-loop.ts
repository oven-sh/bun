// Under: --aot-check=Validate: the build stopped with UseNotDominated in every mode, so the verifier must accept this loop too
// Under: --aot-harden=proof-checks,bounds-checks: the build stopped with UseNotDominated in every mode
// The build stopped: the fallback version of the loop compared the counter with a widened copy of `to` that only the Uint8Array version had computed.
function count(list, from, to) {
  let zeros = 0,
    i = from;
  while (i < to) {
    switch (list[i]) {
      case 0:
        zeros++;
    }
    i += 1;
  }
  return zeros + "/" + i;
}
console.log(count(JSON.parse("[4,0,6]"), process.argv.length, 5));
