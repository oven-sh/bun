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

    itBundled(`compile/${backend}/HTMLServerClientIsNotBun`, {
      compile: true,
      backend,
      files: {
        "/entry.ts": /* js */ `
          import index from "./index.html";
          const script = await Bun.file(index.files.find(file => file.path.endsWith(".js")).path).text();
          new Function("process", script)({ env: {} });
          console.log(typeof process.versions?.bun);
        `,
        "/index.html": `<script type="module" src="./app.js"></script>`,
        "/app.js": `console.log(process.versions?.bun, process?.platform, process["arch"]);`,
      },
      run: { stdout: "undefined undefined undefined\nstring" },
    });

    itBundled(`compile/${backend}/HTMLServerPageWithoutScript`, {
      compile: true,
      backend,
      files: {
        "/entry.ts": /* js */ `
          import index from "./index.html";
          using server = Bun.serve({ port: 0, routes: { "/": index } });
          const html = await (await fetch(server.url)).text();
          const css = await fetch(new URL(html.match(/href="(.*?)"/)![1], server.url));
          console.log(html.includes("<script"), css.status, (await css.text()).includes("red"));
          console.log(index.files.map(file => file.loader).sort().join());
        `,
        "/index.html": `<head><link rel="stylesheet" href="./styles.css"></head><body>text</body>`,
        "/styles.css": `body { color: red }`,
      },
      run: { stdout: "false 200 true\ncss,html" },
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
  }

  // https://github.com/oven-sh/bun/issues/48731
  // The directory of the program isn't the current one.
  itBundled("html-server/FilesBesideTheProgram", {
    target: "bun",
    outdir: "/out",
    files: {
      "/server.js": /* js */ `
        import page from "./page/index.html";
        await using server = Bun.serve({ port: 0, routes: { "/": page } });
        const html = await (await fetch(server.url)).text();
        const script = await fetch(new URL(html.match(/src="([^"]+)"/)[1], server.url));
        console.log(html.includes("<h1>Page</h1>"), script.status, (await script.text()).includes("loaded"));
        console.log((await fetch(new URL("/out/server.js", server.url))).status);
      `,
      "/page/index.html": `<h1>Page</h1><script type="module" src="./app.js"></script>`,
      "/page/app.js": `console.log("loaded");`,
    },
    // "/page/index.html" in the current directory has the name of the built page, but isn't it.
    run: [false, true].map(setCwd => ({ file: "/out/server.js", setCwd, stdout: "true 200 true\n404" })),
  });
});
