const bunFetch = $bindgen("fetch.bind.ts", "fetchWithoutDispatcher") as typeof Bun.fetch;
const fetch = (...args: Parameters<typeof bunFetch>) => bunFetch(...(args.slice(0, 2) as typeof args));
fetch.default = fetch;
fetch.fetch = fetch;
export default fetch;
