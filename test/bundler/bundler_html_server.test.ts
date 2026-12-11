import { describe } from "bun:test";
import { itBundled } from "./expectBundled";

describe.concurrent("bundler", () => {
  for (const backend of ["api", "cli"] as const) {
    itBundled(`compile/${backend}/HTMLServerBasic`, {
      compile: true,
      backend: backend,
      files: {
        "/entry.ts": /* js */ `
        import index from "./index.html";
        
        using server = Bun.serve({
          port: 0,
          routes: {
            "/": index,
          },
        });
        
        const res = await fetch(server.url);
        console.log("Status:", res.status);
        console.log("Content-Type:", res.headers.get("content-type"));
        
        const html = await res.text();
        console.log("Has HTML tag:", html.includes("<html>"));
        console.log("Has h1:", html.includes("Hello HTML"));
      
      `,
        "/index.html": /* html */ `
        <!DOCTYPE html>
        <html>
          <head>
            <title>Test Page</title>
            <link rel="stylesheet" href="./styles.css">
          </head>
          <body>
            <h1>Hello HTML</h1>
            <script src="./app.js"></script>
          </body>
        </html>
      `,
        "/styles.css": /* css */ `
        body {
          background: blue;
        }
      `,
        "/app.js": /* js */ `
        console.log("Client app loaded");
      `,
      },
      run: {
        stdout: "Status: 200\nContent-Type: text/html;charset=utf-8\nHas HTML tag: true\nHas h1: true",
      },
    });

    itBundled(`compile/${backend}/HTMLServerMultipleRoutes`, {
      compile: true,
      backend: backend,
      files: {
        "/entry.ts": /* js */ `
        import home from "./home.html";
        import about from "./about.html";
        
        using server = Bun.serve({
          port: 0,
          routes: {
            "/": home,
            "/about": about,
          },
        });
        
        // Test home route
        const homeRes = await fetch(server.url);
        console.log("Home status:", homeRes.status);
        const homeHtml = await homeRes.text();
        console.log("Home has content:", homeHtml.includes("Home Page"));
        
        // Test about route  
        const aboutRes = await fetch(server.url + "about");
        console.log("About status:", aboutRes.status);
        const aboutHtml = await aboutRes.text();
        console.log("About has content:", aboutHtml.includes("About Page"));
      `,
        "/home.html": /* html */ `
        <!DOCTYPE html>
        <html>
          <head>
            <title>Home</title>
            <link rel="stylesheet" href="./styles.css">
          </head>
          <body>
            <h1>Home Page</h1>
            <script src="./app.js"></script>
          </body>
        </html>
      `,
        "/about.html": /* html */ `
        <!DOCTYPE html>
        <html>
          <head>
            <title>About</title>
            <link rel="stylesheet" href="./styles.css">
          </head>
          <body>
            <h1>About Page</h1>
            <script src="./app.js"></script>
          </body>
        </html>
      `,
        "/styles.css": /* css */ `
        body {
          margin: 0;
          font-family: sans-serif;
        }
      `,
        "/app.js": /* js */ `
        console.log("App loaded");
      `,
      },
      run: {
        stdout: "Home status: 200\nHome has content: true\nAbout status: 200\nAbout has content: true",
      },
    });

    // The page's scripts are bundled for the browser with the build's conditions.
    // "react-server" and "node" name the server side only.
    for (const compile of [true, false]) {
      itBundled(`${compile ? "compile" : "outdir"}/${backend}/HTMLServerConditions`, {
        // A server that is not compiled reads the page's files from its working directory.
        ...(compile ? { compile } : { target: "bun", outdir: "/" }),
        backend: backend,
        conditions: ["custom", "react-server", "node"],
        entryPoints: ["/src/entry.ts"],
        files: {
          "/src/entry.ts": /* js */ `
          import custom from "custom";
          import rsc from "rsc";
          import runtime from "runtime";
          import index from "./index.html";

          using server = Bun.serve({ port: 0, routes: { "/": index } });
          const page = await fetch(server.url).then(res => res.text());
          const script = await fetch(new URL(page.match(/<script[^>]*src="([^"]+)"/)![1], server.url)).then(res => res.text());
          console.log("server:", custom, rsc, runtime);
          console.log("client:", ...script.match(/(custom|rsc|runtime)=[a-z-]+/g)!.sort());
        `,
          "/src/index.html": /* html */ `<!DOCTYPE html><html><head><script type="module" src="./app.js"></script></head><body></body></html>`,
          "/src/app.js": /* js */ `
          import custom from "custom";
          import rsc from "rsc";
          import runtime from "runtime";
          console.log(custom, rsc, runtime);
        `,
          ...Object.fromEntries(
            [
              ["custom", ["custom", "browser", "default"]],
              ["rsc", ["react-server", "browser", "default"]],
              ["runtime", ["node", "browser", "default"]],
            ].flatMap(([name, conditions]: [string, string[]]) => [
              [
                `/node_modules/${name}/package.json`,
                JSON.stringify({ name, exports: { ".": Object.fromEntries(conditions.map(c => [c, `./${c}.js`])) } }),
              ],
              ...conditions.map(c => [`/node_modules/${name}/${c}.js`, `export default "${name}=${c}";`]),
            ]),
          ),
        },
        run: {
          ...(compile ? {} : { file: "/entry.js", setCwd: true }),
          stdout:
            "server: custom=custom rsc=react-server runtime=node\nclient: custom=custom rsc=browser runtime=browser",
        },
      });
    }
  }
});
