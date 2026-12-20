// Runs alone: it judges by how the memory that a build holds grows.
import { buildScaling } from "./build-scaling-cases";

// Half of part 3 of 6, which times out on arm64 as one file. build-scaling-7.test.ts has the other half.
buildScaling(3, 12);
