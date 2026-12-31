const tag = strings => strings;
const get = () => tag`of ${attempt} run`;
const late = () => tag`of ${attempt} run`;
globalThis.left.push({ get, late, first: get() });
if (++globalThis.attempt < 3) throw new Error(`attempt ${attempt}`);
