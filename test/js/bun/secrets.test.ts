import { dlopen, read, type Pointer } from "bun:ffi";
import { expect, test } from "bun:test";
import { bunEnv, bunExe, compileFixture, isCI, isLinux, isMacOS, isWindows, tempDir } from "harness";
import { join } from "node:path";

// Helper to determine if we should use unrestricted keychain access
// This is needed for macOS CI environments where user interaction is not available
function shouldUseUnrestrictedAccess(): boolean {
  return isMacOS && isCI;
}

// Setup keyring environment for Linux CI

test.todoIf(isCI && !isWindows)("Bun.secrets API", async () => {
  const testService = "bun-test-service-" + Date.now();
  const testUser = "test-name-" + Math.random();
  const testPassword = "super-secret-value-123!@#";
  const updatedPassword = "new-value-456$%^";

  // Clean up any existing value first
  await Bun.secrets.delete({ service: testService, name: testUser });

  // Test 1: GET non-existent credential should return null
  {
    const result = await Bun.secrets.get({ service: testService, name: testUser });
    expect(result).toBeNull();
  }

  // Test 2: DELETE non-existent credential should return false
  {
    const result = await Bun.secrets.delete({ service: testService, name: testUser });
    expect(result).toBe(false);
  }

  // Test 3: SET new credential
  {
    await Bun.secrets.set({
      service: testService,
      name: testUser,
      value: testPassword,
      ...(shouldUseUnrestrictedAccess() && { allowUnrestrictedAccess: true }),
    });
    const retrieved = await Bun.secrets.get({ service: testService, name: testUser });
    expect(retrieved).toBe(testPassword);
  }

  // Test 4: SET existing credential (should replace)
  {
    await Bun.secrets.set({
      service: testService,
      name: testUser,
      value: updatedPassword,
      ...(shouldUseUnrestrictedAccess() && { allowUnrestrictedAccess: true }),
    });
    const retrieved = await Bun.secrets.get({ service: testService, name: testUser });
    expect(retrieved).toBe(updatedPassword);
    expect(retrieved).not.toBe(testPassword);
  }

  // Test 5: DELETE existing credential should return true
  {
    const result = await Bun.secrets.delete({ service: testService, name: testUser });
    expect(result).toBe(true);
  }

  // Test 6: GET after DELETE should return null
  {
    const result = await Bun.secrets.get({ service: testService, name: testUser });
    expect(result).toBeNull();
  }

  // Test 7: DELETE after DELETE should return false
  {
    const result = await Bun.secrets.delete({ service: testService, name: testUser });
    expect(result).toBe(false);
  }

  // Test 8: SET after DELETE should work
  {
    await Bun.secrets.set({
      service: testService,
      name: testUser,
      value: testPassword,
      ...(shouldUseUnrestrictedAccess() && { allowUnrestrictedAccess: true }),
    });
    const retrieved = await Bun.secrets.get({ service: testService, name: testUser });
    expect(retrieved).toBe(testPassword);
  }

  // Test 9: Verify multiple operations work correctly
  {
    // Set, get, delete, verify cycle
    await Bun.secrets.set({
      service: testService,
      name: testUser,
      value: testPassword,
      ...(shouldUseUnrestrictedAccess() && { allowUnrestrictedAccess: true }),
    });
    expect(await Bun.secrets.get({ service: testService, name: testUser })).toBe(testPassword);

    expect(await Bun.secrets.delete({ service: testService, name: testUser })).toBe(true);
    expect(await Bun.secrets.get({ service: testService, name: testUser })).toBeNull();
  }

  // Test 10: Empty string deletes credential
  {
    // Set a credential first
    await Bun.secrets.set({
      service: testService,
      name: testUser,
      value: testPassword,
      ...(shouldUseUnrestrictedAccess() && { allowUnrestrictedAccess: true }),
    });
    expect(await Bun.secrets.get({ service: testService, name: testUser })).toBe(testPassword);

    // Empty string should delete it
    await Bun.secrets.set({
      service: testService,
      name: testUser,
      value: "",
      ...(shouldUseUnrestrictedAccess() && { allowUnrestrictedAccess: true }),
    });
    expect(await Bun.secrets.get({ service: testService, name: testUser })).toBeNull();

    // Empty string on non-existent credential should not error
    await Bun.secrets.set({
      service: testService + "-empty",
      name: testUser,
      value: "",
      ...(shouldUseUnrestrictedAccess() && { allowUnrestrictedAccess: true }),
    });
    expect(await Bun.secrets.get({ service: testService + "-empty", name: testUser })).toBeNull();
  }

  // Clean up
  await Bun.secrets.delete({ service: testService, name: testUser });
});

// `persist` selects CREDENTIALW.Persist. Without it, set() writes CRED_PERSIST_ENTERPRISE.
test.skipIf(!isWindows)("Bun.secrets.set() persist option selects the Credential Manager Persist value", async () => {
  const CRED_TYPE_GENERIC = 1;
  const CRED_PERSIST_LOCAL_MACHINE = 2;
  const CRED_PERSIST_ENTERPRISE = 3;
  // CREDENTIALW field offsets on 64-bit Windows.
  const offsetofType = 4;
  const offsetofCredentialBlobSize = 32;
  const offsetofPersist = 48;

  const advapi32 = dlopen("advapi32.dll", {
    CredReadW: { args: ["ptr", "u32", "u32", "ptr"], returns: "i32" },
    CredFree: { args: ["ptr"], returns: "void" },
  });

  const service = "bun-test-persist-" + Date.now();
  const name = "test-name-" + Math.random();
  const targetName = Buffer.from(`${service}/${name}\0`, "utf16le");

  function readCredential() {
    const out = new BigUint64Array(1);
    expect(advapi32.symbols.CredReadW(targetName, CRED_TYPE_GENERIC, 0, out)).not.toBe(0);
    const cred = Number(out[0]) as Pointer;
    try {
      return {
        Type: read.u32(cred, offsetofType),
        CredentialBlobSize: read.u32(cred, offsetofCredentialBlobSize),
        Persist: read.u32(cred, offsetofPersist),
      };
    } finally {
      advapi32.symbols.CredFree(cred);
    }
  }

  try {
    // Every set() replaces the whole entry, so each case also converts the entry the previous case wrote.
    const cases = [
      { options: {}, value: "default", Persist: CRED_PERSIST_ENTERPRISE },
      { options: { persist: "local" }, value: "local-machine", Persist: CRED_PERSIST_LOCAL_MACHINE },
      { options: { persist: "enterprise" }, value: "enterprise-again", Persist: CRED_PERSIST_ENTERPRISE },
      { options: { persist: "local" }, value: "local-machine-again", Persist: CRED_PERSIST_LOCAL_MACHINE },
      { options: {}, value: "default-after-local", Persist: CRED_PERSIST_ENTERPRISE },
    ] as const;

    for (const { options, value, Persist } of cases) {
      await Bun.secrets.set({ service, name, value, ...options });
      expect({ options, ...readCredential() }).toEqual({
        options,
        Type: CRED_TYPE_GENERIC,
        CredentialBlobSize: Buffer.byteLength(value),
        Persist,
      });
      expect(await Bun.secrets.get({ service, name })).toBe(value);
    }

    // The conversions leave one entry, not one per Persist value: one delete() removes it.
    expect(await Bun.secrets.delete({ service, name })).toBe(true);
    expect(await Bun.secrets.get({ service, name })).toBeNull();
  } finally {
    advapi32.close();
    await Bun.secrets.delete({ service, name });
  }
});

test.todoIf(isCI && !isWindows)("Bun.secrets error handling", async () => {
  // Test invalid arguments

  // Test 1: GET with missing options
  try {
    // @ts-expect-error - testing invalid input
    await Bun.secrets.get();
    expect.unreachable("Should have thrown");
  } catch (error: any) {
    expect(error.message).toContain("secrets.get requires an options object");
  }

  // Test 2: GET with non-object options
  try {
    // @ts-expect-error - testing invalid input
    await Bun.secrets.get("not an object");
    expect.unreachable("Should have thrown");
  } catch (error: any) {
    expect(error.message).toContain("Expected options to be an object");
  }

  // Test 3: GET with missing service
  try {
    // @ts-expect-error - testing invalid input
    await Bun.secrets.get({ name: "test" });
    expect.unreachable("Should have thrown");
  } catch (error: any) {
    expect(error.message).toContain("Expected service and name to be strings");
  }

  // Test 4: GET with missing name
  try {
    // @ts-expect-error - testing invalid input
    await Bun.secrets.get({ service: "test" });
    expect.unreachable("Should have thrown");
  } catch (error: any) {
    expect(error.message).toContain("Expected service and name to be strings");
  }

  // Test 5: SET with missing value
  try {
    // @ts-expect-error - testing invalid input
    await Bun.secrets.set({ service: "test", name: "test" });
    // This should work without error - just needs a value
    // But if it does work, the value will be undefined which is an error
  } catch (error: any) {
    expect(error.message).toContain("Expected 'value' to be a string");
  }

  // Test 6: SET with non-string value (not null/undefined)
  try {
    // @ts-expect-error - testing invalid input
    await Bun.secrets.set({ service: "test", name: "test", value: 123 });
    expect.unreachable("Should have thrown");
  } catch (error: any) {
    expect(error.message).toContain("Expected 'value' to be a string");
  }

  // Test 7: DELETE with missing options
  try {
    // @ts-expect-error - testing invalid input
    await Bun.secrets.delete();
    expect.unreachable("Should have thrown");
  } catch (error: any) {
    expect(error.message).toContain("requires an options object");
  }
});

test.todoIf(isCI && !isWindows)("Bun.secrets handles empty strings as delete", async () => {
  const testService = "bun-test-empty-" + Date.now();
  const testUser = "test-name-empty";

  // First, set a real credential
  await Bun.secrets.set({
    service: testService,
    name: testUser,
    value: "test-password",
    ...(shouldUseUnrestrictedAccess() && { allowUnrestrictedAccess: true }),
  });
  let result = await Bun.secrets.get({ service: testService, name: testUser });
  expect(result).toBe("test-password");

  // Test that empty string deletes the credential
  await Bun.secrets.set({
    service: testService,
    name: testUser,
    value: "",
    ...(shouldUseUnrestrictedAccess() && { allowUnrestrictedAccess: true }),
  });
  result = await Bun.secrets.get({ service: testService, name: testUser });
  expect(result).toBeNull(); // Should be null since credential was deleted

  // Test that setting empty string on non-existent credential doesn't error
  await Bun.secrets.set({
    service: testService + "-nonexistent",
    name: testUser,
    value: "",
    ...(shouldUseUnrestrictedAccess() && { allowUnrestrictedAccess: true }),
  });
  result = await Bun.secrets.get({ service: testService + "-nonexistent", name: testUser });
  expect(result).toBeNull();
});

test.todoIf(isCI && !isWindows)("Bun.secrets handles special characters", async () => {
  const testService = "bun-test-special-" + Date.now();
  const testUser = "name@example.com";
  const testPassword = "p@$$w0rd!#$%^&*()_+-=[]{}|;':\",./<>?`~\n\t\r";

  await Bun.secrets.set({
    service: testService,
    name: testUser,
    value: testPassword,
    ...(shouldUseUnrestrictedAccess() && { allowUnrestrictedAccess: true }),
  });
  const result = await Bun.secrets.get({ service: testService, name: testUser });
  expect(result).toBe(testPassword);

  // Clean up
  await Bun.secrets.delete({ service: testService, name: testUser });
});

test.todoIf(isCI && !isWindows)("Bun.secrets handles unicode", async () => {
  const testService = "bun-test-unicode-" + Date.now();
  const testUser = "用户";
  const testPassword = "密码🔒🔑 emoji and 中文";

  await Bun.secrets.set({
    service: testService,
    name: testUser,
    value: testPassword,
    ...(shouldUseUnrestrictedAccess() && { allowUnrestrictedAccess: true }),
  });
  const result = await Bun.secrets.get({ service: testService, name: testUser });
  expect(result).toBe(testPassword);

  // Clean up
  await Bun.secrets.delete({ service: testService, name: testUser });
});

test.todoIf(isCI && !isWindows)("Bun.secrets handles concurrent operations", async () => {
  const promises: Promise<void>[] = [];
  const count = 10;

  // Create multiple credentials concurrently
  for (let i = 0; i < count; i++) {
    const service = `bun-concurrent-${Date.now()}-${i}`;
    const name = `name-${i}`;
    const value = `value-${i}`;

    promises.push(
      Bun.secrets
        .set({ service, name, value: value })
        .then(() => Bun.secrets.get({ service, name }))
        .then(retrieved => {
          expect(retrieved).toBe(value);
          return Bun.secrets.delete({ service, name });
        })
        .then(deleted => {
          expect(deleted).toBe(true);
        }),
    );
  }

  await Promise.all(promises);
});

test.skipIf(!isLinux || !Bun.which("cc"))("Bun.secrets does not hold up the work pool while it waits", async () => {
  using dir = tempDir("secrets-slow", {
    // The first call loads the library, and the others wait for it.
    "hook.c": `
      #define _GNU_SOURCE
      #include <dlfcn.h>
      #include <string.h>
      #include <unistd.h>
      static int gate[2];
      __attribute__((constructor)) static void init(void) { (void)!pipe(gate); }
      void *dlopen(const char *name, int flags) {
        char byte;
        if (!name || strncmp(name, "libglib", 7)) return ((typeof(&dlopen))dlsym(RTLD_NEXT, "dlopen"))(name, flags);
        while (read(gate[0], &byte, 1)) {}
        return 0;
      }
      void release(void) { close(gate[1]); }
    `,
    "main.mjs": `
      const { release } = require("bun:ffi").dlopen(process.argv[2], { release: {} }).symbols;
      const calls = ["a", "b"].map(name => Bun.secrets.get({ service: "bun-test", name }).catch(error => error.code));
      await require("fs").promises.readFile("main.mjs");
      release();
      console.log(...(await Promise.all(calls)));
    `,
  });
  const hook = compileFixture(join(String(dir), "hook.c"));
  await using proc = Bun.spawn({
    cmd: [bunExe(), "main.mjs", hook],
    env: { ...bunEnv, LD_PRELOAD: [hook, bunEnv.LD_PRELOAD].filter(Boolean).join(":"), UV_THREADPOOL_SIZE: "2" },
    cwd: String(dir),
    stdout: "pipe",
    stderr: "inherit",
  });
  const [stdout, exitCode] = await Promise.all([proc.stdout.text(), proc.exited]);
  expect(stdout).toBe("ERR_SECRETS_PLATFORM_ERROR ERR_SECRETS_PLATFORM_ERROR\n");
  expect(exitCode).toBe(0);
});
