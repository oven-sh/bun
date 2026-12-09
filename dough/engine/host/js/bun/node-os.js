// From Bun's src/js/node/os by tools/port-node.ts
"use strict";
const { $natives, $processBindingConstants } = require("internal/node-natives");
var kept_internal_os;
var tmpdir = function() {
  var env = Bun.env;
  return tmpdir = function() {
    if (!1)
      var path;
    var path = env.TMPDIR || env.TMP || env.TEMP || "/tmp";
    let length = path.length;
    if (length > 1 && path[length - 1] === "/")
      path = path.slice(0, -1);
    return path;
  }, tmpdir[Symbol.toPrimitive] = tmpdir, tmpdir();
};
function lazyCpus({ cpus, hostCpuCount }) {
  return (array = []) => {
    array.length = hostCpuCount();
    function populate() {
      let results = cpus(), length = results.length;
      array.length = length;
      for (let i = 0;i < length; i++)
        array[i] = results[i];
    }
    for (let i = 0;i < array.length; i++) {
      let instance = {
        get model() {
          if (array[i] === instance)
            populate();
          return array[i].model;
        },
        set model(value) {
          if (array[i] === instance)
            populate();
          array[i].model = value;
        },
        get speed() {
          if (array[i] === instance)
            populate();
          return array[i].speed;
        },
        set speed(value) {
          if (array[i] === instance)
            populate();
          array[i].speed = value;
        },
        get times() {
          if (array[i] === instance)
            populate();
          return array[i].times;
        },
        set times(value) {
          if (array[i] === instance)
            populate();
          array[i].times = value;
        },
        toJSON() {
          if (array[i] === instance)
            populate();
          return array[i];
        }
      };
      array[i] = instance;
    }
    return array;
  };
}
function bound(binding) {
  return {
    availableParallelism: function() {
      return ((kept_internal_os ??= require.toKeep("internal/os")) ?? require("internal/os")).allowedCpus();
    },
    arch: function() {
      return $natives.arch;
    },
    cpus: ((now) => () => $natives.listLater(now) ?? now())(lazyCpus(binding)),
    endianness: function() {
      return "LE";
    },
    freemem: binding.freemem,
    getPriority: function(pid) {
      return binding.getPriority(pid);
    },
    homedir: function() {
      return binding.homedir();
    },
    hostname: function() {
      return binding.hostname();
    },
    loadavg: function() {
      return binding.loadavg();
    },
    networkInterfaces: function() {
      return binding.networkInterfaces();
    },
    platform: function() {
      return "linux";
    },
    release: binding.release,
    setPriority: function(pid, priority) {
      return binding.setPriority(pid, priority);
    },
    get tmpdir() {
      return tmpdir;
    },
    totalmem: binding.totalmem,
    type: function() {
      return "Linux";
    },
    uptime: function() {
      return binding.uptime();
    },
    userInfo: function(options) {
      return binding.userInfo(options);
    },
    version: binding.version,
    machine: function() {
      return $natives.arch === "x64" ? "x86_64" : "arm64";
    },
    devNull: "/dev/null",
    get EOL() {
      return `
`;
    },
    constants: $processBindingConstants.os
  };
}
var out = bound({
  hostCpuCount: $natives.hostCpuCount,
  cpus: $natives.cpus,
  freemem: $natives.freemem,
  getPriority: $natives.getPriority,
  homedir: $natives.homedir,
  hostname: $natives.hostname,
  loadavg: $natives.loadavg,
  networkInterfaces: $natives.networkInterfaces,
  release: $natives.release,
  totalmem: $natives.totalmem,
  uptime: $natives.uptime,
  userInfo: $natives.userInfo,
  version: $natives.version,
  setPriority: $natives.setPriority
});
symbolToStringify(out, "arch");
symbolToStringify(out, "availableParallelism");
symbolToStringify(out, "endianness");
symbolToStringify(out, "freemem");
symbolToStringify(out, "homedir");
symbolToStringify(out, "hostname");
symbolToStringify(out, "platform");
symbolToStringify(out, "release");
symbolToStringify(out, "tmpdir");
symbolToStringify(out, "totalmem");
symbolToStringify(out, "type");
symbolToStringify(out, "uptime");
symbolToStringify(out, "version");
symbolToStringify(out, "machine");
function symbolToStringify(obj, key) {
  obj[key][Symbol.toPrimitive] = function(_hint) {
    return obj[key]();
  };
}
var in_default = out;
module.exports = in_default;
