const { kEmptyObject } = require("internal/shared");
const { validateBoolean, validateInteger, validateInt32, validateObject } = require("internal/validators");

const startSampling: (interval: number, stackDepth: number) => boolean = $newCppFunction(
  "BunHeapSampler.cpp",
  "jsFunctionStartSamplingHeap",
  2,
);
const getSamplingProfile: () => string | undefined = $newCppFunction(
  "BunHeapSampler.cpp",
  "jsFunctionGetSamplingHeapProfile",
  0,
);
const discardSamplingProfile: () => void = $newCppFunction("BunHeapSampler.cpp", "jsFunctionStopSamplingHeap", 0);

function stopSampling() {
  const profile = getSamplingProfile();
  discardSamplingProfile();
  return profile;
}

// The profile has every allocation that was sampled, collected or not, so the options about collection change nothing.
function normalizeHeapProfileOptions(options = kEmptyObject) {
  validateObject(options, "options");
  const {
    sampleInterval = 512 * 1024,
    stackDepth = 16,
    forceGC = false,
    includeObjectsCollectedByMajorGC = false,
    includeObjectsCollectedByMinorGC = false,
  } = options;

  validateInteger(sampleInterval, "options.sampleInterval", 1);
  validateInt32(stackDepth, "options.stackDepth", 0);
  validateBoolean(forceGC, "options.forceGC");
  validateBoolean(includeObjectsCollectedByMajorGC, "options.includeObjectsCollectedByMajorGC");
  validateBoolean(includeObjectsCollectedByMinorGC, "options.includeObjectsCollectedByMinorGC");

  return { sampleInterval, stackDepth };
}

export default { normalizeHeapProfileOptions, startSampling, stopSampling };
