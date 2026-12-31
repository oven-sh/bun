import { bunEnv, bunExe } from "harness";
import path from "path";

test("works with prompts", async () => {
  await using child = Bun.spawn({
    cmd: [bunExe(), path.join(import.meta.dir, "prompts.js")],
    env: bunEnv,
    stdout: "pipe",
    stdin: "pipe",
  });

  // A question drops what it reads behind its answer, so each answer waits for its question.
  const answers = [
    ["What's your twitter handle?", "dylan\n"],
    ["How old are you?", "999\n"],
    ["Tell me a secret", "hi\n"],
  ];
  const decoder = new TextDecoder();
  let out = "";
  for await (const chunk of child.stdout) {
    out += decoder.decode(chunk, { stream: true });
    if (answers.length && out.includes(answers[0][0])) child.stdin.write(answers.shift()![1]);
  }

  expect(out).toContain('twitter: "@dylan"');
  expect(out).toContain("age: 999");
  expect(out).toContain('secret: "hi"');
  expect(await child.exited).toBe(0);
});
