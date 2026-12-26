// The statistics of node:v8, which exporters of metrics ask for. As in Bun's module, most are made up from the size of the heap.
// Spelled: \bgetHeap(Space)?Statistics\b

// prettier-ignore
const SPACES = ["read_only", "new", "old", "code", "shared", "trusted", "new_large_object", "large_object", "code_large_object",
  "shared_large_object", "shared_trusted", "shared_trusted_large_object", "trusted_large_object"];

$provide("node:v8.getHeapStatistics", function getHeapStatistics() {
  const { heapUsed, heapTotal, external } = process.memoryUsage();
  const [peak, total] = [process.resourceUsage().maxRSS * 1024, require("node:os").totalmem()];
  const ofEngine = $prelude.engineLeads() && $leaveToEngine("node:v8.getHeapStatistics");
  return {
    total_heap_size: heapUsed,
    total_heap_size_executable: Math.floor(heapUsed / 2),
    total_physical_size: peak,
    total_available_size: total - heapUsed,
    used_heap_size: heapUsed,
    total_allocated_bytes: heapTotal,
    heap_size_limit: Math.min(peak * 10, total),
    malloced_memory: heapUsed,
    peak_malloced_memory: peak,
    does_zap_garbage: 0,
    number_of_native_contexts: ofEngine ? ofEngine.number_of_native_contexts : 1,
    number_of_detached_contexts: 0,
    total_global_handles_size: 8192,
    used_global_handles_size: 2208,
    external_memory: external,
  };
});
$provide("node:v8.getHeapSpaceStatistics", function getHeapSpaceStatistics() {
  const { heapUsed, heapTotal } = process.memoryUsage();
  return SPACES.map(name => {
    const [used, size] = name === "old" ? [heapUsed, heapTotal] : [0, 0];
    return {
      space_name: `${name}_space`,
      space_size: size,
      space_used_size: used,
      space_available_size: Math.max(size - used, 0),
      physical_space_size: size,
    };
  });
});
