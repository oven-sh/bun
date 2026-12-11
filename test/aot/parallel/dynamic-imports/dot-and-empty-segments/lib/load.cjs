const path = require("node:path");

const loads = {
  relative: name => require("../plugins/" + name),
  doubled: name => require(`.././plugins//${name}`),
  own: name => require(__dirname + "/../plugins/" + name),
  joined: name => require(path.join(__dirname, "..") + "/plugins/" + name),
  imported: async name => (await import("../plugins/" + name)).default,
};

// Behind decodeURIComponent() the build doesn't know the names.
const names = ["a.cjs", "./a.cjs", "/a.cjs", "././/.///a.cjs", "./deep/.//index.js", "./deep//", "./b.cjs", ".a.cjs"];
(async () => {
  for (const [way, load] of Object.entries(loads)) {
    for (const name of decodeURIComponent(names.join("%2C")).split(",")) {
      try {
        const plugin = await load(name);
        console.log(way, name, plugin.name, ++plugin.loads);
      } catch (error) {
        console.log(way, name, error.code);
      }
    }
  }
})();
