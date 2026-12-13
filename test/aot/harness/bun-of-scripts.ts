import { bunExe } from "harness";

/**
 * The Bun for a script that only writes the input of a test. A Bun with a sanitizer takes thirty times as long over such a script, so there
 * scripts/runner.node.ts names the release that CI's image has.
 */
export const bunOfScripts = process.env.AOT_BUN_OF_SCRIPTS || bunExe();
