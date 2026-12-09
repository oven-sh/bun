"use on demand";
import { Buf, trimAsciiStart } from "../../../rust/buf.ts";
import { type Bytes, NOTHING, bytesOf, isAsciiUpper, isSame, isText, lower } from "../../../rust/bytes.ts";
import { Ref, caught, failureOf, orNull, unreachable } from "../../../rust/core.ts";
import { displayed, formatted } from "../../../rust/formatting.ts";
import { asUtf8 } from "../../../rust/highway.ts";
import { usizeOf } from "../../../rust/integers.ts";
import { Vec, pinned, vecOf } from "../../../rust/vec.ts";
import { ch, i64, letters, u64, wrapU64 } from "dough";
import { EObject, EString, Rope, SetError, ThrownSetError } from "../../ast/e.ts";
import {
  type Data,
  DataKind,
  Expr,
  booleanIntoDataStore,
  dataAsEObjectMut,
  dataEObject,
  dataEObjectMut,
  dataIsEObject,
} from "../../ast/expr.ts";
import { Indentation, LOC_EMPTY, Log, Source } from "../../ast/index.ts";
import { Loader, loaderFromString, loaderIsJavaScriptLike, loaderIsTypeScript } from "../../ast/loader.ts";
import { storeRefAsPtr } from "../../ast/nodes.ts";
import { VERSION_STRING } from "../../bun-core/env.ts";
import {
  BUN_AGENT_RULE_DISABLED,
  CLAUDE_CODE_AGENT_RULE_DISABLED,
  CURSOR_AGENT_RULE_DISABLED,
  CURSOR_TRACE_ID,
  PATH,
} from "../../bun-core/env-var.ts";
import { ErrorTag, ThrownErrorError } from "../../bun-core/error.ts";
import { formatJsonStringLatin1, substituteNamed } from "../../bun-core/fmt.ts";
import { caStoreFlag, crash, isCaStoreFlag, setCaStoreFromFlags } from "../../bun-core/global.ts";
import {
  Destination,
  argumentsIntoPrettyBufPrettyFmtInput,
  bufferedStdinReadUntilDelimiter,
  clearToEnd,
  enableAnsiColorsStdout,
  enableColorFor,
  err as outputErr,
  isStdinTty,
  pretty,
  prettyBufFmt,
  prettyFmtRt,
  print,
  printTintedTo,
  printTo,
  stdinReader,
  up,
} from "../../bun-core/output.ts";
import { endsWithChar, indexOfAny, lastIndexOf } from "../../bun-core/string/immutable.ts";
import { MutableString } from "../../bun-core/string/mutable-string.ts";
import { RawModeGuard } from "../../bun-core/tty.ts";
import { FileKind, fdCwd, kindFromMode, spawnSyncInherit, spawnSyncInheritNoStdin, zStrFromSliceWithNul } from "../../bun-core/util.ts";
import { defaultLoadersGet } from "../../bundler/options.ts";
import {
  Range,
  integerBitSetCount,
  integerBitSetInitEmpty,
  integerBitSetIterSet,
  integerBitSetSetRangeValue,
  integerBitSetUnset,
} from "../../collections/bit-set.ts";
import { ownIntoDataStore } from "../../common/traits.ts";
import { SystemErrno } from "../../errno/linux-errno.ts";
import { ThrownJsPrinterErrorError, errorName } from "../../js-printer/error.ts";
import { BufferWriter, PrintJsonOptions, Writer, printJson } from "../../js-printer/index.ts";
import { CowKind, cowDeref_U8s } from "../../model/alloc/borrow.ts";
import { alloc } from "../../model/alloc/mimalloc-arena.ts";
import { exit } from "../../model/core.ts";
import { flush } from "../../model/core/output.ts";
import { selfExePath } from "../../model/core/util.ts";
import type { Stat } from "../../model/libc/unix/linux-like/linux.ts";
import { guard as scopeguardGuard } from "../../model/scopeguard.ts";
import { Tag } from "../../options-types/command-tag.ts";
import { ThrownParsersErrorError } from "../../parsers/error.ts";
import { parsePackageJsonUtf8 } from "../../parsers/json.ts";
import { PathName, dirname as pathsDirname, extension } from "../../paths/index.ts";
import { fromPortable, hasDotDot, isAbsolute } from "../../paths/portable.ts";
import { FileSystem } from "../../resolver/index.ts";
import { tagPrintHelp } from "./index.ts";
import { ErrorKind, ThrownRuntimeErrorError, errorErrNameName, viaError, viaResolverError, viaSysError } from "../error.ts";
import { Dir } from "../../sys/dir.ts";
import { ThrownSysErrorError } from "../../sys/error.ts";
import { File } from "../../sys/file.ts";
import {
  CREAT,
  EXCL,
  type IteratorResult,
  RDWR,
  TRUNC,
  WRONLY,
  chdir,
  exists as sysExists,
  ftruncate,
  iterateDir,
  symlinkat,
} from "../../sys/index.ts";
import { which } from "../../which/index.ts";

const USE_CLIENT_IMPORT_AS_LABELPRIMITIVE: Bytes = letters(
  '"use client";\n\nimport * as LabelPrimitive from "@radix-ui/react-label";\nimport * as React from "react";\n\nimport { cn } from "@/lib/utils";\n\nfunction Label({\n  className,\n  ...props\n}: React.ComponentProps<typeof LabelPrimitive.Root>) {\n  return (\n    <LabelPrimitive.Root\n      data-slot="label"\n      className={cn(\n        "flex items-center gap-2 text-sm leading-none font-medium select-none group-data-[disabled=true]:pointer-events-none group-data-[disabled=true]:opacity-50 peer-disabled:cursor-not-allowed peer-disabled:opacity-50",\n        className,\n      )}\n      {...props}\n    />\n  );\n}\n\nexport { Label };\n',
);

const USE_CLIENT_IMPORT_AS_SELECTPRIMITIVE: Bytes = letters(
  '"use client";\n\nimport * as SelectPrimitive from "@radix-ui/react-select";\nimport { CheckIcon, ChevronDownIcon, ChevronUpIcon } from "lucide-react";\nimport * as React from "react";\n\nimport { cn } from "@/lib/utils";\n\nfunction Select({\n  ...props\n}: React.ComponentProps<typeof SelectPrimitive.Root>) {\n  return <SelectPrimitive.Root data-slot="select" {...props} />;\n}\n\nfunction SelectGroup({\n  ...props\n}: React.ComponentProps<typeof SelectPrimitive.Group>) {\n  return <SelectPrimitive.Group data-slot="select-group" {...props} />;\n}\n\nfunction SelectValue({\n  ...props\n}: React.ComponentProps<typeof SelectPrimitive.Value>) {\n  return <SelectPrimitive.Value data-slot="select-value" {...props} />;\n}\n\nfunction SelectTrigger({\n  className,\n  size = "default",\n  children,\n  ...props\n}: React.ComponentProps<typeof SelectPrimitive.Trigger> & {\n  size?: "sm" | "default";\n}) {\n  return (\n    <SelectPrimitive.Trigger\n      data-slot="select-trigger"\n      data-size={size}\n      className={cn(\n        "border-input data-[placeholder]:text-muted-foreground [&_svg:not([class*=\'text-\'])]:text-muted-foreground focus-visible:border-ring focus-visible:ring-ring/50 aria-invalid:ring-destructive/20 dark:aria-invalid:ring-destructive/40 aria-invalid:border-destructive dark:bg-input/30 dark:hover:bg-input/50 flex w-fit items-center justify-between gap-2 rounded-md border bg-transparent px-3 py-2 text-sm whitespace-nowrap shadow-xs transition-[color,box-shadow] outline-none focus-visible:ring-[3px] disabled:cursor-not-allowed disabled:opacity-50 data-[size=default]:h-9 data-[size=sm]:h-8 *:data-[slot=select-value]:line-clamp-1 *:data-[slot=select-value]:flex *:data-[slot=select-value]:items-center *:data-[slot=select-value]:gap-2 [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*=\'size-\'])]:size-4",\n        className,\n      )}\n      {...props}\n    >\n      {children}\n      <SelectPrimitive.Icon asChild>\n        <ChevronDownIcon className="size-4 opacity-50" />\n      </SelectPrimitive.Icon>\n    </SelectPrimitive.Trigger>\n  );\n}\n\nfunction SelectContent({\n  className,\n  children,\n  position = "popper",\n  align = "center",\n  ...props\n}: React.ComponentProps<typeof SelectPrimitive.Content>) {\n  return (\n    <SelectPrimitive.Portal>\n      <SelectPrimitive.Content\n        data-slot="select-content"\n        className={cn(\n          "bg-popover text-popover-foreground data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0 data-[state=closed]:zoom-out-95 data-[state=open]:zoom-in-95 data-[side=bottom]:slide-in-from-top-2 data-[side=left]:slide-in-from-right-2 data-[side=right]:slide-in-from-left-2 data-[side=top]:slide-in-from-bottom-2 relative z-50 max-h-(--radix-select-content-available-height) min-w-[8rem] origin-(--radix-select-content-transform-origin) overflow-x-hidden overflow-y-auto rounded-md border shadow-md",\n          position === "popper" &&\n            "data-[side=bottom]:translate-y-1 data-[side=left]:-translate-x-1 data-[side=right]:translate-x-1 data-[side=top]:-translate-y-1",\n          className,\n        )}\n        position={position}\n        align={align}\n        {...props}\n      >\n        <SelectScrollUpButton />\n        <SelectPrimitive.Viewport\n          className={cn(\n            "p-1",\n            position === "popper" &&\n              "h-[var(--radix-select-trigger-height)] w-full min-w-[var(--radix-select-trigger-width)] scroll-my-1",\n          )}\n        >\n          {children}\n        </SelectPrimitive.Viewport>\n        <SelectScrollDownButton />\n      </SelectPrimitive.Content>\n    </SelectPrimitive.Portal>\n  );\n}\n\nfunction SelectLabel({\n  className,\n  ...props\n}: React.ComponentProps<typeof SelectPrimitive.Label>) {\n  return (\n    <SelectPrimitive.Label\n      data-slot="select-label"\n      className={cn("text-muted-foreground px-2 py-1.5 text-xs", className)}\n      {...props}\n    />\n  );\n}\n\nfunction SelectItem({\n  className,\n  children,\n  ...props\n}: React.ComponentProps<typeof SelectPrimitive.Item>) {\n  return (\n    <SelectPrimitive.Item\n      data-slot="select-item"\n      className={cn(\n        "focus:bg-accent focus:text-accent-foreground [&_svg:not([class*=\'text-\'])]:text-muted-foreground relative flex w-full cursor-default items-center gap-2 rounded-sm py-1.5 pr-8 pl-2 text-sm outline-hidden select-none data-[disabled]:pointer-events-none data-[disabled]:opacity-50 [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*=\'size-\'])]:size-4 *:[span]:last:flex *:[span]:last:items-center *:[span]:last:gap-2",\n        className,\n      )}\n      {...props}\n    >\n      <span className="absolute right-2 flex size-3.5 items-center justify-center">\n        <SelectPrimitive.ItemIndicator>\n          <CheckIcon className="size-4" />\n        </SelectPrimitive.ItemIndicator>\n      </span>\n      <SelectPrimitive.ItemText>{children}</SelectPrimitive.ItemText>\n    </SelectPrimitive.Item>\n  );\n}\n\nfunction SelectSeparator({\n  className,\n  ...props\n}: React.ComponentProps<typeof SelectPrimitive.Separator>) {\n  return (\n    <SelectPrimitive.Separator\n      data-slot="select-separator"\n      className={cn("bg-border pointer-events-none -mx-1 my-1 h-px", className)}\n      {...props}\n    />\n  );\n}\n\nfunction SelectScrollUpButton({\n  className,\n  ...props\n}: React.ComponentProps<typeof SelectPrimitive.ScrollUpButton>) {\n  return (\n    <SelectPrimitive.ScrollUpButton\n      data-slot="select-scroll-up-button"\n      className={cn(\n        "flex cursor-default items-center justify-center py-1",\n        className,\n      )}\n      {...props}\n    >\n      <ChevronUpIcon className="size-4" />\n    </SelectPrimitive.ScrollUpButton>\n  );\n}\n\nfunction SelectScrollDownButton({\n  className,\n  ...props\n}: React.ComponentProps<typeof SelectPrimitive.ScrollDownButton>) {\n  return (\n    <SelectPrimitive.ScrollDownButton\n      data-slot="select-scroll-down-button"\n      className={cn(\n        "flex cursor-default items-center justify-center py-1",\n        className,\n      )}\n      {...props}\n    >\n      <ChevronDownIcon className="size-4" />\n    </SelectPrimitive.ScrollDownButton>\n  );\n}\n\nexport {\n  Select,\n  SelectContent,\n  SelectGroup,\n  SelectItem,\n  SelectLabel,\n  SelectScrollDownButton,\n  SelectScrollUpButton,\n  SelectSeparator,\n  SelectTrigger,\n  SelectValue,\n};\n',
);

const THIS_FILE_IS: Bytes = letters(
  '/**\n * This file is the entry point for the React app, it sets up the root\n * element and renders the App component to the DOM.\n *\n * It is included in `src/index.html`.\n */\n\nimport { StrictMode } from "react";\nimport { createRoot, type Root } from "react-dom/client";\nimport { App } from "./App";\n\nconst elem = document.getElementById("root")!;\nconst app = (\n  <StrictMode>\n    <App />\n  </StrictMode>\n);\n\n// https://bun.com/docs/bundler/hot-reloading#import-meta-hot-data\ntype HotData = { root?: Root };\n((import.meta.hot.data as HotData).root ??= createRoot(elem)).render(app);\n',
);

const GENERATED_BY_BUN: Bytes = letters(
  '// Generated by `bun init`\n\ndeclare module "*.svg" {\n  /**\n   * A path to the SVG file\n   */\n  const path: `${string}.svg`;\n  export = path;\n}\n\ndeclare module "*.css" {}\n\ndeclare module "*.module.css" {\n  /**\n   * A record of class names to their corresponding CSS module classes\n   */\n  const classes: { readonly [key: string]: string };\n  export = classes;\n}\n',
);

const ROOT_FONT_FAMILY: Bytes = letters(
  ':root {\n  font-family: Inter, system-ui, Avenir, Helvetica, Arial, sans-serif;\n  line-height: 1.5;\n  color-scheme: light dark;\n  color: rgba(255, 255, 255, 0.87);\n  background-color: #242424;\n}\nbody {\n  margin: 0;\n  display: grid;\n  place-items: center;\n  min-width: 320px;\n  min-height: 100vh;\n  position: relative;\n}\nbody::before {\n  content: "";\n  position: fixed;\n  inset: 0;\n  z-index: -1;\n  opacity: 0.05;\n  background: url("./logo.svg");\n  background-size: 256px;\n  transform: rotate(-12deg) scale(1.35);\n  animation: slide 30s linear infinite;\n  pointer-events: none;\n}\n@keyframes slide {\n  from {\n    background-position: 0 0;\n  }\n  to {\n    background-position: 256px 224px;\n  }\n}\n.app {\n  max-width: 1280px;\n  margin: 0 auto;\n  padding: 2rem;\n  text-align: center;\n  position: relative;\n  z-index: 1;\n}\n.logo-container {\n  display: flex;\n  justify-content: center;\n  align-items: center;\n  gap: 2rem;\n  margin-bottom: 2rem;\n}\n.logo {\n  height: 6em;\n  padding: 1.5em;\n  will-change: filter;\n  transition: filter 0.3s;\n}\n.logo:hover {\n  filter: drop-shadow(0 0 2em #646cffaa);\n}\n.bun-logo {\n  transform: scale(1.2);\n}\n.bun-logo:hover {\n  filter: drop-shadow(0 0 2em #fbf0dfaa);\n}\n.react-logo {\n  animation: spin 20s linear infinite;\n}\n.react-logo:hover {\n  filter: drop-shadow(0 0 2em #61dafbaa);\n}\n@keyframes spin {\n  from {\n    transform: rotate(0);\n  }\n  to {\n    transform: rotate(360deg);\n  }\n}\nh1 {\n  font-size: 3.2em;\n  line-height: 1.1;\n}\ncode {\n  background-color: #1a1a1a;\n  padding: 0.2em 0.4em;\n  border-radius: 0.3em;\n  font-family: monospace;\n}\n.api-tester {\n  margin: 2rem auto 0;\n  width: 100%;\n  max-width: 600px;\n  text-align: left;\n  display: flex;\n  flex-direction: column;\n  gap: 1rem;\n}\n.endpoint-row {\n  display: flex;\n  align-items: center;\n  gap: 0.5rem;\n  background: #1a1a1a;\n  padding: 0.75rem;\n  border-radius: 12px;\n  font: monospace;\n  border: 2px solid #fbf0df;\n  transition: 0.3s;\n  width: 100%;\n  box-sizing: border-box;\n}\n.endpoint-row:focus-within {\n  border-color: #f3d5a3;\n}\n.method {\n  background: #fbf0df;\n  color: #1a1a1a;\n  padding: 0.3rem 0.7rem;\n  border-radius: 8px;\n  font-weight: 700;\n  font-size: 0.9em;\n  appearance: none;\n  margin: 0;\n  width: min-content;\n  display: block;\n  flex-shrink: 0;\n  border: none;\n}\n.method option {\n  text-align: left;\n}\n.url-input {\n  width: 100%;\n  flex: 1;\n  background: 0;\n  border: 0;\n  color: #fbf0df;\n  font: 1em monospace;\n  padding: 0.2rem;\n  outline: 0;\n}\n.url-input:focus {\n  color: #fff;\n}\n.url-input::placeholder {\n  color: rgba(251, 240, 223, 0.4);\n}\n.send-button {\n  background: #fbf0df;\n  color: #1a1a1a;\n  border: 0;\n  padding: 0.4rem 1.2rem;\n  border-radius: 8px;\n  font-weight: 700;\n  transition: 0.1s;\n  cursor: var(--bun-cursor);\n}\n.send-button:hover {\n  background: #f3d5a3;\n  transform: translateY(-1px);\n  cursor: pointer;\n}\n.response-area {\n  width: 100%;\n  min-height: 120px;\n  background: #1a1a1a;\n  border: 2px solid #fbf0df;\n  border-radius: 12px;\n  padding: 0.75rem;\n  color: #fbf0df;\n  font: monospace;\n  resize: vertical;\n  box-sizing: border-box;\n}\n.response-area:focus {\n  border-color: #f3d5a3;\n}\n.response-area::placeholder {\n  color: rgba(251, 240, 223, 0.4);\n}\n@media (prefers-reduced-motion) {\n  *,\n  ::before,\n  ::after {\n    animation: none !important;\n  }\n}\n',
);

const BYTES_DOCTYPE_HTML_A_HTML_LANG_EN: Bytes = letters(
  '<!doctype html>\n<html lang="en">\n  <head>\n    <meta charset="UTF-8" />\n    <meta name="viewport" content="width=device-width, initial-scale=1.0" />\n    <link rel="icon" type="image/svg+xml" href="./logo.svg" />\n    <title>Bun + React</title>\n  </head>\n  <body>\n    <div id="root"></div>\n    <script type="module" src="./frontend.tsx"></script>\n  </body>\n</html>\n',
);

const BYTES_DOCTYPE_HTML_A_HTML_LANG_EN_2: Bytes = letters(
  '<!doctype html>\n<html lang="en">\n  <head>\n    <meta charset="UTF-8" />\n    <meta name="viewport" content="width=device-width, initial-scale=1.0" />\n    <link rel="icon" type="image/svg+xml" href="./logo.svg" />\n    <title>Bun + React</title>\n    <script type="module" src="./frontend.tsx" async></script>\n  </head>\n  <body>\n    <div id="root"></div>\n  </body>\n</html>\n',
);

const SVG_ID_BUN: Bytes = letters(
  '<svg id="Bun" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 80 70"><title>Bun Logo</title><path id="Shadow" d="M71.09,20.74c-.16-.17-.33-.34-.5-.5s-.33-.34-.5-.5-.33-.34-.5-.5-.33-.34-.5-.5-.33-.34-.5-.5-.33-.34-.5-.5-.33-.34-.5-.5A26.46,26.46,0,0,1,75.5,35.7c0,16.57-16.82,30.05-37.5,30.05-11.58,0-21.94-4.23-28.83-10.86l.5.5.5.5.5.5.5.5.5.5.5.5.5.5C19.55,65.3,30.14,69.75,42,69.75c20.68,0,37.5-13.48,37.5-30C79.5,32.69,76.46,26,71.09,20.74Z"/><g id="Body"><path id="Background" d="M73,35.7c0,15.21-15.67,27.54-35,27.54S3,50.91,3,35.7C3,26.27,9,17.94,18.22,13S33.18,3,38,3s8.94,4.13,19.78,10C67,17.94,73,26.27,73,35.7Z" style="fill:#fbf0df"/><path id="Bottom_Shadow" data-name="Bottom Shadow" d="M73,35.7a21.67,21.67,0,0,0-.8-5.78c-2.73,33.3-43.35,34.9-59.32,24.94A40,40,0,0,0,38,63.24C57.3,63.24,73,50.89,73,35.7Z" style="fill:#f6dece"/><path id="Light_Shine" data-name="Light Shine" d="M24.53,11.17C29,8.49,34.94,3.46,40.78,3.45A9.29,9.29,0,0,0,38,3c-2.42,0-5,1.25-8.25,3.13-1.13.66-2.3,1.39-3.54,2.15-2.33,1.44-5,3.07-8,4.7C8.69,18.13,3,26.62,3,35.7c0,.4,0,.8,0,1.19C9.06,15.48,20.07,13.85,24.53,11.17Z" style="fill:#fffefc"/><path id="Top" d="M35.12,5.53A16.41,16.41,0,0,1,29.49,18c-.28.25-.06.73.3.59,3.37-1.31,7.92-5.23,6-13.14C35.71,5,35.12,5.12,35.12,5.53Zm2.27,0A16.24,16.24,0,0,1,39,19c-.12.35.31.65.55.36C41.74,16.56,43.65,11,37.93,5,37.64,4.74,37.19,5.14,37.39,5.49Zm2.76-.17A16.42,16.42,0,0,1,47,17.12a.33.33,0,0,0,.65.11c.92-3.49.4-9.44-7.17-12.53C40.08,4.54,39.82,5.08,40.15,5.32ZM21.69,15.76a16.94,16.94,0,0,0,10.47-9c.18-.36.75-.22.66.18-1.73,8-7.52,9.67-11.12,9.45C21.32,16.4,21.33,15.87,21.69,15.76Z" style="fill:#ccbea7;fill-rule:evenodd"/><path id="Outline" d="M38,65.75C17.32,65.75.5,52.27.5,35.7c0-10,6.18-19.33,16.53-24.92,3-1.6,5.57-3.21,7.86-4.62,1.26-.78,2.45-1.51,3.6-2.19C32,1.89,35,.5,38,.5s5.62,1.2,8.9,3.14c1,.57,2,1.19,3.07,1.87,2.49,1.54,5.3,3.28,9,5.27C69.32,16.37,75.5,25.69,75.5,35.7,75.5,52.27,58.68,65.75,38,65.75ZM38,3c-2.42,0-5,1.25-8.25,3.13-1.13.66-2.3,1.39-3.54,2.15-2.33,1.44-5,3.07-8,4.7C8.69,18.13,3,26.62,3,35.7,3,50.89,18.7,63.25,38,63.25S73,50.89,73,35.7C73,26.62,67.31,18.13,57.78,13,54,11,51.05,9.12,48.66,7.64c-1.09-.67-2.09-1.29-3-1.84C42.63,4,40.42,3,38,3Z"/></g><g id="Mouth"><g id="Background-2" data-name="Background"><path d="M45.05,43a8.93,8.93,0,0,1-2.92,4.71,6.81,6.81,0,0,1-4,1.88A6.84,6.84,0,0,1,34,47.71,8.93,8.93,0,0,1,31.12,43a.72.72,0,0,1,.8-.81H44.26A.72.72,0,0,1,45.05,43Z" style="fill:#b71422"/></g><g id="Tongue"><path id="Background-3" data-name="Background" d="M34,47.79a6.91,6.91,0,0,0,4.12,1.9,6.91,6.91,0,0,0,4.11-1.9,10.63,10.63,0,0,0,1-1.07,6.83,6.83,0,0,0-4.9-2.31,6.15,6.15,0,0,0-5,2.78C33.56,47.4,33.76,47.6,34,47.79Z" style="fill:#ff6164"/><path id="Outline-2" data-name="Outline" d="M34.16,47a5.36,5.36,0,0,1,4.19-2.08,6,6,0,0,1,4,1.69c.23-.25.45-.51.66-.77a7,7,0,0,0-4.71-1.93,6.36,6.36,0,0,0-4.89,2.36A9.53,9.53,0,0,0,34.16,47Z"/></g><path id="Outline-3" data-name="Outline" d="M38.09,50.19a7.42,7.42,0,0,1-4.45-2,9.52,9.52,0,0,1-3.11-5.05,1.2,1.2,0,0,1,.26-1,1.41,1.41,0,0,1,1.13-.51H44.26a1.44,1.44,0,0,1,1.13.51,1.19,1.19,0,0,1,.25,1h0a9.52,9.52,0,0,1-3.11,5.05A7.42,7.42,0,0,1,38.09,50.19Zm-6.17-7.4c-.16,0-.2.07-.21.09a8.29,8.29,0,0,0,2.73,4.37A6.23,6.23,0,0,0,38.09,49a6.28,6.28,0,0,0,3.65-1.73,8.3,8.3,0,0,0,2.72-4.37.21.21,0,0,0-.2-.09Z"/></g><g id="Face"><ellipse id="Right_Blush" data-name="Right Blush" cx="53.22" cy="40.18" rx="5.85" ry="3.44" style="fill:#febbd0"/><ellipse id="Left_Bluch" data-name="Left Bluch" cx="22.95" cy="40.18" rx="5.85" ry="3.44" style="fill:#febbd0"/><path id="Eyes" d="M25.7,38.8a5.51,5.51,0,1,0-5.5-5.51A5.51,5.51,0,0,0,25.7,38.8Zm24.77,0A5.51,5.51,0,1,0,45,33.29,5.5,5.5,0,0,0,50.47,38.8Z" style="fill-rule:evenodd"/><path id="Iris" d="M24,33.64a2.07,2.07,0,1,0-2.06-2.07A2.07,2.07,0,0,0,24,33.64Zm24.77,0a2.07,2.07,0,1,0-2.06-2.07A2.07,2.07,0,0,0,48.75,33.64Z" style="fill:#fff;fill-rule:evenodd"/></g></svg>',
);

const SVG_XMLNS_HTTP: Bytes = letters(
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="-11.5 -10.23174 23 20.46348">\n  <circle cx="0" cy="0" r="2.05" fill="#61dafb"/>\n  <g stroke="#61dafb" stroke-width="1" fill="none">\n    <ellipse rx="11" ry="4.2"/>\n    <ellipse rx="11" ry="4.2" transform="rotate(60)"/>\n    <ellipse rx="11" ry="4.2" transform="rotate(120)"/>\n  </g>\n</svg>\n',
);

const IMPORT_STYLES_GLOBALS: Bytes = letters(
  '@import "../styles/globals.css";\n\n@layer base {\n  :root {\n    @apply font-sans;\n  }\n\n  body {\n    @apply grid place-items-center min-w-[320px] min-h-screen relative m-0 bg-background text-foreground;\n  }\n}\n\n/* cool Bun background animation \xf0\x9f\x98\x8e */\nbody::before {\n  content: "";\n  position: fixed;\n  inset: 0;\n  z-index: -1;\n  opacity: 0.05;\n  background: url("./logo.svg");\n  background-size: 256px;\n  transform: rotate(-12deg) scale(1.35);\n  animation: slide 30s linear infinite;\n  pointer-events: none;\n}\n\n@keyframes slide {\n  from {\n    background-position: 0 0;\n  }\n  to {\n    background-position: 256px 224px;\n  }\n}\n\n@keyframes spin {\n  from {\n    transform: rotate(0);\n  }\n  to {\n    transform: rotate(360deg);\n  }\n}\n\n@media (prefers-reduced-motion) {\n  *,\n  ::before,\n  ::after {\n    animation: none !important;\n  }\n}\n',
);

const IMPORT_TAILWINDCSS_IMPORT: Bytes = letters(
  '@import "tailwindcss";\n@import "tw-animate-css";\n\n@custom-variant dark (&:is(.dark *));\n\n@theme inline {\n  --color-background: var(--background);\n  --color-foreground: var(--foreground);\n  --color-sidebar-ring: var(--sidebar-ring);\n  --color-sidebar-border: var(--sidebar-border);\n  --color-sidebar-accent-foreground: var(--sidebar-accent-foreground);\n  --color-sidebar-accent: var(--sidebar-accent);\n  --color-sidebar-primary-foreground: var(--sidebar-primary-foreground);\n  --color-sidebar-primary: var(--sidebar-primary);\n  --color-sidebar-foreground: var(--sidebar-foreground);\n  --color-sidebar: var(--sidebar);\n  --color-chart-5: var(--chart-5);\n  --color-chart-4: var(--chart-4);\n  --color-chart-3: var(--chart-3);\n  --color-chart-2: var(--chart-2);\n  --color-chart-1: var(--chart-1);\n  --color-ring: var(--ring);\n  --color-input: var(--input);\n  --color-border: var(--border);\n  --color-destructive: var(--destructive);\n  --color-accent-foreground: var(--accent-foreground);\n  --color-accent: var(--accent);\n  --color-muted-foreground: var(--muted-foreground);\n  --color-muted: var(--muted);\n  --color-secondary-foreground: var(--secondary-foreground);\n  --color-secondary: var(--secondary);\n  --color-primary-foreground: var(--primary-foreground);\n  --color-primary: var(--primary);\n  --color-popover-foreground: var(--popover-foreground);\n  --color-popover: var(--popover);\n  --color-card-foreground: var(--card-foreground);\n  --color-card: var(--card);\n  --radius-sm: calc(var(--radius) - 4px);\n  --radius-md: calc(var(--radius) - 2px);\n  --radius-lg: var(--radius);\n  --radius-xl: calc(var(--radius) + 4px);\n}\n\n:root {\n  --radius: 0.625rem;\n  --background: oklch(1 0 0);\n  --foreground: oklch(0.145 0 0);\n  --card: oklch(1 0 0);\n  --card-foreground: oklch(0.145 0 0);\n  --popover: oklch(1 0 0);\n  --popover-foreground: oklch(0.145 0 0);\n  --primary: oklch(0.205 0 0);\n  --primary-foreground: oklch(0.985 0 0);\n  --secondary: oklch(0.97 0 0);\n  --secondary-foreground: oklch(0.205 0 0);\n  --muted: oklch(0.97 0 0);\n  --muted-foreground: oklch(0.556 0 0);\n  --accent: oklch(0.97 0 0);\n  --accent-foreground: oklch(0.205 0 0);\n  --destructive: oklch(0.577 0.245 27.325);\n  --border: oklch(0.922 0 0);\n  --input: oklch(0.922 0 0);\n  --ring: oklch(0.708 0 0);\n  --chart-1: oklch(0.646 0.222 41.116);\n  --chart-2: oklch(0.6 0.118 184.704);\n  --chart-3: oklch(0.398 0.07 227.392);\n  --chart-4: oklch(0.828 0.189 84.429);\n  --chart-5: oklch(0.769 0.188 70.08);\n  --sidebar: oklch(0.985 0 0);\n  --sidebar-foreground: oklch(0.145 0 0);\n  --sidebar-primary: oklch(0.205 0 0);\n  --sidebar-primary-foreground: oklch(0.985 0 0);\n  --sidebar-accent: oklch(0.97 0 0);\n  --sidebar-accent-foreground: oklch(0.205 0 0);\n  --sidebar-border: oklch(0.922 0 0);\n  --sidebar-ring: oklch(0.708 0 0);\n}\n\n.dark {\n  --background: oklch(0.145 0 0);\n  --foreground: oklch(0.985 0 0);\n  --card: oklch(0.205 0 0);\n  --card-foreground: oklch(0.985 0 0);\n  --popover: oklch(0.205 0 0);\n  --popover-foreground: oklch(0.985 0 0);\n  --primary: oklch(0.922 0 0);\n  --primary-foreground: oklch(0.205 0 0);\n  --secondary: oklch(0.269 0 0);\n  --secondary-foreground: oklch(0.985 0 0);\n  --muted: oklch(0.269 0 0);\n  --muted-foreground: oklch(0.708 0 0);\n  --accent: oklch(0.269 0 0);\n  --accent-foreground: oklch(0.985 0 0);\n  --destructive: oklch(0.704 0.191 22.216);\n  --border: oklch(1 0 0 / 10%);\n  --input: oklch(1 0 0 / 15%);\n  --ring: oklch(0.556 0 0);\n  --chart-1: oklch(0.488 0.243 264.376);\n  --chart-2: oklch(0.696 0.17 162.48);\n  --chart-3: oklch(0.769 0.188 70.08);\n  --chart-4: oklch(0.627 0.265 303.9);\n  --chart-5: oklch(0.645 0.246 16.439);\n  --sidebar: oklch(0.205 0 0);\n  --sidebar-foreground: oklch(0.985 0 0);\n  --sidebar-primary: oklch(0.488 0.243 264.376);\n  --sidebar-primary-foreground: oklch(0.985 0 0);\n  --sidebar-accent: oklch(0.269 0 0);\n  --sidebar-accent-foreground: oklch(0.985 0 0);\n  --sidebar-border: oklch(1 0 0 / 10%);\n  --sidebar-ring: oklch(0.556 0 0);\n}\n\n@layer base {\n  * {\n    @apply border-border outline-ring/50;\n  }\n  body {\n    @apply bg-background text-foreground;\n  }\n}\n',
);

const IMPORT_TAILWINDCSS_LAYER: Bytes = letters(
  '@import "tailwindcss";\n\n@layer base {\n  :root {\n    @apply text-[rgba(255,255,255,0.87)] bg-[#242424] font-sans;\n  }\n\n  body {\n    @apply grid place-items-center min-w-[320px] min-h-screen relative m-0;\n  }\n}\n\nbody::before {\n  content: "";\n  position: fixed;\n  inset: 0;\n  z-index: -1;\n  opacity: 0.05;\n  background: url("./logo.svg");\n  background-size: 256px;\n  transform: rotate(-12deg) scale(1.35);\n  animation: slide 30s linear infinite;\n  pointer-events: none;\n}\n\n@keyframes slide {\n  from {\n    background-position: 0 0;\n  }\n  to {\n    background-position: 256px 224px;\n  }\n}\n\n@keyframes spin {\n  from {\n    transform: rotate(0);\n  }\n  to {\n    transform: rotate(360deg);\n  }\n}\n\n@media (prefers-reduced-motion) {\n  *,\n  ::before,\n  ::after {\n    animation: none !important;\n  }\n}\n',
);

const SERVE_STATIC_ENV: Bytes = letters(
  '[serve.static]\nenv = "BUN_PUBLIC_*"\n\n[lint]\n# typeAware = true   # also run the rules that need types\n\n[lint.rules]\n# "no-console" = "warn"\n# "eqeqeq" = ["error", "smart"]\n',
);

const BYTES_SERVE_STATIC_A_PLUGINS_BUN: Bytes = letters(
  '[serve.static]\nplugins = ["bun-plugin-tailwind"]\nenv = "BUN_PUBLIC_*"\n\n[lint]\n# typeAware = true   # also run the rules that need types\n\n[lint.rules]\n# "no-console" = "warn"\n# "eqeqeq" = ["error", "smart"]\n',
);

const SCHEMA_HTTPS_UI: Bytes = letters(
  '{\n  "$schema": "https://ui.shadcn.com/schema.json",\n  "style": "new-york",\n  "rsc": false,\n  "tsx": true,\n  "tailwind": {\n    "config": "",\n    "css": "styles/globals.css",\n    "baseColor": "neutral",\n    "cssVariables": true,\n    "prefix": ""\n  },\n  "aliases": {\n    "components": "@/components",\n    "utils": "@/lib/utils",\n    "ui": "@/components/ui",\n    "lib": "@/lib",\n    "hooks": "@/hooks"\n  },\n  "iconLibrary": "lucide"\n}\n',
);

const COMPILEROPTIONS_ENVIRONMENT_SETUP: Bytes = letters(
  '{\n  "compilerOptions": {\n    // Environment setup & latest features\n    "lib": ["ESNext", "DOM"],\n    "target": "ESNext",\n    "module": "Preserve",\n    "moduleDetection": "force",\n    "jsx": "react-jsx",\n    "allowJs": true,\n    "types": ["bun", "react"],\n\n    // Bundler mode\n    "moduleResolution": "bundler",\n    "allowImportingTsExtensions": true,\n    "verbatimModuleSyntax": true,\n    "noEmit": true,\n\n    // Best practices\n    "strict": true,\n    "skipLibCheck": true,\n    "noFallthroughCasesInSwitch": true,\n    "noUncheckedIndexedAccess": true,\n    "noImplicitOverride": true,\n\n    "paths": {\n      "@/*": ["./src/*"]\n    },\n\n    // Some stricter flags (disabled by default)\n    "noUnusedLocals": false,\n    "noUnusedParameters": false,\n    "noPropertyAccessFromIndexSignature": false\n  },\n\n  "exclude": ["dist", "node_modules"]\n}\n',
);

const BYTES_A_NAME_BUN_REACT_TEMPLAT: Bytes = letters(
  '{\n  "name": "bun-react-template",\n  "version": "0.1.0",\n  "private": true,\n  "type": "module",\n  "scripts": {\n    "dev": "bun --hot src/index.ts",\n    "build": "bun build ./src/index.html --outdir=dist --sourcemap --target=browser --minify --define:process.env.NODE_ENV=\'\\"production\\"\' --env=\'BUN_PUBLIC_*\'",\n    "start": "NODE_ENV=production bun src/index.ts",\n    "typecheck": "bun check"\n  },\n  "dependencies": {\n    "react": "^19",\n    "react-dom": "^19"\n  },\n  "devDependencies": {\n    "@types/react": "^19",\n    "@types/react-dom": "^19",\n    "@types/bun": "latest"\n  },\n  "peerDependencies": {\n    "typescript": "^7"\n  }\n}\n',
);

const BYTES_A_NAME_BUN_REACT_TEMPLAT_2: Bytes = letters(
  '{\n  "name": "bun-react-template",\n  "version": "0.1.0",\n  "private": true,\n  "type": "module",\n  "scripts": {\n    "dev": "bun --hot src/index.ts",\n    "start": "NODE_ENV=production bun src/index.ts",\n    "build": "bun run build.ts",\n    "typecheck": "bun check"\n  },\n  "dependencies": {\n    "bun-plugin-tailwind": "^0.1.2",\n    "react": "^19",\n    "react-dom": "^19",\n    "tailwindcss": "^4.1.11"\n  },\n  "devDependencies": {\n    "@types/react": "^19",\n    "@types/react-dom": "^19",\n    "@types/bun": "latest"\n  },\n  "peerDependencies": {\n    "typescript": "^7"\n  }\n}\n',
);

const BYTES_A_NAME_BUN_REACT_TEMPLAT_3: Bytes = letters(
  '{\n  "name": "bun-react-template",\n  "version": "0.1.0",\n  "private": true,\n  "type": "module",\n  "scripts": {\n    "dev": "bun --hot src/index.ts",\n    "start": "NODE_ENV=production bun src/index.ts",\n    "build": "bun run build.ts",\n    "typecheck": "bun check"\n  },\n  "dependencies": {\n    "@radix-ui/react-label": "^2.1.7",\n    "@radix-ui/react-select": "^2.2.6",\n    "@radix-ui/react-slot": "^1.2.3",\n    "bun-plugin-tailwind": "^0.1.2",\n    "class-variance-authority": "^0.7.1",\n    "clsx": "^2.1.1",\n    "lucide-react": "^1",\n    "react": "^19",\n    "react-dom": "^19",\n    "tailwind-merge": "^3.3.1",\n    "tw-animate-css": "^1.4.0"\n  },\n  "devDependencies": {\n    "@types/react": "^19",\n    "@types/react-dom": "^19",\n    "@types/bun": "latest",\n    "tailwindcss": "^4.1.11"\n  },\n  "peerDependencies": {\n    "typescript": "^7"\n  }\n}\n',
);

const BYTES_A_SERVE_STATIC_A_PLUGINS_BU: Bytes = letters(
  '\n[serve.static]\nplugins = ["bun-plugin-tailwind"]\nenv = "BUN_PUBLIC_*"\n\n[lint]\n# typeAware = true   # also run the rules that need types\n\n[lint.rules]\n# "no-console" = "warn"\n# "eqeqeq" = ["error", "smart"]\n',
);

const BUN_BUILD_SRC: Bytes = letters(
  "bun build ./src/index.html --outdir=dist --sourcemap --target=browser --minify --define:process.env.NODE_ENV='\"production\"' --env='BUN_PUBLIC_*'",
);

const BYTES_IMPORT_AS_REACT_FROM_REACT_22: Bytes = letters(
  'import * as React from "react";\n\nimport { cn } from "@/lib/utils";\n\nfunction Card({ className, ...props }: React.ComponentProps<"div">) {\n  return (\n    <div\n      data-slot="card"\n      className={cn(\n        "bg-card text-card-foreground flex flex-col gap-6 rounded-xl border py-6 shadow-sm",\n        className,\n      )}\n      {...props}\n    />\n  );\n}\n\nfunction CardHeader({ className, ...props }: React.ComponentProps<"div">) {\n  return (\n    <div\n      data-slot="card-header"\n      className={cn(\n        "@container/card-header grid auto-rows-min grid-rows-[auto_auto] items-start gap-2 px-6 has-data-[slot=card-action]:grid-cols-[1fr_auto] [.border-b]:pb-6",\n        className,\n      )}\n      {...props}\n    />\n  );\n}\n\nfunction CardTitle({ className, ...props }: React.ComponentProps<"div">) {\n  return (\n    <div\n      data-slot="card-title"\n      className={cn("leading-none font-semibold", className)}\n      {...props}\n    />\n  );\n}\n\nfunction CardDescription({ className, ...props }: React.ComponentProps<"div">) {\n  return (\n    <div\n      data-slot="card-description"\n      className={cn("text-muted-foreground text-sm", className)}\n      {...props}\n    />\n  );\n}\n\nfunction CardAction({ className, ...props }: React.ComponentProps<"div">) {\n  return (\n    <div\n      data-slot="card-action"\n      className={cn(\n        "col-start-2 row-span-2 row-start-1 self-start justify-self-end",\n        className,\n      )}\n      {...props}\n    />\n  );\n}\n\nfunction CardContent({ className, ...props }: React.ComponentProps<"div">) {\n  return (\n    <div\n      data-slot="card-content"\n      className={cn("px-6", className)}\n      {...props}\n    />\n  );\n}\n\nfunction CardFooter({ className, ...props }: React.ComponentProps<"div">) {\n  return (\n    <div\n      data-slot="card-footer"\n      className={cn("flex items-center px-6 [.border-t]:pt-6", className)}\n      {...props}\n    />\n  );\n}\n\nexport {\n  Card,\n  CardAction,\n  CardContent,\n  CardDescription,\n  CardFooter,\n  CardHeader,\n  CardTitle,\n};\n',
);

const BYTES_IMPORT_AS_REACT_FROM_REACT_2: Bytes = letters(
  'import * as React from "react";\n\nimport { cn } from "@/lib/utils";\n\nfunction Input({ className, type, ...props }: React.ComponentProps<"input">) {\n  return (\n    <input\n      type={type}\n      data-slot="input"\n      className={cn(\n        "file:text-foreground placeholder:text-muted-foreground selection:bg-primary selection:text-primary-foreground dark:bg-input/30 border-input h-9 w-full min-w-0 rounded-md border bg-transparent px-3 py-1 text-base shadow-xs transition-[color,box-shadow] outline-none file:inline-flex file:h-7 file:border-0 file:bg-transparent file:text-sm file:font-medium disabled:pointer-events-none disabled:cursor-not-allowed disabled:opacity-50 md:text-sm",\n        "focus-visible:border-ring focus-visible:ring-ring/50 focus-visible:ring-[3px]",\n        "aria-invalid:ring-destructive/20 dark:aria-invalid:ring-destructive/40 aria-invalid:border-destructive",\n        className,\n      )}\n      {...props}\n    />\n  );\n}\n\nexport { Input };\n',
);

const BYTES_IMPORT_AS_REACT_FROM_REACT_3: Bytes = letters(
  'import * as React from "react";\n\nimport { cn } from "@/lib/utils";\n\nfunction Textarea({ className, ...props }: React.ComponentProps<"textarea">) {\n  return (\n    <textarea\n      data-slot="textarea"\n      className={cn(\n        "border-input placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-ring/50 aria-invalid:ring-destructive/20 dark:aria-invalid:ring-destructive/40 aria-invalid:border-destructive dark:bg-input/30 flex field-sizing-content min-h-16 w-full rounded-md border bg-transparent px-3 py-2 text-base shadow-xs transition-[color,box-shadow] outline-none focus-visible:ring-[3px] disabled:cursor-not-allowed disabled:opacity-50 md:text-sm",\n        className,\n      )}\n      {...props}\n    />\n  );\n}\n\nexport { Textarea };\n',
);

const BYTES_IMPORT_APITESTER_FROM_A: Bytes = letters(
  'import { APITester } from "./APITester";\nimport "./index.css";\n\nimport logo from "./logo.svg";\nimport reactLogo from "./react.svg";\n\nexport function App() {\n  return (\n    <div className="app">\n      <div className="logo-container">\n        <img src={logo} alt="Bun Logo" className="logo bun-logo" />\n        <img src={reactLogo} alt="React Logo" className="logo react-logo" />\n      </div>\n\n      <h1>Bun + React</h1>\n      <p>\n        Edit <code>src/App.tsx</code> and save to test HMR\n      </p>\n      <APITester />\n    </div>\n  );\n}\n\nexport default App;\n',
);

const BYTES_IMPORT_APITESTER_FROM_A_2: Bytes = letters(
  'import { APITester } from "./APITester";\nimport "./index.css";\n\nimport logo from "./logo.svg";\nimport reactLogo from "./react.svg";\n\nexport function App() {\n  return (\n    <div className="max-w-7xl mx-auto p-8 text-center relative z-10">\n      <div className="flex justify-center items-center gap-8 mb-8">\n        <img\n          src={logo}\n          alt="Bun Logo"\n          className="h-24 p-6 transition-all duration-300 hover:drop-shadow-[0_0_2em_#646cffaa] scale-120"\n        />\n        <img\n          src={reactLogo}\n          alt="React Logo"\n          className="h-24 p-6 transition-all duration-300 hover:drop-shadow-[0_0_2em_#61dafbaa] animate-[spin_20s_linear_infinite]"\n        />\n      </div>\n\n      <h1 className="text-5xl font-bold my-4 leading-tight">Bun + React</h1>\n      <p>\n        Edit{" "}\n        <code className="bg-[#1a1a1a] px-2 py-1 rounded font-mono">\n          src/App.tsx\n        </code>{" "}\n        and save to test HMR\n      </p>\n      <APITester />\n    </div>\n  );\n}\n\nexport default App;\n',
);

const IMPORT_BUTTON_FROM: Bytes = letters(
  'import { Button } from "@/components/ui/button";\nimport { Input } from "@/components/ui/input";\nimport { Label } from "@/components/ui/label";\nimport {\n  Select,\n  SelectContent,\n  SelectItem,\n  SelectTrigger,\n  SelectValue,\n} from "@/components/ui/select";\nimport { Textarea } from "@/components/ui/textarea";\nimport { useRef, type FormEvent } from "react";\n\nexport function APITester() {\n  const responseInputRef = useRef<HTMLTextAreaElement>(null);\n\n  const testEndpoint = async (e: FormEvent<HTMLFormElement>) => {\n    e.preventDefault();\n\n    try {\n      const form = e.currentTarget;\n      const formData = new FormData(form);\n      const endpoint = formData.get("endpoint") as string;\n      const url = new URL(endpoint, location.href);\n      const method = formData.get("method") as string;\n      const res = await fetch(url, { method });\n\n      const data: unknown = await res.json();\n      responseInputRef.current!.value = JSON.stringify(data, null, 2);\n    } catch (error) {\n      responseInputRef.current!.value = String(error);\n    }\n  };\n\n  return (\n    <div className="flex flex-col gap-6">\n      <form onSubmit={testEndpoint} className="flex items-center gap-2">\n        <Label htmlFor="method" className="sr-only">\n          Method\n        </Label>\n        <Select name="method" defaultValue="GET">\n          <SelectTrigger className="w-[100px]" id="method">\n            <SelectValue placeholder="Method" />\n          </SelectTrigger>\n          <SelectContent align="start">\n            <SelectItem value="GET">GET</SelectItem>\n            <SelectItem value="PUT">PUT</SelectItem>\n          </SelectContent>\n        </Select>\n        <Label htmlFor="endpoint" className="sr-only">\n          Endpoint\n        </Label>\n        <Input\n          id="endpoint"\n          type="text"\n          name="endpoint"\n          defaultValue="/api/hello"\n          placeholder="/api/hello"\n        />\n        <Button type="submit" variant="secondary">\n          Send\n        </Button>\n      </form>\n      <Label htmlFor="response" className="sr-only">\n        Response\n      </Label>\n      <Textarea\n        ref={responseInputRef}\n        id="response"\n        readOnly\n        placeholder="Response will appear here..."\n        className="min-h-[140px] font-mono resize-y"\n      />\n    </div>\n  );\n}\n',
);

const IMPORT_SERVE_FROM: Bytes = letters(
  'import { serve } from "bun";\nimport index from "./index.html";\n\nconst server = serve({\n  routes: {\n    // Serve index.html for all unmatched routes.\n    "/*": index,\n\n    "/api/hello": {\n      GET() {\n        return Response.json({\n          message: "Hello, world!",\n          method: "GET",\n        });\n      },\n      PUT() {\n        return Response.json({\n          message: "Hello, world!",\n          method: "PUT",\n        });\n      },\n    },\n\n    "/api/hello/:name": (req) => {\n      const name = req.params.name;\n      return Response.json({\n        message: `Hello, ${name}!`,\n      });\n    },\n  },\n\n  development: process.env.NODE_ENV !== "production" && {\n    // Enable browser hot reloading in development\n    hmr: true,\n\n    // Echo console logs from the browser to the server\n    console: true,\n  },\n});\n\nconsole.log(`\xf0\x9f\x9a\x80 Server running at ${server.url}`);\n',
);

const IMPORT_SLOT_FROM: Bytes = letters(
  'import { Slot } from "@radix-ui/react-slot";\nimport { cva, type VariantProps } from "class-variance-authority";\nimport * as React from "react";\n\nimport { cn } from "@/lib/utils";\n\nconst buttonVariants = cva(\n  "inline-flex items-center justify-center gap-2 whitespace-nowrap rounded-md text-sm font-medium transition-all disabled:pointer-events-none disabled:opacity-50 [&_svg]:pointer-events-none [&_svg:not([class*=\'size-\'])]:size-4 shrink-0 [&_svg]:shrink-0 outline-none focus-visible:border-ring focus-visible:ring-ring/50 focus-visible:ring-[3px] aria-invalid:ring-destructive/20 dark:aria-invalid:ring-destructive/40 aria-invalid:border-destructive",\n  {\n    variants: {\n      variant: {\n        default: "bg-primary text-primary-foreground hover:bg-primary/90",\n        destructive:\n          "bg-destructive text-white hover:bg-destructive/90 focus-visible:ring-destructive/20 dark:focus-visible:ring-destructive/40 dark:bg-destructive/60",\n        outline:\n          "border bg-background shadow-xs hover:bg-accent hover:text-accent-foreground dark:bg-input/30 dark:border-input dark:hover:bg-input/50",\n        secondary:\n          "bg-secondary text-secondary-foreground hover:bg-secondary/80",\n        ghost:\n          "hover:bg-accent hover:text-accent-foreground dark:hover:bg-accent/50",\n        link: "text-primary underline-offset-4 hover:underline",\n      },\n      size: {\n        default: "h-9 px-4 py-2 has-[>svg]:px-3",\n        sm: "h-8 rounded-md gap-1.5 px-3 has-[>svg]:px-2.5",\n        lg: "h-10 rounded-md px-6 has-[>svg]:px-4",\n        icon: "size-9",\n        "icon-sm": "size-8",\n        "icon-lg": "size-10",\n      },\n    },\n    defaultVariants: {\n      variant: "default",\n      size: "default",\n    },\n  },\n);\n\nfunction Button({\n  className,\n  variant,\n  size,\n  asChild = false,\n  ...props\n}: React.ComponentProps<"button"> &\n  VariantProps<typeof buttonVariants> & {\n    asChild?: boolean;\n  }) {\n  const Comp = asChild ? Slot : "button";\n\n  return (\n    <Comp\n      data-slot="button"\n      className={cn(buttonVariants({ variant, size, className }))}\n      {...props}\n    />\n  );\n}\n\nexport { Button, buttonVariants };\n',
);

const IMPORT_TYPE_CLASSVALUE: Bytes = letters(
  'import { type ClassValue, clsx } from "clsx";\nimport { twMerge } from "tailwind-merge";\n\nexport function cn(...inputs: ClassValue[]) {\n  return twMerge(clsx(inputs));\n}\n',
);

const BYTES_IMPORT_USEREF_TYPE_FORMEVEN: Bytes = letters(
  'import { useRef, type FormEvent } from "react";\n\nexport function APITester() {\n  const responseInputRef = useRef<HTMLTextAreaElement>(null);\n\n  const testEndpoint = async (e: FormEvent<HTMLFormElement>) => {\n    e.preventDefault();\n\n    try {\n      const form = e.currentTarget;\n      const formData = new FormData(form);\n      const endpoint = formData.get("endpoint") as string;\n      const url = new URL(endpoint, location.href);\n      const method = formData.get("method") as string;\n      const res = await fetch(url, { method });\n\n      const data: unknown = await res.json();\n      responseInputRef.current!.value = JSON.stringify(data, null, 2);\n    } catch (error) {\n      responseInputRef.current!.value = String(error);\n    }\n  };\n\n  return (\n    <div className="api-tester">\n      <form onSubmit={testEndpoint} className="endpoint-row">\n        <select name="method" className="method">\n          <option value="GET">GET</option>\n          <option value="PUT">PUT</option>\n        </select>\n        <input\n          type="text"\n          name="endpoint"\n          defaultValue="/api/hello"\n          className="url-input"\n          placeholder="/api/hello"\n        />\n        <button type="submit" className="send-button">\n          Send\n        </button>\n      </form>\n      <textarea\n        ref={responseInputRef}\n        readOnly\n        placeholder="Response will appear here..."\n        className="response-area"\n      />\n    </div>\n  );\n}\n',
);

const BYTES_IMPORT_USEREF_TYPE_FORMEVEN_2: Bytes = letters(
  'import { useRef, type FormEvent } from "react";\n\nexport function APITester() {\n  const responseInputRef = useRef<HTMLTextAreaElement>(null);\n\n  const testEndpoint = async (e: FormEvent<HTMLFormElement>) => {\n    e.preventDefault();\n\n    try {\n      const form = e.currentTarget;\n      const formData = new FormData(form);\n      const endpoint = formData.get("endpoint") as string;\n      const url = new URL(endpoint, location.href);\n      const method = formData.get("method") as string;\n      const res = await fetch(url, { method });\n\n      const data: unknown = await res.json();\n      responseInputRef.current!.value = JSON.stringify(data, null, 2);\n    } catch (error) {\n      responseInputRef.current!.value = String(error);\n    }\n  };\n\n  return (\n    <div className="mt-8 mx-auto w-full max-w-2xl text-left flex flex-col gap-4">\n      <form\n        onSubmit={testEndpoint}\n        className="flex items-center gap-2 bg-[#1a1a1a] p-3 rounded-xl font-mono border-2 border-[#fbf0df] transition-colors duration-300 focus-within:border-[#f3d5a3] w-full"\n      >\n        <select\n          name="method"\n          className="bg-[#fbf0df] text-[#1a1a1a] py-1.5 px-3 rounded-lg font-bold text-sm min-w-[0px] appearance-none cursor-pointer hover:bg-[#f3d5a3] transition-colors duration-100"\n        >\n          <option value="GET" className="py-1">\n            GET\n          </option>\n          <option value="PUT" className="py-1">\n            PUT\n          </option>\n        </select>\n        <input\n          type="text"\n          name="endpoint"\n          defaultValue="/api/hello"\n          className="w-full flex-1 bg-transparent border-0 text-[#fbf0df] font-mono text-base py-1.5 px-2 outline-none focus:text-white placeholder-[#fbf0df]/40"\n          placeholder="/api/hello"\n        />\n        <button\n          type="submit"\n          className="bg-[#fbf0df] text-[#1a1a1a] border-0 px-5 py-1.5 rounded-lg font-bold transition-all duration-100 hover:bg-[#f3d5a3] hover:-translate-y-px cursor-pointer whitespace-nowrap"\n        >\n          Send\n        </button>\n      </form>\n      <textarea\n        ref={responseInputRef}\n        readOnly\n        placeholder="Response will appear here..."\n        className="w-full min-h-[140px] bg-[#1a1a1a] border-2 border-[#fbf0df] rounded-xl p-3 text-[#fbf0df] font-mono resize-y focus:border-[#f3d5a3] placeholder-[#fbf0df]/40"\n      />\n    </div>\n  );\n}\n',
);

const IMPORT_CARD_CARDCONTENT: Bytes = letters(
  'import {\n  Card,\n  CardContent,\n  CardDescription,\n  CardHeader,\n  CardTitle,\n} from "@/components/ui/card";\nimport { APITester } from "./APITester";\nimport "./index.css";\n\nimport logo from "./logo.svg";\nimport reactLogo from "./react.svg";\n\nexport function App() {\n  return (\n    <div className="container mx-auto p-8 text-center relative z-10">\n      <div className="flex justify-center items-center gap-8 mb-8">\n        <img\n          src={logo}\n          alt="Bun Logo"\n          className="h-36 p-6 transition-all duration-300 hover:drop-shadow-[0_0_2em_#646cffaa] scale-120"\n        />\n        <img\n          src={reactLogo}\n          alt="React Logo"\n          className="h-36 p-6 transition-all duration-300 hover:drop-shadow-[0_0_2em_#61dafbaa] [animation:spin_20s_linear_infinite]"\n        />\n      </div>\n      <Card>\n        <CardHeader className="gap-4">\n          <CardTitle className="text-3xl font-bold">Bun + React</CardTitle>\n          <CardDescription>\n            Edit{" "}\n            <code className="rounded bg-muted px-[0.3rem] py-[0.2rem] font-mono">\n              src/App.tsx\n            </code>{" "}\n            and save to test HMR\n          </CardDescription>\n        </CardHeader>\n        <CardContent>\n          <APITester />\n        </CardContent>\n      </Card>\n    </div>\n  );\n}\n\nexport default App;\n',
);

const IMPORT_TAILWIND_FROM: Bytes = letters(
  'import tailwind from "bun-plugin-tailwind";\nimport { rm } from "node:fs/promises";\nimport path from "node:path";\n\nconst outdir = path.join(process.cwd(), "dist");\nawait rm(outdir, { recursive: true, force: true });\n\nconst entrypoints = [...new Bun.Glob("src/**/*.html").scanSync()];\n\nconst result = await Bun.build({\n  entrypoints,\n  outdir,\n  plugins: [tailwind],\n  minify: true,\n  target: "browser",\n  sourcemap: "linked",\n  define: {\n    "process.env.NODE_ENV": JSON.stringify("production"),\n  },\n});\n\nfor (const output of result.outputs) {\n  console.log(\n    ` ${path.relative(process.cwd(), output.path)}  ${(output.size / 1024).toFixed(1)} KB`,\n  );\n}\n',
);

const PATHS_TO_TRY_TABLE: Lasting<Bytes[]> = [
  letters("index.mts"),
  letters("index.tsx"),
  letters("index.ts"),
  letters("index.jsx"),
  letters("index.mjs"),
  letters("index.js"),
  letters("src/index.mts"),
  letters("src/index.tsx"),
  letters("src/index.ts"),
  letters("src/index.jsx"),
  letters("src/index.mjs"),
  letters("src/index.js"),
];

const SCRIPTS_TABLE: Lasting<Bytes[]> = [
  letters("dev"),
  letters("bun './**/*.html'"),
  letters("build"),
  letters("bun 'REPLACE_ME_WITH_YOUR_APP_FILE_NAME.build.ts'"),
];

const SCRIPTS_DEV_ETC: Lasting<Bytes[]> = [
  letters("dev"),
  letters("bun --hot ."),
  letters("static"),
  BUN_BUILD_SRC,
  letters("build"),
  letters("NODE_ENV=production bun ."),
];

function projectTemplateChoiceCOUNT(): 3 {
  return 3;
}

function projectTemplateChoiceDEFAULT(): ProjectTemplateChoice {
  return PROJECT_TEMPLATE_CHOICE_DEFAULT;
}

function projectTemplateChoiceToIndex(self: ProjectTemplateChoice): usize {
  return self;
}

function reactTemplateChoiceCOUNT(): 3 {
  return 3;
}

function reactTemplateChoiceDEFAULT(): ReactTemplateChoice {
  return REACT_TEMPLATE_CHOICE_DEFAULT;
}

function reactTemplateChoiceToIndex(self: ReactTemplateChoice): usize {
  return self;
}

export function initCommandPrompt(label: string, default_: Bytes): Buf {
  // label is a runtime parameter that may contain <tag> markup
  pretty(`${label}`, argumentsIntoPrettyBufPrettyFmtInput);
  if (default_.length !== 0) {
    printTintedTo(Destination.Stdout, c => `${c.d}(${asUtf8(default_)}):${c.r} `);
  }
  flush();
  // unset `ENABLE_VIRTUAL_TERMINAL_INPUT` on windows. This prevents backspace from
  // deleting the entire line
  const input = pinned(new Buf());
  viaError(() => bufferedStdinReadUntilDelimiter(input, 10, 0x400));
  if (endsWithChar(input.bytes(), 13)) input.length > 0 ? input.pop() : null;
  if (input.length !== 0) return input.moved();
  input.length = 0;
  input.add(default_);
  // Callers that need a C string can push a NUL themselves.
  return input.moved();
}

function initCommandProcessRadioButton<
  C,
  OfC extends { COUNT(): 3; fromIndex(i: usize): C; fmt(projectTemplateChoice: C): string; DEFAULT(): C; toIndex(self: C): usize },
>(label: Bytes, ofC: OfC): C {
  const colors = enableAnsiColorsStdout();
  // PERF: built at runtime once.
  // template selected at runtime per enum variant
  const end = ofC.COUNT();
  const choices = pinned(new Vec<Pinned<Buf>>());
  choices.reserve(end);
  for (let i = 0; i < end; i++) choices.push(prettyFmtRt(ofC.fmt(ofC.fromIndex(i)), colors));
  const p = label;
  printTintedTo(Destination.Stdout, c => `${c.r}${c.cyan}?${c.r} ${asUtf8(p)}${c.d} - Press return to submit.${c.r}\n`);
  // Print the question prompt
  // hide cursor
  if (colors) print("\u001b[?25l");
  const guard = pinned(
    scopeguardGuard<true>(true, given => {
      if (colors) {
        // show cursor
        print("\u001b[?25h");
        return;
      }
    }),
  );
  try {
    let selected = ofC.DEFAULT();
    let initialDraw: boolean = true;
    let reprintMenu: boolean = true;
    const stdin = stdinReader();
    for (;;) {
      // `reprintMenu` is flipped to false on the error paths before returning.
      // Shaped for borrowck — can't both borrow `selected`/`initialDraw`
      // in a scopeguard closure and mutate them in the loop. Instead inline the
      // cleanup at every return point.
      // Move cursor up to prompt line
      // Move cursor up by number of choices
      if (!initialDraw) up(choices.length);
      initialDraw = false;
      // Print options vertically
      const bufs = choices.all();
      for (let i = 0; i < bufs.length; i++) {
        const option = bufs[i];
        if (i === ofC.toIndex(selected)) {
          if (colors) {
            printTintedTo(Destination.Stdout, c => `${c.r}${c.cyan}\xe2\x9d\xaf${c.r}   `);
          } else if (enableColorFor(Destination.Stdout)) {
            printTo(Destination.Stdout, "\u001b[0m\u001b[36m\u001b[0m   ");
          } else {
            printTo(Destination.Stdout, "   ");
          }
          if (colors) {
            print(`\u001b[4m${formatted(f => prettyBufFmt(option, f))}\u001b[24m\u001b[0K\n`);
          } else {
            print(`    ${formatted(f => prettyBufFmt(option, f))}\u001b[0K\n`);
          }
        } else {
          print(`    ${formatted(f => prettyBufFmt(option, f))}\u001b[0K\n`);
        }
      }
      // Clear from cursor to end of screen
      clearToEnd();
      flush();
      // Read a single character
      const result = caught(() => stdin.takeByte(), ThrownErrorError);
      if (result instanceof ThrownErrorError) {
        if (!initialDraw) up(choices.length + 1);
        clearToEnd();
        // Print final selection
        if (reprintMenu) {
          const p = choices.room[ofC.toIndex(selected)];
          printTintedTo(
            Destination.Stdout,
            c => `${c.r}${c.green}\xe2\x9c\x93${c.r} ${asUtf8(label)}${c.d}:${c.r} ${formatted(f => prettyBufFmt(p, f))}${c.r}\n`,
          );
        }
        return selected;
      }
      const b = result;
      const byte: u8 = b;
      switch (byte) {
        case 10:
        case 13:
          if (!initialDraw) up(choices.length + 1);
          clearToEnd();
          if (reprintMenu) {
            const p = choices.room[ofC.toIndex(selected)];
            printTintedTo(
              Destination.Stdout,
              c => `${c.r}${c.green}\xe2\x9c\x93${c.r} ${asUtf8(label)}${c.d}:${c.r} ${formatted(f => prettyBufFmt(p, f))}${c.r}\n`,
            );
          }
          return selected;
        case 3:
        case 4:
          // ctrl+c, ctrl+d
          reprintMenu = false;
          if (!initialDraw) up(choices.length + 1);
          clearToEnd();
          if (reprintMenu) {
            const p = choices.room[ofC.toIndex(selected)];
            printTintedTo(
              Destination.Stdout,
              c => `${c.r}${c.green}\xe2\x9c\x93${c.r} ${asUtf8(label)}${c.d}:${c.r} ${formatted(f => prettyBufFmt(p, f))}${c.r}\n`,
            );
          }
          throw new ThrownRuntimeErrorError({ kind: ErrorKind.Core, value: { kind: ErrorTag.EndOfStream } });
        case ch("1"):
        case ch("2"):
        case ch("3"):
        case ch("4"):
        case ch("5"):
        case ch("6"):
        case ch("7"):
        case ch("8"):
        case ch("9"): {
          const choice = (byte - ch("1")) & 255;
          if (choice < choices.length) {
            if (!initialDraw) up(choices.length + 1);
            clearToEnd();
            if (reprintMenu) {
              const p = choices.room[ofC.toIndex(selected)];
              printTintedTo(
                Destination.Stdout,
                c => `${c.r}${c.green}\xe2\x9c\x93${c.r} ${asUtf8(label)}${c.d}:${c.r} ${formatted(f => prettyBufFmt(p, f))}${c.r}\n`,
              );
            }
            // `selected` is intentionally NOT updated before returning,
            // so the reprinted menu shows the previously highlighted
            // option, not the one just picked (long-standing behavior).
            return ofC.fromIndex(choice);
          }
          break;
        }
        case ch("j"):
          if (ofC.toIndex(selected) === choices.length - 1) selected = ofC.fromIndex(0);
          else selected = ofC.fromIndex(ofC.toIndex(selected) + 1);
          break;
        case ch("k"):
          if (ofC.toIndex(selected) === 0) selected = ofC.fromIndex(choices.length - 1);
          else selected = ofC.fromIndex(ofC.toIndex(selected) - 1);
          break;
        case 27: {
          // ESC sequence
          // Return immediately on plain ESC
          const b = caught(() => stdin.takeByte(), ThrownErrorError);
          if (b instanceof ThrownErrorError) {
            reprintMenu = false;
            if (!initialDraw) up(choices.length + 1);
            clearToEnd();
            if (reprintMenu) {
              const p = choices.room[ofC.toIndex(selected)];
              printTintedTo(
                Destination.Stdout,
                c => `${c.r}${c.green}\xe2\x9c\x93${c.r} ${asUtf8(label)}${c.d}:${c.r} ${formatted(f => prettyBufFmt(p, f))}${c.r}\n`,
              );
            }
            throw new ThrownRuntimeErrorError({ kind: ErrorKind.Core, value: { kind: ErrorTag.EndOfStream } });
          }
          const next: u8 = b;
          if (next !== ch("[")) {
            reprintMenu = false;
            if (!initialDraw) up(choices.length + 1);
            clearToEnd();
            if (reprintMenu) {
              const p = choices.room[ofC.toIndex(selected)];
              printTintedTo(
                Destination.Stdout,
                c => `${c.r}${c.green}\xe2\x9c\x93${c.r} ${asUtf8(label)}${c.d}:${c.r} ${formatted(f => prettyBufFmt(p, f))}${c.r}\n`,
              );
            }
            throw new ThrownRuntimeErrorError({ kind: ErrorKind.Core, value: { kind: ErrorTag.EndOfStream } });
          }
          // Read arrow key
          const b2 = caught(() => stdin.takeByte(), ThrownErrorError);
          if (b2 instanceof ThrownErrorError) {
            reprintMenu = false;
            if (!initialDraw) up(choices.length + 1);
            clearToEnd();
            if (reprintMenu) {
              const p = choices.room[ofC.toIndex(selected)];
              printTintedTo(
                Destination.Stdout,
                c => `${c.r}${c.green}\xe2\x9c\x93${c.r} ${asUtf8(label)}${c.d}:${c.r} ${formatted(f => prettyBufFmt(p, f))}${c.r}\n`,
              );
            }
            throw new ThrownRuntimeErrorError({ kind: ErrorKind.Core, value: { kind: ErrorTag.EndOfStream } });
          }
          const arrow: u8 = b2;
          if (arrow === ch("A")) {
            // Up arrow
            if (ofC.toIndex(selected) === 0) selected = ofC.fromIndex(choices.length - 1);
            else selected = ofC.fromIndex(ofC.toIndex(selected) - 1);
          } else if (arrow === ch("B")) {
            // Down arrow
            if (ofC.toIndex(selected) === choices.length - 1) selected = ofC.fromIndex(0);
            else selected = ofC.fromIndex(ofC.toIndex(selected) + 1);
          }
          break;
        }
      }
    }
  } finally {
    guard.drop_5();
  }
}

/** `Choices` must implement `RadioChoice`. */
function initCommandRadio<
  C,
  OfC extends { COUNT(): 3; fromIndex(i: usize): C; fmt(projectTemplateChoice: C): string; DEFAULT(): C; toIndex(self: C): usize },
>(label: Bytes, ofC: OfC): C {
  // Set raw mode to read single characters without echo
  // virtual terminal input enables arrow keys, processed input lets ctrl+c kill the program
  // disabling line input sends keys immediately, disabling echo input makes sure it doesn't print to the terminal
  using restore = RawModeGuard.new(0);
  const s = caught(() => initCommandProcessRadioButton<C, OfC>(label, ofC), ThrownRuntimeErrorError);
  if (s instanceof ThrownRuntimeErrorError) {
    if (s instanceof ThrownRuntimeErrorError && s.error.kind === ErrorKind.Core && s.error.value.kind === ErrorTag.EndOfStream) {
      flush();
      printTintedTo(Destination.Stdout, c => `\n${c.r}${c.red}x${c.r} Cancelled\n`);
      // Add an "x" cancelled
      exit(0);
    }
    if (!(s instanceof ThrownRuntimeErrorError)) unreachable();
    throw new ThrownRuntimeErrorError(s.error);
  }
  flush();
  return s;
}

function initCommandNormalizePackageName(input: Bytes): Buf {
  // toLowerCase
  block: {
    for (const c of input) if (isAsciiUpper(c) || c === ch(" ") || c === ch('"') || c === ch("'")) break block;
    return Buf.of(input);
  }
  const new_ = pinned(Buf.filled(input.length, 0));
  for (let i = 0; i < input.length; i++) {
    const c = input[i];
    if (c === ch(" ") || c === ch('"') || c === ch("'")) new_.room[i] = ch("-");
    else new_.room[i] = lower(c);
  }
  return new_.moved();
}

export function initCommandExec(initArgs: Lasting<Bytes[]>): void {
  "use tool";
  // --minimal is a special preset to create only empty package.json + tsconfig.json
  let minimal: boolean = false;
  let autoYes: boolean = false;
  let parseFlags: boolean = true;
  let initializeInFolder: Bytes | null = null as Bytes | null;
  let template = Template.Blank;
  let prevFlagWasReact: boolean = false;
  const caStoreFlags = pinned(new Vec<Bytes>());
  for (const arg_ of initArgs) {
    if (parseFlags && arg_.length !== 0 && arg_[0] === ch("-")) {
      if (isText(arg_, "--help") || isText(arg_, "-h")) {
        tagPrintHelp(Tag.InitCommand, true);
        exit(0);
      }
      if (isText(arg_, "-m") || isText(arg_, "--minimal")) {
        minimal = true;
        prevFlagWasReact = false;
      } else if (isText(arg_, "-y") || isText(arg_, "--yes")) {
        autoYes = true;
        prevFlagWasReact = false;
      } else if (isText(arg_, "--")) {
        parseFlags = false;
        prevFlagWasReact = false;
      } else if (isText(arg_, "--react") || isText(arg_, "-r")) {
        template = Template.ReactBlank;
        prevFlagWasReact = true;
        autoYes = true;
      } else if (
        (template === Template.ReactBlank && prevFlagWasReact && isText(arg_, "tailwind")) ||
        isText(arg_, "--react=tailwind") ||
        isText(arg_, "r=tailwind")
      ) {
        template = Template.ReactTailwind;
        prevFlagWasReact = false;
        autoYes = true;
      } else if (
        (template === Template.ReactBlank && prevFlagWasReact && isText(arg_, "shadcn")) ||
        isText(arg_, "--react=shadcn") ||
        isText(arg_, "r=shadcn")
      ) {
        template = Template.ReactTailwindShadcn;
        prevFlagWasReact = false;
        autoYes = true;
      } else {
        if (isCaStoreFlag(arg_)) caStoreFlags.push(arg_);
        prevFlagWasReact = false;
      }
    } else if (initializeInFolder === null) {
      // invalid positional; ignore
      initializeInFolder = arg_;
    }
  }
  setCaStoreFromFlags((flag: Bytes): boolean => caStoreFlags.all().some(other => isSame(other, flag)));
  // The template picker reads single keystrokes from raw-mode stdin; on a
  // pipe (CI, `spawn(...,{stdio:'pipe'})`, `foo | bun init`) that blocks
  // forever. npm init falls back to defaults when stdin is not a TTY.
  if (!autoYes && !isStdinTty()) autoYes = true;
  if (initializeInFolder !== null) {
    let kept: Pinned<Dir> | null = null as Pinned<Dir> | null;
    try {
      let result: true | ThrownSysErrorError;
      try {
        const made = Dir.cwd();
        kept = made;
        made.makePath(initializeInFolder);
        result = true;
      } catch (e) {
        if (!(e instanceof ThrownSysErrorError)) throw e;
        result = e;
      }
      if (result instanceof ThrownSysErrorError) {
        const err = result.error;
        const all = err.getName();
        printTo(Destination.Stderr, `Failed to create directory ${asUtf8(initializeInFolder)}: ${asUtf8(all)}\n`);
        exit(1);
      }
    } finally {
      if (kept !== null) kept.drop();
    }
    const ifdirZ = pinned(Buf.of(initializeInFolder));
    ifdirZ.push(0);
    const ifdirZstr = zStrFromSliceWithNul(ifdirZ.bytes());
    const result = failureOf(() => chdir(ifdirZstr), ThrownSysErrorError);
    if (result instanceof ThrownSysErrorError) {
      const err = result.error;
      const all = err.getName();
      printTo(Destination.Stderr, `Failed to change directory to ${asUtf8(initializeInFolder)}: ${asUtf8(all)}\n`);
      exit(1);
    }
  }
  viaResolverError(() => FileSystem.init(null));
  const pathname = PathName.init(FileSystem.get().topLevelDirWithoutTrailingSlash());
  const destinationDir = fdCwd();
  const fields = PackageJSONFields.default();
  let packageJsonFile: Pinned<File> | null = orNull(
    () => File.openat(destinationDir, letters("package.json"), RDWR, 0),
    ThrownSysErrorError,
  );
  try {
    let packageJsonContents: Pinned<MutableString> = MutableString.initEmpty();
    // Arena for JSON parse / Expr building.
    const pkg = packageJsonFile;
    if (pkg !== null) {
      const result = caught((): Pinned<Stat> => pkg.stat(), ThrownSysErrorError);
      if (!(result instanceof ThrownSysErrorError)) {
        const stat = pinned(result.copy());
        if (!(kindFromMode(stat.stMode) !== FileKind.File || stat.stSize === 0n)) {
          const size = wrapU64(stat.stSize);
          packageJsonContents = MutableString.init(usizeOf(size));
          packageJsonContents.list.resize(usizeOf(size), 0);
          let result: usize | ThrownSysErrorError;
          try {
            result = pkg.preadAll(packageJsonContents.list.bytes(), 0n);
          } catch (e) {
            if (!(e instanceof ThrownSysErrorError)) throw e;
            result = e;
          }
          if (result instanceof ThrownSysErrorError) {
            if (packageJsonFile !== null) packageJsonFile.drop();
            packageJsonFile = null;
          }
        }
      }
    }
    let buf: Pinned<Buf>;
    block2: {
      const name = caught(
        (): Pinned<Buf> => initCommandNormalizePackageName(pathname.filename.length !== 0 ? pathname.filename : NOTHING),
        ThrownRuntimeErrorError,
      );
      if (!(name instanceof ThrownRuntimeErrorError)) {
        if (name.length !== 0) {
          buf = name;
          break block2;
        }
      }
      buf = Buf.ofText("project");
    }
    fields.name.become(buf);
    let didLoadPackageJson: boolean = false;
    if (packageJsonContents.list.length !== 0) {
      const source = pinned(Source.initPathString(letters("package.json"), packageJsonContents.list.bytes()));
      const log = Log.init();
      const packageJsonExpr = parsePackageJsonUtf8(source, log);
      if (packageJsonExpr instanceof ThrownParsersErrorError) {
        if (packageJsonFile !== null) packageJsonFile.drop();
        packageJsonFile = null;
      } else {
        if (!dataIsEObject(packageJsonExpr.data)) {
          if (packageJsonFile !== null) packageJsonFile.drop();
          packageJsonFile = null;
        } else {
          fields.object = dataEObject(packageJsonExpr.data);
          const name = packageJsonExpr.get(letters("name"));
          if (name !== null) {
            const str = name.asUtf8StringLiteral();
            if (str !== null) fields.name.become(Buf.of(str));
          }
          const packageJsonExprLetters = packageJsonExpr.get(letters("module"));
          const name2: Expr | null = packageJsonExprLetters !== null ? packageJsonExprLetters : packageJsonExpr.get(letters("main"));
          if (name2 !== null) {
            const str_ = name2.asUtf8StringLiteral();
            if (str_ !== null) fields.entryPoint.become(Buf.of(str_));
          }
          didLoadPackageJson = true;
        }
      }
    }
    if (fields.entryPoint.length === 0 && !minimal) {
      block3: {
        fields.entryPoint.become(Buf.ofText("index.ts"));
        // Prefer a file named index
        for (const path of PATHS_TO_TRY) {
          if (existsZ(path)) {
            fields.entryPoint.become(Buf.of(path));
            break block3;
          }
        }
        // Find any source file
        const result = caught((): Pinned<Dir> => Dir.open(letters(".")), ThrownSysErrorError);
        if (!!(result instanceof ThrownSysErrorError)) break block3;
        using dir = result;
        const it = pinned(iterateDir(dir.fd));
        for (;;) {
          const via$runtimeErrorErrorFromSysErrorError$ThrownSysErrorError2: Pinned<IteratorResult> | null = viaSysError(() => it.next());
          if (via$runtimeErrorErrorFromSysErrorError$ThrownSysErrorError2 === null) break;
          const file = via$runtimeErrorErrorFromSysErrorError$ThrownSysErrorError2;
          if (file.kind !== FileKind.File) continue;
          const ext = extension(file.name);
          const loader = loaderFromString(ext);
          if (loader === null) continue;
          if (loaderIsJavaScriptLike(loader)) {
            // If a non-index file is found, it might not be the "main"
            // file, and a generated package.json shouldn't get this
            // added noise.
            fields.entryPoint.become(new Buf());
            break;
          }
        }
      }
    }
    if (!didLoadPackageJson) fields.object = dataEObject(Expr.init(EObject.default2(), LOC_EMPTY, ownIntoDataStore).data);
    if (!autoYes) {
      if (!didLoadPackageJson) {
        printTo(Destination.Stdout, "\n");
        const selected = initCommandRadio<ProjectTemplateChoice, typeof OfProjectTemplateChoice>(
          letters("Select a project template"),
          OfProjectTemplateChoice,
        );
        switch (selected) {
          case ProjectTemplateChoice.Library: {
            template = Template.TypescriptLibrary;
            const result = caught(
              (): Pinned<Buf> => initCommandPrompt("<r><cyan>package name<r> ", fields.name.bytes()),
              ThrownRuntimeErrorError,
            );
            if (result instanceof ThrownRuntimeErrorError) {
              if (
                result instanceof ThrownRuntimeErrorError &&
                result.error.kind === ErrorKind.Core &&
                result.error.value.kind === ErrorTag.EndOfStream
              )
                return;
              if (!(result instanceof ThrownRuntimeErrorError)) unreachable();
              throw new ThrownRuntimeErrorError(result.error);
            }
            fields.name.become(result);
            fields.name.become(initCommandNormalizePackageName(fields.name.bytes()));
            const result2 = caught(
              (): Pinned<Buf> => initCommandPrompt("<r><cyan>entry point<r> ", fields.entryPoint.bytes()),
              ThrownRuntimeErrorError,
            );
            if (result2 instanceof ThrownRuntimeErrorError) {
              if (
                result2 instanceof ThrownRuntimeErrorError &&
                result2.error.kind === ErrorKind.Core &&
                result2.error.value.kind === ErrorTag.EndOfStream
              )
                return;
              if (!(result2 instanceof ThrownRuntimeErrorError)) unreachable();
              throw new ThrownRuntimeErrorError(result2.error);
            }
            fields.entryPoint.become(result2);
            fields.private_ = false;
            break;
          }
          case ProjectTemplateChoice.React: {
            const reactSelected = initCommandRadio<ReactTemplateChoice, typeof OfReactTemplateChoice>(
              letters("Select a React template"),
              OfReactTemplateChoice,
            );
            let template2: Template;
            switch (reactSelected) {
              case ReactTemplateChoice.Default:
                template2 = Template.ReactBlank;
                break;
              case ReactTemplateChoice.Tailwind:
                template2 = Template.ReactTailwind;
                break;
              default:
                template2 = Template.ReactTailwindShadcn;
                break;
            }
            template = template2 as Template;
            break;
          }
          default:
            template = Template.Blank;
            break;
        }
        print("\n");
        flush();
      } else {
        printTintedTo(
          Destination.Stderr,
          c => `${c.blue}note${c.r}${c.d}:${c.r} package.json already exists, configuring existing project\n`,
        );
        template = Template.Blank;
      }
    }
    if (template === Template.ReactBlank || template === Template.ReactTailwind || template === Template.ReactTailwindShadcn) {
      templateWriteFilesAndRunBunDev(template);
      return;
    }
    const steps = pinned(new Steps(!minimal, true, !minimal));
    steps.writeGitignore = steps.writeGitignore && !existsZ(letters(".gitignore"));
    steps.writeReadme =
      steps.writeReadme &&
      !existsZ(letters("README.md")) &&
      !existsZ(letters("README")) &&
      !existsZ(letters("README.txt")) &&
      !existsZ(letters("README.mdx"));
    const writeTsconfig: boolean = existsZ(letters("tsconfig.json")) ? false : existsZ(letters("jsconfig.json")) ? false : true;
    steps.writeTsconfig = writeTsconfig;
    const object = fields.object!;
    const object2 = storeRefAsPtr<EObject>(object)!;
    if (!minimal) {
      if (fields.name.length !== 0) object2.putString(letters("name"), fields.name.bytes());
      if (fields.entryPoint.length !== 0) {
        if (object2.hasProperty(letters("module"))) {
          object2.putString(letters("module"), fields.entryPoint.bytes());
          object2.putString(letters("type"), letters("module"));
        } else if (object2.hasProperty(letters("main"))) {
          object2.putString(letters("main"), fields.entryPoint.bytes());
        } else {
          object2.putString(letters("module"), fields.entryPoint.bytes());
          object2.putString(letters("type"), letters("module"));
        }
      }
      if (fields.private_) object2.put(letters("private"), Expr.init<boolean>(true, LOC_EMPTY, booleanIntoDataStore));
    }
    const allDependencies = templateDependencies(template);
    const dependencies = allDependencies.dependencies;
    const devDependencies = allDependencies.devDependencies;
    let neededDependencies: u64 = integerBitSetInitEmpty();
    let neededDevDependencies: u64 = integerBitSetInitEmpty();
    neededDependencies = integerBitSetSetRangeValue(neededDependencies, new Range(0, dependencies.length), true);
    neededDevDependencies = integerBitSetSetRangeValue(neededDevDependencies, new Range(0, devDependencies.length), true);
    const deps = object2.get(letters("dependencies"));
    if (deps !== null) {
      for (let i = 0; i < dependencies.length; i++) {
        const dep = dependencies[i];
        if (deps.get(dep.name) !== null) {
          const ref = new Ref<u64>(neededDependencies);
          ref.value = integerBitSetUnset(ref.value, i);
          neededDependencies = ref.value;
        }
      }
    }
    const needsDependencies: boolean = integerBitSetCount(neededDependencies) > 0;
    const deps2 = object2.get(letters("devDependencies"));
    if (deps2 !== null) {
      for (let i = 0; i < devDependencies.length; i++) {
        const dep = devDependencies[i];
        if (deps2.get(dep.name) !== null) {
          const ref = new Ref<u64>(neededDevDependencies);
          ref.value = integerBitSetUnset(ref.value, i);
          neededDevDependencies = ref.value;
        }
      }
    }
    const needsDevDependencies: boolean = integerBitSetCount(neededDevDependencies) > 0;
    let needsTypescriptDependency: boolean = !minimal;
    if (needsTypescriptDependency) {
      const deps = object2.get(letters("devDependencies"));
      if (deps !== null && deps.hasAnyPropertyNamed([letters("typescript")])) {
        needsTypescriptDependency = false;
      } else {
        const deps = object2.get(letters("peerDependencies"));
        if (deps !== null && deps.hasAnyPropertyNamed([letters("typescript")])) needsTypescriptDependency = false;
        else needsTypescriptDependency = true;
      }
    }
    const needRunBunInstall: boolean = needsDependencies || needsDevDependencies || needsTypescriptDependency;
    // `bun check` needs no script. A script is where people and tools look for how a project is type checked.
    if (!minimal && isTypeScriptEntryPoint(fields.entryPoint.bytes())) {
      let scripts: Expr = dependencyMap(object2, letters("scripts"));
      if (scripts.get(letters("typecheck")) === null) {
        // `bun check` runs a `check` script, if there is one.
        const command = scripts.get(letters("check")) !== null ? letters("bun --check") : letters("bun check");
        const ref = new Ref<Data>(scripts.data);
        const eObjectMut = dataAsEObjectMut(ref);
        scripts = scripts.withData(ref.value);
        eObjectMut.putString(letters("typecheck"), command);
        object2.put(letters("scripts"), scripts);
      }
    }
    if (needsDependencies) {
      let dependenciesObject: Expr = dependencyMap(object2, letters("dependencies"));
      const iter = pinned(integerBitSetIterSet(neededDependencies));
      for (let index: usize | null = iter.next(); index !== null; index = iter.next()) {
        const dep = dependencies[index];
        const ref = new Ref<Data>(dependenciesObject.data);
        const eObjectMut = dataAsEObjectMut(ref);
        dependenciesObject = dependenciesObject.withData(ref.value);
        eObjectMut.putString(dep.name, dep.version);
      }
      object2.put(letters("dependencies"), dependenciesObject);
    }
    if (needsDevDependencies) {
      let obj: Expr = dependencyMap(object2, letters("devDependencies"));
      const iter = pinned(integerBitSetIterSet(neededDevDependencies));
      for (let index: usize | null = iter.next(); index !== null; index = iter.next()) {
        const dep = devDependencies[index];
        const ref = new Ref<Data>(obj.data);
        const eObjectMut = dataAsEObjectMut(ref);
        obj = obj.withData(ref.value);
        eObjectMut.putString(dep.name, dep.version);
      }
      object2.put(letters("devDependencies"), obj);
    }
    if (needsTypescriptDependency) {
      let peerDependencies: Expr = dependencyMap(object2, letters("peerDependencies"));
      const ref = new Ref<Data>(peerDependencies.data);
      const eObjectMut = dataAsEObjectMut(ref);
      peerDependencies = peerDependencies.withData(ref.value);
      eObjectMut.putString(letters("typescript"), letters("^7"));
      object2.put(letters("peerDependencies"), peerDependencies);
    }
    if (templateIsReact(template)) templateWriteToPackageJson(template, fields);
    block6: {
      let createdKept: Pinned<File> | null = null as Pinned<File> | null;
      let created: Pinned<File>;
      try {
        let file: Pinned<File>;
        if (packageJsonFile !== null) {
          file = packageJsonFile;
        } else {
          const via$runtimeErrorErrorFromSysErrorError$ThrownSysErrorError2: Pinned<File> = viaSysError(() =>
            File.createFd(fdCwd(), letters("package.json"), true),
          );
          if (createdKept !== null) createdKept.drop();
          created = via$runtimeErrorErrorFromSysErrorError$ThrownSysErrorError2;
          createdKept = created;
          file = created;
        }
        const bufferWriter = pinned(BufferWriter.init());
        bufferWriter.appendNewline = true;
        const packageJsonWriter = pinned(Writer.init(bufferWriter));
        let printResult: usize | ThrownJsPrinterErrorError;
        {
          const json = printJson(
            packageJsonWriter,
            new Expr(LOC_EMPTY, { kind: DataKind.EObject, value: fields.object! }),
            Source.initEmptyFile(letters("package.json")),
            new PrintJsonOptions(Indentation.default(), null, false),
          );
          printResult = json;
        }
        if (printResult instanceof ThrownJsPrinterErrorError) {
          const err = printResult.error;
          const p = errorName(err);
          printTintedTo(Destination.Stderr, c => `${c.r}${c.red}error${c.r}${c.d}:${c.r} could not write package.json: ${p}\n`);
          if (packageJsonFile !== null) packageJsonFile.drop();
          packageJsonFile = null as Pinned<File> | null;
          break block6;
        }
        const written = packageJsonWriter.ctx.getWritten();
        let result: true | ThrownSysErrorError;
        try {
          file.writeAll(written);
          result = true;
        } catch (e) {
          if (!(e instanceof ThrownSysErrorError)) throw e;
          result = e;
        }
        if (result instanceof ThrownSysErrorError) {
          const err = result.error;
          const p = err.getName();
          printTintedTo(Destination.Stderr, c => `${c.r}${c.red}error${c.r}${c.d}:${c.r} could not write package.json: ${asUtf8(p)}\n`);
          if (packageJsonFile !== null) packageJsonFile.drop();
          packageJsonFile = null as Pinned<File> | null;
          break block6;
        }
        let result2: true | ThrownSysErrorError;
        try {
          ftruncate(file.handle, i64(written.length));
          result2 = true;
        } catch (e) {
          if (!(e instanceof ThrownSysErrorError)) throw e;
          result2 = e;
        }
        if (result2 instanceof ThrownSysErrorError) {
          const err = result2.error;
          const p = err.getName();
          printTintedTo(Destination.Stderr, c => `${c.r}${c.red}error${c.r}${c.d}:${c.r} could not write package.json: ${asUtf8(p)}\n`);
          if (packageJsonFile !== null) packageJsonFile.drop();
          packageJsonFile = null as Pinned<File> | null;
          break block6;
        }
      } finally {
        if (createdKept !== null) createdKept.drop();
      }
    }
    // suppressed
    if (steps.writeGitignore) failureOf(() => assetsCreate(letters(".gitignore"), ASSETS_GITIGNORE, []), ThrownRuntimeErrorError);
    if (template === Template.Blank || template === Template.TypescriptLibrary) {
      if (!minimal) templateCreateAgentRule();
      if (packageJsonFile !== null && !didLoadPackageJson) {
        printTintedTo(Destination.Stdout, c => ` + ${c.r}${c.d}package.json${c.r}\n`);
        flush();
      }
      const entryPoint = fromPortable(fields.entryPoint.bytes());
      // suppress
      if (cowDeref_U8s(entryPoint).length !== 0 && isSafeEntryPointPath(fields.entryPoint.bytes()) && !exists(cowDeref_U8s(entryPoint))) {
        const dirname = pathsDirname(cowDeref_U8s(entryPoint));
        if (dirname !== null) {
          if (!isText(dirname, ".")) {
            let kept: Pinned<Dir> | null = null as Pinned<Dir> | null;
            let x: true | ThrownSysErrorError;
            try {
              try {
                const made = Dir.cwd();
                kept = made;
                made.makePath(dirname);
                x = true;
              } catch (e) {
                if (!(e instanceof ThrownSysErrorError)) throw e;
                x = e;
              }
            } finally {
              if (kept !== null) kept.drop();
            }
          }
        }
        const epZ: Pinned<Buf> = entryPoint.kind === CowKind.Borrowed ? Buf.of(entryPoint.value) : entryPoint.value;
        epZ.push(0);
        const epZstr: Bytes = zStrFromSliceWithNul(epZ.bytes());
        failureOf(() => assetsCreateNew(epZstr, letters('console.log("Hello via Bun!");\n')), ThrownRuntimeErrorError);
      }
      if (steps.writeTsconfig) {
        block7: {
          let filename: Bytes;
          let whatFor: string;
          if (isTypeScriptEntryPoint(fields.entryPoint.bytes())) {
            filename = letters("tsconfig.json");
            whatFor = " (for bun check and editor autocomplete)";
          } else {
            filename = letters("jsconfig.json");
            whatFor = " (for editor autocomplete)";
          }
          let result: true | ThrownRuntimeErrorError;
          try {
            assetsCreateFull(ASSETS_TSCONFIG_JSON, filename, whatFor, []);
            result = true;
          } catch (e) {
            if (!(e instanceof ThrownRuntimeErrorError)) throw e;
            result = e;
          }
          if (result instanceof ThrownRuntimeErrorError) break block7;
        }
      }
      // suppressed
      if (steps.writeReadme) {
        failureOf(
          () =>
            assetsCreate(letters("README.md"), ASSETS_README_MD, [
              [letters("name"), fields.name.bytes()],
              [letters("bunVersion"), bytesOf(VERSION_STRING)],
              [letters("entryPoint"), fields.entryPoint.bytes()],
            ]),
          ThrownRuntimeErrorError,
        );
      }
      if (fields.entryPoint.length !== 0 && !didLoadPackageJson) {
        printTo(Destination.Stdout, "\nTo get started, run:\n\n    ");
        if (indexOfAny(fields.entryPoint.bytes(), letters(" \"'")) !== null) {
          const p = formatJsonStringLatin1(fields.entryPoint.bytes());
          printTintedTo(Destination.Stdout, c => `${c.cyan}bun run ${displayed(p)}${c.r}\n\n`);
        } else {
          const p = fields.entryPoint.bytes();
          printTintedTo(Destination.Stdout, c => `${c.cyan}bun run ${asUtf8(p)}${c.r}\n\n`);
        }
        if (isTypeScriptEntryPoint(fields.entryPoint.bytes())) {
          printTintedTo(Destination.Stdout, c => `To type check, run:\n\n    ${c.cyan}bun check${c.r}\n\n`);
        }
      }
      flush();
      if (existsZ(letters("package.json")) && needRunBunInstall) {
        printTo(Destination.Stdout, `\n`);
        viaError(() => spawnSyncInherit(bunInstallArgv().all()));
      }
    }
    return;
  } finally {
    if (packageJsonFile !== null) packageJsonFile.drop();
  }
}

const PATHS_TO_TRY: Lasting<Bytes[]> = PATHS_TO_TRY_TABLE;

class Steps implements Value {
  constructor(
    public writeGitignore: boolean,
    public writeTsconfig: boolean,
    public writeReadme: boolean,
  ) {}
}

function bunInstallArgv(): Vec<Bytes> {
  const argv = pinned(vecOf([viaError(() => selfExePath()), letters("install")]));
  const storeFlag = caStoreFlag();
  if (storeFlag !== null) argv.push(storeFlag);
  return argv.moved();
}

const ASSETS_GITIGNORE: Bytes = bytesOf(
  "# dependencies (bun install)\nnode_modules\n\n# output\nout\ndist\n*.tgz\n\n# code coverage\ncoverage\n*.lcov\n\n# logs\nlogs\n_.log\nreport.[0-9]_.[0-9]_.[0-9]_.[0-9]_.json\n\n# dotenv environment variable files\n.env\n.env.development.local\n.env.test.local\n.env.production.local\n.env.local\n\n# caches\n.eslintcache\n.cache\n*.tsbuildinfo\n\n# IntelliJ based IDEs\n.idea\n\n# Finder (MacOS) folder config\n.DS_Store\n",
);

const ASSETS_TSCONFIG_JSON: Bytes = bytesOf(
  '{\n  "compilerOptions": {\n    // Environment setup & latest features\n    "lib": ["ESNext"],\n    "target": "ESNext",\n    "module": "Preserve",\n    "moduleDetection": "force",\n    "jsx": "react-jsx",\n    "allowJs": true,\n    "types": ["bun"],\n\n    // Bundler mode\n    "moduleResolution": "bundler",\n    "allowImportingTsExtensions": true,\n    "verbatimModuleSyntax": true,\n    "noEmit": true,\n\n    // Best practices\n    "strict": true,\n    "skipLibCheck": true,\n    "noFallthroughCasesInSwitch": true,\n    "noUncheckedIndexedAccess": true,\n    "noImplicitOverride": true,\n\n    // Some stricter flags (disabled by default)\n    "noUnusedLocals": false,\n    "noUnusedParameters": false,\n    "noPropertyAccessFromIndexSignature": false\n  }\n}\n',
);

const ASSETS_README_MD: Bytes = bytesOf(
  "# {[name]s}\n\nTo install dependencies:\n\n```bash\nbun install\n```\n\nTo run:\n\n```bash\nbun run {[entryPoint]s}\n```\n\nTo type check:\n\n```bash\nbun check\n```\n\nRun `bun lint` to find problems in the code and `bun fmt` to format it.\n\nThis project was created using `bun init` in bun v{[bunVersion]s}. [Bun](https://bun.com) is a fast all-in-one JavaScript runtime.\n",
);

const ASSETS_README2_MD: Bytes = bytesOf(
  "# {[name]s}\n\nTo install dependencies:\n\n```bash\nbun install\n```\n\nTo start a development server:\n\n```bash\nbun dev\n```\n\nTo run for production:\n\n```bash\nbun start\n```\n\nTo type check:\n\n```bash\nbun check\n```\n\nRun `bun lint` to find problems in the code and `bun fmt` to format it.\n\nThis project was created using `bun init` in bun v{[bunVersion]s}. [Bun](https://bun.com) is a fast all-in-one JavaScript runtime.\n",
);

/**
 * Create a new asset file, overriding anything that already exists. Known
 * assets will have their contents pre-populated; otherwise the file will be empty.
 *
 * Takes the asset bytes directly; `assetName` is the filename.
 */
function assetsCreate(assetName: Bytes, asset: Bytes, args: Lasting<[Bytes, Bytes][]>): void {
  "use inline";
  const isTemplate = args.length !== 0;
  assetsCreateFullInner(asset, assetName, "", isTemplate, args);
}

function assetsCreateWithContents(assetName: Bytes, contents: Bytes, args: Lasting<[Bytes, Bytes][]>): void {
  "use inline";
  const isTemplate = args.length !== 0;
  assetsCreateFullWithContents(assetName, contents, "", isTemplate, args);
}

function assetsCreateNew(filename: Bytes, contents: Bytes): void {
  // Create parent dirs then open.
  const dir = pathsDirname(filename);
  if (dir !== null) {
    if (dir.length !== 0 && !isText(dir, ".")) {
      let kept: Pinned<Dir> | null = null;
      let x: true | ThrownSysErrorError;
      try {
        try {
          const made = Dir.cwd();
          kept = made;
          made.makePath(dir);
          x = true;
        } catch (e) {
          if (!(e instanceof ThrownSysErrorError)) throw e;
          x = e;
        }
      } finally {
        if (kept !== null) kept.drop();
      }
    }
  }
  const file2: Pinned<File> = viaSysError(() => File.openat(fdCwd(), filename, CREAT | EXCL | WRONLY, 438));
  using file: Pinned<File> = file2;
  viaSysError(() => file2.writeAll(contents));
  printTintedTo(Destination.Stdout, c => ` + ${c.r}${c.d}${asUtf8(filename)}${c.r}\n`);
  flush();
}

function assetsCreateFull(asset: Bytes, filename: Bytes, messageSuffix: string, args: Lasting<[Bytes, Bytes][]>): void {
  "use inline";
  const isTemplate = args.length !== 0;
  assetsCreateFullInner(asset, filename, messageSuffix, isTemplate, args);
}

function assetsCreateFullInner(
  asset: Bytes,
  filename: Bytes,
  messageSuffix: string,
  isTemplate: boolean,
  args: Lasting<[Bytes, Bytes][]>,
): void {
  const file2: Pinned<File> = viaSysError(() => File.openat(fdCwd(), filename, WRONLY | CREAT | TRUNC, 438));
  using file: Pinned<File> = file2;
  // Write contents of known assets to the new file. Template assets get formatted.
  if (isTemplate) {
    const buf = pinned(substituteNamed(asset, args));
    viaSysError(() => file2.writeAll(buf.bytes()));
  } else {
    viaSysError(() => file2.writeAll(asset));
  }
  const p = filename;
  printTintedTo(Destination.Stdout, c => ` + ${c.r}${c.d}${asUtf8(p)}${messageSuffix}${c.r}\n`);
  flush();
}

function assetsCreateFullWithContents(
  filename: Bytes,
  contents: Bytes,
  messageSuffix: string,
  isTemplate: boolean,
  args: Lasting<[Bytes, Bytes][]>,
): void {
  const file2: Pinned<File> = viaSysError(() => File.openat(fdCwd(), filename, WRONLY | CREAT | TRUNC, 438));
  using file: Pinned<File> = file2;
  if (isTemplate) {
    const buf = pinned(substituteNamed(contents, args));
    viaSysError(() => file2.writeAll(buf.bytes()));
  } else {
    viaSysError(() => file2.writeAll(contents));
  }
  const p = filename;
  printTintedTo(Destination.Stdout, c => ` + ${c.r}${c.d}${asUtf8(p)}${messageSuffix}${c.r}\n`);
  flush();
}

class PackageJSONFields implements Value {
  constructor(
    readonly name: Inline<Pinned<Buf>>,
    /** ARENA: allocated from `Expr` Store via `initialize_store()`; no deinit. */
    public object: EObject | null,
    readonly entryPoint: Inline<Pinned<Buf>>,
    public private_: boolean,
  ) {}

  static default(): Pinned<PackageJSONFields> {
    "use inline";
    return new PackageJSONFields(/* name */ Buf.ofText("project"), /* object */ null, /* entryPoint */ new Buf(), /* private_ */ true);
  }
}

const enum ProjectTemplateChoice {
  Blank,
  React,
  Library,
}

const PROJECT_TEMPLATE_CHOICE_DEFAULT: ProjectTemplateChoice = ProjectTemplateChoice.Blank;

function projectTemplateChoiceFmt(self: ProjectTemplateChoice): string {
  "use inline";
  switch (self) {
    case ProjectTemplateChoice.Blank:
      return "<yellow>Blank<r>";
    case ProjectTemplateChoice.React:
      return "<cyan>React<r>";
    default:
      return "<blue>Library<r>";
  }
}

function projectTemplateChoiceFromIndex(i: usize): ProjectTemplateChoice {
  "use inline";
  switch (i) {
    case 0:
      return ProjectTemplateChoice.Blank;
    case 1:
      return ProjectTemplateChoice.React;
    case 2:
      return ProjectTemplateChoice.Library;
    default:
      unreachable();
  }
}

const enum ReactTemplateChoice {
  Default,
  Tailwind,
  ShadcnTailwind,
}

const REACT_TEMPLATE_CHOICE_DEFAULT: ReactTemplateChoice = ReactTemplateChoice.Default;

function reactTemplateChoiceFmt(self: ReactTemplateChoice): string {
  "use inline";
  switch (self) {
    case ReactTemplateChoice.Default:
      return "<blue>Default (blank)<r>";
    case ReactTemplateChoice.Tailwind:
      return "<magenta>TailwindCSS<r>";
    default:
      return "<green>Shadcn + TailwindCSS<r>";
  }
}

function reactTemplateChoiceFromIndex(i: usize): ReactTemplateChoice {
  "use inline";
  switch (i) {
    case 0:
      return ReactTemplateChoice.Default;
    case 1:
      return ReactTemplateChoice.Tailwind;
    case 2:
      return ReactTemplateChoice.ShadcnTailwind;
    default:
      unreachable();
  }
}

class DependencyNeeded implements Value {
  constructor(
    readonly name: Bytes,
    readonly version: Bytes,
  ) {}
}

class DependencyGroup implements Value {
  constructor(
    readonly dependencies: Lasting<DependencyNeeded[]>,
    readonly devDependencies: Lasting<DependencyNeeded[]>,
  ) {}
}

const DEPENDENCY_GROUP_BLANK: DependencyGroup = new DependencyGroup([], [new DependencyNeeded(letters("@types/bun"), letters("latest"))]);

const DEPENDENCY_GROUP_REACT: DependencyGroup = new DependencyGroup(
  [new DependencyNeeded(letters("react"), letters("^19")), new DependencyNeeded(letters("react-dom"), letters("^19"))],
  [
    new DependencyNeeded(letters("@types/react"), letters("^19")),
    new DependencyNeeded(letters("@types/react-dom"), letters("^19")),
    new DependencyNeeded(letters("@types/bun"), letters("latest")),
  ],
);

const DEPENDENCY_GROUP_TAILWIND: DependencyGroup = new DependencyGroup(
  [
    new DependencyNeeded(letters("tailwindcss"), letters("^4")),
    new DependencyNeeded(letters("react"), letters("^19")),
    new DependencyNeeded(letters("react-dom"), letters("^19")),
  ],
  [
    new DependencyNeeded(letters("bun-plugin-tailwind"), letters("latest")),
    new DependencyNeeded(letters("@types/react"), letters("^19")),
    new DependencyNeeded(letters("@types/react-dom"), letters("^19")),
    new DependencyNeeded(letters("@types/bun"), letters("latest")),
  ],
);

const DEPENDENCY_GROUP_SHADCN: DependencyGroup = new DependencyGroup(
  [
    new DependencyNeeded(letters("class-variance-authority"), letters("latest")),
    new DependencyNeeded(letters("clsx"), letters("latest")),
    new DependencyNeeded(letters("tailwind-merge"), letters("latest")),
    new DependencyNeeded(letters("tw-animate-css"), letters("latest")),
    new DependencyNeeded(letters("lucide-react"), letters("^1")),
    new DependencyNeeded(letters("@radix-ui/react-label"), letters("latest")),
    new DependencyNeeded(letters("@radix-ui/react-select"), letters("latest")),
    new DependencyNeeded(letters("@radix-ui/react-slot"), letters("latest")),
    new DependencyNeeded(letters("tailwindcss"), letters("^4")),
    new DependencyNeeded(letters("react"), letters("^19")),
    new DependencyNeeded(letters("react-dom"), letters("^19")),
  ],
  [
    new DependencyNeeded(letters("bun-plugin-tailwind"), letters("latest")),
    new DependencyNeeded(letters("@types/react"), letters("^19")),
    new DependencyNeeded(letters("@types/react-dom"), letters("^19")),
    new DependencyNeeded(letters("@types/bun"), letters("latest")),
  ],
);

const enum Template {
  Blank,
  ReactBlank,
  ReactTailwind,
  ReactTailwindShadcn,
  TypescriptLibrary,
}

class TemplateFile implements Value {
  constructor(
    readonly path: Bytes,
    readonly contents: Bytes,
  ) {}

  static new(path: Bytes, contents: Bytes): TemplateFile {
    return new TemplateFile(path, contents);
  }
}

function templateIsReact(self: Template): boolean {
  "use inline";
  if (self === Template.ReactBlank || self === Template.ReactTailwind || self === Template.ReactTailwindShadcn) return true;
  return false;
}

function templateWriteToPackageJson(self: Template, fields: Pinned<PackageJSONFields>): void {
  fields.name.become(Buf.of(templateName(self)));
  // Allocate in the process-lifetime CLI arena.
  const key = alloc<Pinned<Rope>>(new Rope(Expr.init(pinned(EString.init(letters("scripts"))), LOC_EMPTY, ownIntoDataStore), null));
  const object = fields.object!;
  let result: Expr;
  try {
    result = storeRefAsPtr<EObject>(object)!.getOrPutObject(key);
  } catch (e) {
    if (!(e instanceof ThrownSetError)) throw e;
    throw new ThrownRuntimeErrorError(e.error === SetError.OutOfMemory ? { kind: ErrorKind.Alloc } : { kind: ErrorKind.Unexpected });
  }
  let scriptsJson = result;
  const theScripts = templateScripts(self);
  let i: usize = 0;
  while (i < theScripts.length) {
    const scriptName = theScripts[i];
    const scriptCommand = theScripts[i + 1];
    const ref = new Ref<Data>(scriptsJson.data);
    const objectMut = dataEObjectMut(ref);
    scriptsJson = scriptsJson.withData(ref.value);
    objectMut!.putString(scriptName, scriptCommand);
    i += 2;
  }
}

function templateDependencies(self: Template): DependencyGroup {
  "use inline";
  switch (self) {
    case Template.Blank:
      return DEPENDENCY_GROUP_BLANK;
    case Template.ReactBlank:
      return DEPENDENCY_GROUP_REACT;
    case Template.ReactTailwind:
      return DEPENDENCY_GROUP_TAILWIND;
    case Template.ReactTailwindShadcn:
      return DEPENDENCY_GROUP_SHADCN;
    default:
      return DEPENDENCY_GROUP_BLANK;
  }
}

function templateName(self: Template): Bytes {
  "use inline";
  switch (self) {
    case Template.Blank:
      return letters("bun-blank-template");
    case Template.TypescriptLibrary:
      return letters("bun-typescript-library-template");
    case Template.ReactBlank:
      return letters("bun-react-template");
    case Template.ReactTailwind:
      return letters("bun-react-tailwind-template");
    default:
      return letters("bun-react-tailwind-shadcn-template");
  }
}

function templateScripts(self: Template): Lasting<Bytes[]> {
  "use inline";
  switch (self) {
    case Template.Blank:
    case Template.TypescriptLibrary:
      return [];
    case Template.ReactTailwind:
    case Template.ReactTailwindShadcn:
      return SCRIPTS_TABLE;
    default:
      return SCRIPTS_DEV_ETC;
  }
}

const TEMPLATE_AGENT_RULE: Bytes = bytesOf(
  '---\ndescription: Use Bun instead of Node.js, npm, pnpm, or vite.\nglobs: "*.ts, *.tsx, *.html, *.css, *.js, *.jsx, package.json"\nalwaysApply: false\n---\n\nDefault to using Bun instead of Node.js.\n\n- Use `bun <file>` instead of `node <file>` or `ts-node <file>`\n- Use `bun test` instead of `jest` or `vitest`\n- Use `bun check` instead of `tsc --noEmit`\n- Use `bun build <file.html|file.ts|file.css>` instead of `webpack` or `esbuild`\n- Use `bun install` instead of `npm install` or `yarn install` or `pnpm install`\n- Use `bun run <script>` instead of `npm run <script>` or `yarn run <script>` or `pnpm run <script>`\n- Use `bunx <package> <command>` instead of `npx <package> <command>`\n- Bun automatically loads .env, so don\'t use dotenv.\n\n## APIs\n\n- `Bun.serve()` supports WebSockets, HTTPS, and routes. Don\'t use `express`.\n- `bun:sqlite` for SQLite. Don\'t use `better-sqlite3`.\n- `Bun.redis` for Redis. Don\'t use `ioredis`.\n- `Bun.sql` for Postgres. Don\'t use `pg` or `postgres.js`.\n- `WebSocket` is built-in. Don\'t use `ws`.\n- Prefer `Bun.file` over `node:fs`\'s readFile/writeFile\n- Bun.$`ls` instead of execa.\n\n## Testing\n\nUse `bun test` to run tests.\n\n```ts#index.test.ts\nimport { test, expect } from "bun:test";\n\ntest("hello world", () => {\n  expect(1).toBe(1);\n});\n```\n\n## Type checking\n\nUse `bun check` to type check the project. It reads `tsconfig.json` and reports the same errors as `tsc`.\n\n- `bun check src/index.ts` checks one file and what it imports\n- `bun --check src/index.ts`, `bun test --check` and `bun build --check` type check first, and do nothing else if there is an error\n\n## Frontend\n\nUse HTML imports with `Bun.serve()`. Don\'t use `vite`. HTML imports fully support React, CSS, Tailwind.\n\nServer:\n\n```ts#index.ts\nimport index from "./index.html"\n\nBun.serve({\n  routes: {\n    "/": index,\n    "/api/users/:id": {\n      GET: (req) => {\n        return new Response(JSON.stringify({ id: req.params.id }));\n      },\n    },\n  },\n  // optional websocket support\n  websocket: {\n    open: (ws) => {\n      ws.send("Hello, world!");\n    },\n    message: (ws, message) => {\n      ws.send(message);\n    },\n    close: (ws) => {\n      // handle close\n    }\n  },\n  development: {\n    hmr: true,\n    console: true,\n  }\n})\n```\n\nHTML files can import .tsx, .jsx or .js files directly and Bun\'s bundler will transpile & bundle automatically. `<link>` tags can point to stylesheets and Bun\'s CSS bundler will bundle.\n\n```html#index.html\n<html>\n  <body>\n    <h1>Hello, world!</h1>\n    <script type="module" src="./frontend.tsx"></script>\n  </body>\n</html>\n```\n\nWith the following `frontend.tsx`:\n\n```tsx#frontend.tsx\nimport React from "react";\nimport { createRoot } from "react-dom/client";\n\n// import .css files directly and it works\nimport \'./index.css\';\n\nconst root = createRoot(document.body);\n\nexport default function Frontend() {\n  return <h1>Hello, world!</h1>;\n}\n\nroot.render(<Frontend />);\n```\n\nThen, run index.ts\n\n```sh\nbun --hot ./index.ts\n```\n\nFor more information, read the Bun API docs in `node_modules/bun-types/docs/**.mdx`.\n',
);

const TEMPLATE_CURSOR_RULE: TemplateFile = TemplateFile.new(
  letters(".cursor/rules/use-bun-instead-of-node-vite-npm-pnpm.mdc"),
  TEMPLATE_AGENT_RULE,
);

const TEMPLATE_CURSOR_RULE_PATH_TO_CLAUDE_MD: Bytes = bytesOf("../../CLAUDE.md");

function templateIsClaudeCodeInstalled(): boolean {
  // Claude code is not available on Windows, at the time of writing.
  // Give some way to opt out.
  if ((BUN_AGENT_RULE_DISABLED.get() ?? false) || (CLAUDE_CODE_AGENT_RULE_DISABLED.get() ?? false)) return false;
  const path = PATH.get();
  if (path === null) return false;
  const topLevelDir = FileSystem.get().topLevelDir();
  return which(path, topLevelDir, letters("claude")) !== null;
}

function templateCreateAgentRule(): void {
  // Never overwrite CLAUDE.md
  let createClaudeMd: boolean = templateIsClaudeCodeInstalled() && !exists(letters("CLAUDE.md"));
  const templateFile = templateGetCursorRule();
  if (templateFile !== null) {
    // If both Cursor & Claude is installed, make the cursor rule a
    // symlink to ../../CLAUDE.md
    const assetPath = createClaudeMd ? letters("CLAUDE.md") : templateFile.path;
    const v = pinned(Buf.of(assetPath));
    v.push(0);
    const result = failureOf(() => assetsCreateNew(zStrFromSliceWithNul(v.bytes()), templateFile.contents), ThrownRuntimeErrorError);
    if (result instanceof ThrownRuntimeErrorError) {
      if (createClaudeMd) {
        createClaudeMd = false;
        // If installing the CLAUDE.md fails for some reason, fall back to installing the cursor rule.
        const tp = pinned(Buf.of(templateFile.path));
        tp.push(0);
        failureOf(() => assetsCreateNew(zStrFromSliceWithNul(tp.bytes()), templateFile.contents), ThrownRuntimeErrorError);
      }
    }
    // if we did create the CLAUDE.md, then symlinks the
    // .cursor/rules/*.mdc -> CLAUDE.md so it's easier to keep them in
    // sync if you change it locally. we use a symlink for the cursor
    // rule in this case so that the github UI for CLAUDE.md (which may
    // appear prominently in repos) doesn't show a file path.
    if (!(result instanceof ThrownRuntimeErrorError) && createClaudeMd) {
      createClaudeMd = false;
      let kept: Pinned<Dir> | null = null;
      let x: true | ThrownSysErrorError;
      try {
        try {
          const made = Dir.cwd();
          kept = made;
          made.makePath(letters(".cursor/rules"));
          x = true;
        } catch (e) {
          if (!(e instanceof ThrownSysErrorError)) throw e;
          x = e;
        }
      } finally {
        if (kept !== null) kept.drop();
      }
      // bun_sys::symlinkat takes &ZStr; build NUL-terminated copies.
      const targetZ = pinned(Buf.of(TEMPLATE_CURSOR_RULE_PATH_TO_CLAUDE_MD));
      targetZ.push(0);
      const destZ = pinned(Buf.of(templateFile.path));
      destZ.push(0);
      const targetZstr = zStrFromSliceWithNul(targetZ.bytes());
      const destZstr = zStrFromSliceWithNul(destZ.bytes());
      const result2 = failureOf(() => symlinkat(targetZstr, fdCwd(), destZstr), ThrownSysErrorError);
      if (!(result2 instanceof ThrownSysErrorError)) {
        const p = templateFile.path;
        printTintedTo(Destination.Stdout, c => ` + ${c.r}${c.d}${asUtf8(p)} -> ${asUtf8(assetPath)}${c.r}\n`);
        flush();
      }
    }
  }
  // If cursor is not installed but claude code is installed, then create the CLAUDE.md.
  if (createClaudeMd) {
    // In this case, the frontmatter from the cursor rule is not helpful so let's trim it out.
    const start = lastIndexOf(TEMPLATE_AGENT_RULE, letters("---\n"));
    const endOfFrontmatter = start !== null ? start + 4 : 0;
    failureOf(
      () =>
        assetsCreateNew(zStrFromSliceWithNul(letters("CLAUDE.md\u0000")), trimAsciiStart(TEMPLATE_AGENT_RULE.subarray(endOfFrontmatter))),
      ThrownRuntimeErrorError,
    );
  }
}

function templateIsCursorInstalled(): boolean {
  "use inline";
  // Give some way to opt-out.
  if ((BUN_AGENT_RULE_DISABLED.get() ?? false) || (CURSOR_AGENT_RULE_DISABLED.get() ?? false)) return false;
  // Detect if they're currently using cursor.
  if (CURSOR_TRACE_ID.get() ?? false) return true;
  return false;
}

function templateGetCursorRule(): TemplateFile | null {
  "use inline";
  if (templateIsCursorInstalled()) return TEMPLATE_CURSOR_RULE;
  return null;
}

function templateFiles(self: Template): Lasting<TemplateFile[]> {
  "use inline";
  switch (self) {
    case Template.ReactBlank:
      return REACT_BLANK_FILES;
    case Template.ReactTailwind:
      return REACT_TAILWIND_FILES;
    case Template.ReactTailwindShadcn:
      return REACT_SHADCN_FILES;
    default:
      return [];
  }
}

function templateWriteFilesAndRunBunDev(self: Template): void {
  templateCreateAgentRule();
  for (const file of templateFiles(self)) {
    const { path, contents } = file;
    let result: true | ThrownRuntimeErrorError;
    if (isText(path, "README.md")) {
      const result2 = failureOf(
        () =>
          assetsCreateWithContents(letters("README.md"), contents, [
            [letters("name"), templateName(self)],
            [letters("bunVersion"), bytesOf(VERSION_STRING)],
          ]),
        ThrownRuntimeErrorError,
      );
      result = result2;
    } else {
      const p = pinned(Buf.of(path));
      p.push(0);
      const result2 = failureOf(() => assetsCreateNew(zStrFromSliceWithNul(p.bytes()), contents), ThrownRuntimeErrorError);
      result = result2;
    }
    if (result instanceof ThrownRuntimeErrorError) {
      const err = result.error;
      if (err.kind === ErrorKind.Sys && err.value === SystemErrno.EEXIST) {
        printTintedTo(Destination.Stdout, c => ` \xe2\x97\x8b ${c.r}${c.yellow}${asUtf8(path)}${c.r} (already exists, skipping)\n`);
        flush();
      } else {
        outputErr(errorErrNameName(err), "failed to create file: '{s}'", [asUtf8(path)]);
        crash();
      }
    }
  }
  printTo(Destination.Stdout, "\n");
  flush();
  viaError(() => spawnSyncInheritNoStdin(bunInstallArgv().all()));
  printTintedTo(
    Destination.Stdout,
    c =>
      `\n\xe2\x9c\xa8 New project configured!\n\n${c.b}${c.cyan}Development${c.r}${c.d} - full-stack dev server with hot reload${c.r}\n\n    ${c.cyan}${c.b}bun dev${c.r}\n\n${c.b}${c.yellow}Static Site${c.r}${c.d} - build optimized assets to disk (no backend)${c.r}\n\n    ${c.yellow}${c.b}bun run build${c.r}\n\n${c.b}${c.green}Production${c.r}${c.d} - serve a full-stack production build${c.r}\n\n    ${c.green}${c.b}bun start${c.r}\n\n${c.blue}Happy bunning! \xf0\x9f\x90\x87${c.r}\n`,
  );
  flush();
}

const REACT_BLANK_FILES: Lasting<TemplateFile[]> = [
  TemplateFile.new(letters("bunfig.toml"), SERVE_STATIC_ENV),
  TemplateFile.new(letters("package.json"), BYTES_A_NAME_BUN_REACT_TEMPLAT),
  TemplateFile.new(letters("tsconfig.json"), COMPILEROPTIONS_ENVIRONMENT_SETUP),
  TemplateFile.new(letters("bun-env.d.ts"), GENERATED_BY_BUN),
  TemplateFile.new(letters("README.md"), ASSETS_README2_MD),
  TemplateFile.new(letters(".gitignore"), ASSETS_GITIGNORE),
  TemplateFile.new(letters("src/index.ts"), IMPORT_SERVE_FROM),
  TemplateFile.new(letters("src/App.tsx"), BYTES_IMPORT_APITESTER_FROM_A),
  TemplateFile.new(letters("src/index.html"), BYTES_DOCTYPE_HTML_A_HTML_LANG_EN),
  TemplateFile.new(letters("src/index.css"), ROOT_FONT_FAMILY),
  TemplateFile.new(letters("src/APITester.tsx"), BYTES_IMPORT_USEREF_TYPE_FORMEVEN),
  TemplateFile.new(letters("src/react.svg"), SVG_XMLNS_HTTP),
  TemplateFile.new(letters("src/frontend.tsx"), THIS_FILE_IS),
  TemplateFile.new(letters("src/logo.svg"), SVG_ID_BUN),
];

const REACT_TAILWIND_FILES: Lasting<TemplateFile[]> = [
  TemplateFile.new(letters("bunfig.toml"), BYTES_A_SERVE_STATIC_A_PLUGINS_BU),
  TemplateFile.new(letters("package.json"), BYTES_A_NAME_BUN_REACT_TEMPLAT_2),
  TemplateFile.new(letters("tsconfig.json"), COMPILEROPTIONS_ENVIRONMENT_SETUP),
  TemplateFile.new(letters("bun-env.d.ts"), GENERATED_BY_BUN),
  TemplateFile.new(letters("README.md"), ASSETS_README2_MD),
  TemplateFile.new(letters(".gitignore"), ASSETS_GITIGNORE),
  TemplateFile.new(letters("src/index.ts"), IMPORT_SERVE_FROM),
  TemplateFile.new(letters("src/App.tsx"), BYTES_IMPORT_APITESTER_FROM_A_2),
  TemplateFile.new(letters("src/index.html"), BYTES_DOCTYPE_HTML_A_HTML_LANG_EN),
  TemplateFile.new(letters("src/index.css"), IMPORT_TAILWINDCSS_LAYER),
  TemplateFile.new(letters("src/APITester.tsx"), BYTES_IMPORT_USEREF_TYPE_FORMEVEN_2),
  TemplateFile.new(letters("src/react.svg"), SVG_XMLNS_HTTP),
  TemplateFile.new(letters("src/frontend.tsx"), THIS_FILE_IS),
  TemplateFile.new(letters("src/logo.svg"), SVG_ID_BUN),
  TemplateFile.new(letters("build.ts"), IMPORT_TAILWIND_FROM),
];

const REACT_SHADCN_FILES: Lasting<TemplateFile[]> = [
  TemplateFile.new(letters("bunfig.toml"), BYTES_SERVE_STATIC_A_PLUGINS_BUN),
  TemplateFile.new(letters("styles/globals.css"), IMPORT_TAILWINDCSS_IMPORT),
  TemplateFile.new(letters("package.json"), BYTES_A_NAME_BUN_REACT_TEMPLAT_3),
  TemplateFile.new(letters("components.json"), SCHEMA_HTTPS_UI),
  TemplateFile.new(letters("tsconfig.json"), COMPILEROPTIONS_ENVIRONMENT_SETUP),
  TemplateFile.new(letters("bun-env.d.ts"), GENERATED_BY_BUN),
  TemplateFile.new(letters("README.md"), ASSETS_README2_MD),
  TemplateFile.new(letters(".gitignore"), ASSETS_GITIGNORE),
  TemplateFile.new(letters("src/index.ts"), IMPORT_SERVE_FROM),
  TemplateFile.new(letters("src/App.tsx"), IMPORT_CARD_CARDCONTENT),
  TemplateFile.new(letters("src/index.html"), BYTES_DOCTYPE_HTML_A_HTML_LANG_EN_2),
  TemplateFile.new(letters("src/index.css"), IMPORT_STYLES_GLOBALS),
  TemplateFile.new(letters("src/components/ui/card.tsx"), BYTES_IMPORT_AS_REACT_FROM_REACT_22),
  TemplateFile.new(letters("src/components/ui/label.tsx"), USE_CLIENT_IMPORT_AS_LABELPRIMITIVE),
  TemplateFile.new(letters("src/components/ui/button.tsx"), IMPORT_SLOT_FROM),
  TemplateFile.new(letters("src/components/ui/select.tsx"), USE_CLIENT_IMPORT_AS_SELECTPRIMITIVE),
  TemplateFile.new(letters("src/components/ui/input.tsx"), BYTES_IMPORT_AS_REACT_FROM_REACT_2),
  TemplateFile.new(letters("src/components/ui/textarea.tsx"), BYTES_IMPORT_AS_REACT_FROM_REACT_3),
  TemplateFile.new(letters("src/APITester.tsx"), IMPORT_BUTTON_FROM),
  TemplateFile.new(letters("src/lib/utils.ts"), IMPORT_TYPE_CLASSVALUE),
  TemplateFile.new(letters("src/react.svg"), SVG_XMLNS_HTTP),
  TemplateFile.new(letters("src/frontend.tsx"), THIS_FILE_IS),
  TemplateFile.new(letters("src/logo.svg"), SVG_ID_BUN),
  TemplateFile.new(letters("build.ts"), IMPORT_TAILWIND_FROM),
];

function exists(path: Bytes): boolean {
  return sysExists(path);
}

/**
 * The object under `key` in `package_json`, or a new empty object when the
 * key is absent or holds a value that is not an object (a string, an array,
 * `null`). The caller `put`s the result back under `key`, which replaces a
 * non-object value.
 */
function dependencyMap(packageJson: EObject, key: Bytes): Expr {
  const expr = packageJson.get(key);
  return expr !== null && dataIsEObject(expr.data) ? expr : Expr.init(EObject.default2(), LOC_EMPTY, ownIntoDataStore);
}

function isTypeScriptEntryPoint(entryPoint: Bytes): boolean {
  return loaderIsTypeScript(defaultLoadersGet(extension(entryPoint)) ?? Loader.Ts);
}

/**
 * Refuse entry-point paths that would escape the project directory
 * (absolute paths or any `..` segment), so `bun init` only creates files
 * inside the current working directory.
 */
function isSafeEntryPointPath(path: Bytes): boolean {
  "use inline";
  return !isAbsolute(path) && !hasDotDot(path);
}

function existsZ(path: Bytes): boolean {
  return sysExists(path);
}

class OfProjectTemplateChoice {
  static COUNT(): 3 {
    "use inline";
    return projectTemplateChoiceCOUNT();
  }

  static fromIndex(i: usize): ProjectTemplateChoice {
    "use inline";
    return projectTemplateChoiceFromIndex(i);
  }

  static fmt(projectTemplateChoice: ProjectTemplateChoice): string {
    "use inline";
    return projectTemplateChoiceFmt(projectTemplateChoice);
  }

  static DEFAULT(): ProjectTemplateChoice {
    "use inline";
    return projectTemplateChoiceDEFAULT();
  }

  static toIndex(self: ProjectTemplateChoice): usize {
    "use inline";
    return projectTemplateChoiceToIndex(self);
  }
}

class OfReactTemplateChoice {
  static COUNT(): 3 {
    "use inline";
    return reactTemplateChoiceCOUNT();
  }

  static fromIndex(i: usize): ReactTemplateChoice {
    "use inline";
    return reactTemplateChoiceFromIndex(i);
  }

  static fmt(reactTemplateChoice: ReactTemplateChoice): string {
    "use inline";
    return reactTemplateChoiceFmt(reactTemplateChoice);
  }

  static DEFAULT(): ReactTemplateChoice {
    "use inline";
    return reactTemplateChoiceDEFAULT();
  }

  static toIndex(self: ReactTemplateChoice): usize {
    "use inline";
    return reactTemplateChoiceToIndex(self);
  }
}
