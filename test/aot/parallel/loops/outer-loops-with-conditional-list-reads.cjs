// A state machine whose states hold loops of their own, some of which write into a small buffer. The machine's loop is not built once for each kind of list that the buffer may be:
// each copy of it would hold copies of all the loops inside.
// STATISTIC: WalkLoopsVersioned <= 60
const helpers = JSON.parse('{ "names": ["makeBuffer", "sum", "fill"] }');
Object.assign(helpers, {
  makeBuffer: n => new Uint8Array(n),
  sum: (sum, buffer) => (sum * 31 + buffer[0] + buffer[1] * 2 + buffer[2] * 3 + buffer[3]) | 0,
  fill(stream) {
    stream.input = stream.chunks.length ? stream.chunks.shift() : [];
    stream.next = 0;
    stream.have = stream.input.length;
  },
});

function read(stream) {
  let { state, input, next, have } = stream,
    { hold, bits } = state,
    result = 0;
  const buffer = helpers.makeBuffer(4);
  leave: for (;;) {
    switch (state.mode) {
      case 0:
        while (bits < 16) {
          if (have === 0) break leave;
          have--;
          hold += input[next++] << bits;
          bits += 8;
        }
        if (state.wrap & 2) {
          buffer[0] = hold & 255;
          buffer[1] = (hold >>> 8) & 255;
          buffer[2] = (hold >>> 16) & 255;
          buffer[3] = (hold >>> 24) & 255;
          state.check = helpers.sum(state.check, buffer);
        }
        state.out.push(hold);
        hold = bits = 0;
        state.mode = 1;
        break;
      case 1:
        while (bits < 32) {
          if (have === 0) break leave;
          have--;
          hold += input[next++] << bits;
          bits += 8;
        }
        if (state.wrap & 1) {
          buffer[0] = hold & 255;
          buffer[1] = (hold >>> 8) & 255;
          buffer[2] = (hold >>> 16) & 255;
          buffer[3] = (hold >>> 24) & 255;
          state.check = helpers.sum(state.check, buffer);
        }
        state.out.push(hold);
        hold = bits = 0;
        state.mode = 2;
        break;
      case 2:
        while (bits < 8) {
          if (have === 0) break leave;
          have--;
          hold += input[next++] << bits;
          bits += 8;
        }
        state.out.push(hold);
        hold = bits = 0;
        state.mode = 0;
        break;
      case 3:
        stream.next = next;
        state.hold = hold;
        helpers.fill(stream);
        ({ next, input, have } = stream);
        if (!have) {
          result = 1;
          break leave;
        }
        hold = state.hold;
        state.mode = 0;
        break;
      default:
        result = 2;
        break leave;
    }
  }
  stream.next = next;
  stream.have = have;
  state.hold = hold;
  state.bits = bits;
  return result;
}
module.exports = { read };

const bytes = Uint8Array.from({ length: 50 }, (_, i) => (i * 37) & 255);
const kinds = {
  bytes: () => bytes,
  list: () => Array.from(bytes),
  doubles: () => Float64Array.from(bytes),
  fractions: () => [...bytes.slice(0, 20), 1.5, 2.5, 3.5],
  none: () => [],
};
const buffers = {
  bytes: n => new Uint8Array(n),
  list: n => Array(n).fill(0),
  record: () => ({}),
  floats: n => new Float32Array(n),
};
for (const kind of Object.keys(kinds))
  for (const buffer of Object.keys(buffers))
    for (const wrap of [0, 1, 2, 3]) {
      helpers.makeBuffer = buffers[buffer];
      const state = JSON.parse('{ "mode": 3, "hold": 0, "bits": 0, "check": 0, "out": [] }');
      state.wrap = wrap;
      const stream = { state, input: null, next: 0, have: 0, chunks: [kinds[kind](), kinds.list()] };
      const results = [module.exports.read(stream)];
      state.mode = 3;
      results.push(module.exports.read(stream), module.exports.read({ ...stream, state: { ...state, mode: 9 } }));
      console.log(
        kind,
        buffer,
        wrap,
        results.join(),
        state.mode,
        state.check,
        state.out.length,
        state.out.reduce((sum, value) => (sum * 7 + value) | 0, 0),
      );
    }
