import { beforeEach, describe, expect, mock, test } from "bun:test";
import { join } from "node:path";

const root = join("/", "workspace");
const nested = join(root, "packages", "c#-api");
const files: Record<string, string> = {
  [join(root, "package.json")]: JSON.stringify({ scripts: { "root-script": "echo root", build: "echo root build" } }),
  [join(nested, "package.json")]: JSON.stringify({ scripts: { build: "echo api" } }),
};

const commands = new Map<string, (args: any) => Promise<void>>();
const providers: { codeLens?: any; hover?: any } = {};
const terminals: any[] = [];
const debugSessions: any[] = [];
const uri = (fsPath: string) => ({ fsPath });

const register = () => ({ dispose() {} });
const showQuickPick = mock(async (items: any[]) => items.at(-1));

mock.module("@vscode/debugadapter", () => ({ DebugSession: class {}, OutputEvent: class {} }));
mock.module("../../../extension", () => ({ getConfig: () => undefined }));
mock.module("vscode", () => ({
  Uri: { file: uri },
  Range: class {},
  CodeLens: class {
    constructor(
      readonly range: unknown,
      readonly command: unknown,
    ) {}
  },
  MarkdownString: class {
    constructor(readonly value: string) {}
  },
  ShellExecution: class {},
  Task: class {
    constructor(
      readonly definition: unknown,
      readonly scope: unknown,
      readonly name: string,
    ) {}
  },
  TaskScope: { Workspace: 2 },
  languages: {
    registerCodeLensProvider: (_: unknown, provider: unknown) => ((providers.codeLens = provider), register()),
    registerHoverProvider: (_: unknown, provider: unknown) => ((providers.hover = provider), register()),
  },
  commands: {
    registerCommand: (name: string, run: any) => (commands.set(name, run), register()),
    executeCommand: (name: string, args: unknown) => commands.get(name)!(args),
  },
  tasks: {
    fetchTasks: () => providePackageJsonTasks(),
  },
  debug: {
    startDebugging: (_: unknown, configuration: unknown) => debugSessions.push(configuration),
  },
  window: {
    terminals,
    showQuickPick,
    createTerminal: (creationOptions: any) => {
      const terminal = { name: creationOptions.name, creationOptions, show() {}, sendText: mock() };
      terminals.push(terminal);
      return terminal;
    },
  },
  workspace: {
    workspaceFolders: [{ uri: uri(root) }],
    getConfiguration: () => ({ get: () => undefined }),
    fs: { readFile: async ({ fsPath }: { fsPath: string }) => Buffer.from(files[fsPath]) },
  },
}));

const { providePackageJsonTasks, registerPackageJsonProviders } = await import("../package.json.ts");
registerPackageJsonProviders({ subscriptions: [] } as any);

const document = (dir: string) => {
  const path = join(dir, "package.json");
  return { uri: uri(path), getText: () => files[path], positionAt: (offset: number) => offset };
};

async function clickCodeLens(dir: string, title: string) {
  const { command } = providers.codeLens
    .provideCodeLenses(document(dir))
    .find(({ command }: any) => command.title.endsWith(title));
  await commands.get(command.command)!(command.arguments[0]);
}

describe("package.json scripts", () => {
  beforeEach(() => {
    terminals.length = 0;
    debugSessions.length = 0;
    showQuickPick.mockClear();
  });

  test("the code lens offers the scripts of the clicked package.json", async () => {
    await clickCodeLens(nested, "Bun: Run");
    await clickCodeLens(root, "Bun: Run");

    expect(showQuickPick.mock.calls.map(([items]) => items.map(({ label }) => label))).toEqual([
      ["build"],
      ["root-script", "build"],
    ]);
  });

  test("a script runs in a terminal of its own package", async () => {
    await clickCodeLens(root, "Bun: Run");
    await clickCodeLens(nested, "Bun: Run");
    await clickCodeLens(nested, "Bun: Run");

    expect(terminals.map(({ creationOptions }) => creationOptions)).toEqual([
      { name: "Bun Task: build", cwd: root },
      { name: "Bun Task: build", cwd: nested },
    ]);
    expect(terminals.map(({ sendText }) => sendText.mock.calls)).toEqual([
      [["bun run echo root build"]],
      [["bun run echo api"], ["bun run echo api"]],
    ]);
  });

  test("a script is debugged in the directory of its package", async () => {
    await clickCodeLens(nested, "Bun: Debug");

    expect(debugSessions).toMatchObject([{ program: "echo api", cwd: nested }]);
  });

  test("the hover links carry the directory of the package", () => {
    const { Range } = require("vscode");
    Range.prototype.contains = () => true;

    const [{ value }] = providers.hover.provideHover(document(nested), 0).contents;
    const links = [...value.matchAll(/\(command:([^?]+)\?([^)]+)\)/g)];

    // VS Code parses the link as a URI, so nothing may end its query early.
    expect(links.map(([, , query]) => query.includes("#"))).toEqual([false, false]);
    expect(links.map(([, , query]) => JSON.parse(decodeURIComponent(query)))).toMatchObject([
      { script: "echo api", cwd: nested },
      { script: "echo api", cwd: nested },
    ]);
  });
});
