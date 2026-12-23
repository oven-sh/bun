// process.binding("spawn_sync"). Packages replace `spawn` to see every synchronous child (process-on-spawn and spawn-wrap, so nyc).
export default { spawn: require("internal/spawn").spawnSync };
