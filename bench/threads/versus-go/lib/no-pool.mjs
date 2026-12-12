// What "#pool" is without Workers. Importing pool.mjs makes layouts escape, even if nothing calls it.
export let emit, sharedInts, startPool;
