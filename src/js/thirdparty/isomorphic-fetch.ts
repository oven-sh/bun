const bunFetch = $bindgen("dispatcher.bind.ts", "fetchWithoutDispatcher");
const fetch = (...args: Parameters<typeof bunFetch>) => bunFetch(...args);
fetch.default = fetch;
fetch.fetch = fetch;
export default fetch;
