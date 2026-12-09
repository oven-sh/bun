"use on demand";
import type { Bytes } from "../../../../rust/bytes.ts";
import { asUtf8 } from "../../../../rust/highway.ts";
import { letters } from "dough";
import { Destination, printTintedTo, printTo } from "../../../bun-core/output.ts";
import type { StringSet } from "../../../collections/array-hash-map.ts";
import {
  type Existing,
  ExistingKind,
  REACT_CSS,
  Reason,
  SHADCN_CSS,
  SHADCN_INDEX_CSS,
  SHARED_BUILD_TS,
  SHARED_BUNFIG_TOML,
  SHARED_CLIENT_TSX,
  SHARED_HTML,
  SHARED_PACKAGE_JSON,
  TAILWIND_CSS,
} from "../create-command.ts";

const IMPORT_TAILWINDCSS_IMPORT: Bytes = letters(
  '@import "tailwindcss";\n@import "tw-animate-css";\n\n@custom-variant dark (&:is(.dark *));\n\n:root {\n  --background: hsl(0 0% 100%);\n  --foreground: hsl(240 10% 3.9%);\n  --card: hsl(0 0% 100%);\n  --card-foreground: hsl(240 10% 3.9%);\n  --popover: hsl(0 0% 100%);\n  --popover-foreground: hsl(240 10% 3.9%);\n  --primary: hsl(240 5.9% 10%);\n  --primary-foreground: hsl(0 0% 98%);\n  --secondary: hsl(240 4.8% 95.9%);\n  --secondary-foreground: hsl(240 5.9% 10%);\n  --muted: hsl(240 4.8% 95.9%);\n  --muted-foreground: hsl(240 3.8% 46.1%);\n  --accent: hsl(240 4.8% 95.9%);\n  --accent-foreground: hsl(240 5.9% 10%);\n  --destructive: hsl(0 84.2% 60.2%);\n  --destructive-foreground: hsl(0 0% 98%);\n  --border: hsl(240 5.9% 90%);\n  --input: hsl(240 5.9% 90%);\n  --ring: hsl(240 10% 3.9%);\n  --chart-1: hsl(12 76% 61%);\n  --chart-2: hsl(173 58% 39%);\n  --chart-3: hsl(197 37% 24%);\n  --chart-4: hsl(43 74% 66%);\n  --chart-5: hsl(27 87% 67%);\n  --radius: 0.6rem;\n  --sidebar-background: hsl(0 0% 98%);\n  --sidebar-foreground: hsl(240 5.3% 26.1%);\n  --sidebar-primary: hsl(240 5.9% 10%);\n  --sidebar-primary-foreground: hsl(0 0% 98%);\n  --sidebar-accent: hsl(240 4.8% 95.9%);\n  --sidebar-accent-foreground: hsl(240 5.9% 10%);\n  --sidebar-border: hsl(220 13% 91%);\n  --sidebar-ring: hsl(217.2 91.2% 59.8%);\n}\n\n.dark {\n  --background: hsl(240 10% 3.9%);\n  --foreground: hsl(0 0% 98%);\n  --card: hsl(240 10% 3.9%);\n  --card-foreground: hsl(0 0% 98%);\n  --popover: hsl(240 10% 3.9%);\n  --popover-foreground: hsl(0 0% 98%);\n  --primary: hsl(0 0% 98%);\n  --primary-foreground: hsl(240 5.9% 10%);\n  --secondary: hsl(240 3.7% 15.9%);\n  --secondary-foreground: hsl(0 0% 98%);\n  --muted: hsl(240 3.7% 15.9%);\n  --muted-foreground: hsl(240 5% 64.9%);\n  --accent: hsl(240 3.7% 15.9%);\n  --accent-foreground: hsl(0 0% 98%);\n  --destructive: hsl(0 62.8% 30.6%);\n  --destructive-foreground: hsl(0 0% 98%);\n  --border: hsl(240 3.7% 15.9%);\n  --input: hsl(240 3.7% 15.9%);\n  --ring: hsl(240 4.9% 83.9%);\n  --chart-1: hsl(220 70% 50%);\n  --chart-2: hsl(160 60% 45%);\n  --chart-3: hsl(30 80% 55%);\n  --chart-4: hsl(280 65% 60%);\n  --chart-5: hsl(340 75% 55%);\n  --sidebar-background: hsl(240 5.9% 10%);\n  --sidebar-foreground: hsl(240 4.8% 95.9%);\n  --sidebar-primary: hsl(224.3 76.3% 48%);\n  --sidebar-primary-foreground: hsl(0 0% 100%);\n  --sidebar-accent: hsl(240 3.7% 15.9%);\n  --sidebar-accent-foreground: hsl(240 4.8% 95.9%);\n  --sidebar-border: hsl(240 3.7% 15.9%);\n  --sidebar-ring: hsl(217.2 91.2% 59.8%);\n}\n\n@theme inline {\n  --color-background: var(--background);\n  --color-foreground: var(--foreground);\n  --color-card: var(--card);\n  --color-card-foreground: var(--card-foreground);\n  --color-popover: var(--popover);\n  --color-popover-foreground: var(--popover-foreground);\n  --color-primary: var(--primary);\n  --color-primary-foreground: var(--primary-foreground);\n  --color-secondary: var(--secondary);\n  --color-secondary-foreground: var(--secondary-foreground);\n  --color-muted: var(--muted);\n  --color-muted-foreground: var(--muted-foreground);\n  --color-accent: var(--accent);\n  --color-accent-foreground: var(--accent-foreground);\n  --color-destructive: var(--destructive);\n  --color-destructive-foreground: var(--destructive-foreground);\n  --color-border: var(--border);\n  --color-input: var(--input);\n  --color-ring: var(--ring);\n  --color-chart-1: var(--chart-1);\n  --color-chart-2: var(--chart-2);\n  --color-chart-3: var(--chart-3);\n  --color-chart-4: var(--chart-4);\n  --color-chart-5: var(--chart-5);\n  --radius-sm: calc(var(--radius) - 4px);\n  --radius-md: calc(var(--radius) - 2px);\n  --radius-lg: var(--radius);\n  --radius-xl: calc(var(--radius) + 4px);\n  --color-sidebar-ring: var(--sidebar-ring);\n  --color-sidebar-border: var(--sidebar-border);\n  --color-sidebar-accent-foreground: var(--sidebar-accent-foreground);\n  --color-sidebar-accent: var(--sidebar-accent);\n  --color-sidebar-primary-foreground: var(--sidebar-primary-foreground);\n  --color-sidebar-primary: var(--sidebar-primary);\n  --color-sidebar-foreground: var(--sidebar-foreground);\n  --color-sidebar: var(--sidebar-background);\n  --animate-accordion-down: accordion-down 0.2s ease-out;\n  --animate-accordion-up: accordion-up 0.2s ease-out;\n\n  @keyframes accordion-down {\n    from {\n      height: 0;\n    }\n    to {\n      height: var(--radix-accordion-content-height);\n    }\n  }\n\n  @keyframes accordion-up {\n    from {\n      height: var(--radix-accordion-content-height);\n    }\n    to {\n      height: 0;\n    }\n  }\n}\n\n@layer base {\n  * {\n    @apply border-border outline-ring/50;\n  }\n  body {\n    @apply bg-background text-foreground;\n  }\n}\n',
);

const SCHEMA_HTTPS_UI: Bytes = letters(
  '{\n  "$schema": "https://ui.shadcn.com/schema.json",\n  "style": "new-york",\n  "rsc": false,\n  "tsx": true,\n  "tailwind": {\n    "config": "",\n    "css": "styles/globals.css",\n    "baseColor": "zinc",\n    "cssVariables": true,\n    "prefix": ""\n  },\n  "aliases": {\n    "components": "@/components",\n    "utils": "@/lib/utils",\n    "ui": "@/components/ui",\n    "lib": "@/lib",\n    "hooks": "@/hooks"\n  },\n  "iconLibrary": "lucide"\n}\n',
);

const COMPILEROPTIONS_JSX_REACT: Bytes = letters(
  '{\n  "compilerOptions": {\n    "jsx": "react-jsx",\n    "allowJs": true,\n    "types": ["bun", "react"],\n\n    // Bundler mode\n    "moduleResolution": "bundler",\n    "module": "preserve",\n    "allowImportingTsExtensions": true,\n    "verbatimModuleSyntax": true,\n    "noEmit": true,\n\n    "paths": {\n      "@/*": ["./*"]\n    }\n  },\n  "include": ["**/*.ts", "**/*.tsx"]\n}\n',
);

const NAME_REACT_SPA: Bytes = letters(
  '{\n  "name": "react-spa",\n  "version": "0.0.1",\n  "private": true,\n  "scripts": {\n    "dev": "bun \'./**/*.html\'",\n    "build": "bun build --target=browser REPLACE_ME_WITH_YOUR_APP_FILE_NAME.html --outdir dist"\n  }\n}\n',
);

const IMPORT_CLSX_TYPE: Bytes = letters(
  'import { clsx, type ClassValue } from "clsx";\nimport { twMerge } from "tailwind-merge";\n\nexport function cn(...inputs: ClassValue[]) {\n  return twMerge(clsx(inputs));\n}\n',
);

const COMMON_TAILWIND_PATTERNS_TABLE: Lasting<Bytes[]> = [
  letters("bg-"),
  letters("text-"),
  letters("p-"),
  letters("m-"),
  letters("flex"),
  letters("grid"),
  letters("border"),
  letters("rounded"),
  letters("shadow"),
  letters("hover:"),
  letters("focus:"),
  letters("dark:"),
  letters("sm:"),
  letters("md:"),
  letters("lg:"),
  letters("xl:"),
  letters("w-"),
  letters("h-"),
  letters("space-"),
  letters("gap-"),
  letters("items-"),
  letters("justify-"),
  letters("font-"),
];

const FILES_TABLE: Lasting<Bytes[]> = [REACT_CSS, SHADCN_INDEX_CSS];

const FILES_TABLE_2: Lasting<Bytes[]> = [REACT_CSS, TAILWIND_CSS, SHADCN_INDEX_CSS];

export const COMMON_TAILWIND_PATTERNS: Lasting<Bytes[]> = COMMON_TAILWIND_PATTERNS_TABLE;

export class TemplateFile implements Value {
  constructor(
    readonly name: Bytes,
    readonly content: Bytes,
    readonly reason: Reason,
    readonly existing: Existing,
  ) {}

  static keep(name: Bytes, content: Bytes, reason: Reason): TemplateFile {
    return new TemplateFile(name, content, reason, { kind: ExistingKind.Keep });
  }

  static replaceOwn(name: Bytes, content: Bytes, reason: Reason, ownBodies: Lasting<Bytes[]>): TemplateFile {
    "use inline";
    return new TemplateFile(name, content, reason, { kind: ExistingKind.ReplaceOwn, value: ownBodies });
  }

  static regenerate(name: Bytes, content: Bytes, reason: Reason): TemplateFile {
    return new TemplateFile(name, content, reason, { kind: ExistingKind.Regenerate });
  }
}

function FromFrom(reason: Reason): string {
  switch (reason) {
    case Reason.Shadcn:
      return "shadcn";
    case Reason.Bun:
      return "bun";
    case Reason.Css:
      return "css";
    case Reason.Tsc:
      return "tsc";
    case Reason.Build:
      return "build";
    case Reason.Html:
      return "html";
    default:
      return "npm";
  }
}

const REACT_TAILWIND_SPA_FILES: Lasting<TemplateFile[]> = [
  TemplateFile.regenerate(letters("REPLACE_ME_WITH_YOUR_APP_FILE_NAME.build.ts"), SHARED_BUILD_TS, Reason.Build),
  TemplateFile.replaceOwn(letters("REPLACE_ME_WITH_YOUR_APP_FILE_NAME.css"), TAILWIND_CSS, Reason.Css, FILES_TABLE),
  TemplateFile.regenerate(letters("REPLACE_ME_WITH_YOUR_APP_FILE_NAME.html"), SHARED_HTML, Reason.Html),
  TemplateFile.regenerate(letters("REPLACE_ME_WITH_YOUR_APP_FILE_NAME.client.tsx"), SHARED_CLIENT_TSX, Reason.Bun),
  TemplateFile.keep(letters("bunfig.toml"), SHARED_BUNFIG_TOML, Reason.Bun),
  TemplateFile.keep(letters("package.json"), SHARED_PACKAGE_JSON, Reason.Npm),
];

const REACT_SPA_FILES: Lasting<TemplateFile[]> = [
  TemplateFile.regenerate(letters("REPLACE_ME_WITH_YOUR_APP_FILE_NAME.build.ts"), SHARED_BUILD_TS, Reason.Build),
  TemplateFile.keep(letters("REPLACE_ME_WITH_YOUR_APP_FILE_NAME.css"), REACT_CSS, Reason.Css),
  TemplateFile.regenerate(letters("REPLACE_ME_WITH_YOUR_APP_FILE_NAME.html"), SHARED_HTML, Reason.Html),
  TemplateFile.regenerate(letters("REPLACE_ME_WITH_YOUR_APP_FILE_NAME.client.tsx"), SHARED_CLIENT_TSX, Reason.Bun),
  TemplateFile.keep(letters("package.json"), NAME_REACT_SPA, Reason.Npm),
];

const REACT_SHADCN_SPA_FILES: Lasting<TemplateFile[]> = [
  TemplateFile.keep(letters("lib/utils.ts"), IMPORT_CLSX_TYPE, Reason.Shadcn),
  TemplateFile.keep(letters("index.css"), SHADCN_INDEX_CSS, Reason.Shadcn),
  TemplateFile.regenerate(letters("REPLACE_ME_WITH_YOUR_APP_FILE_NAME.build.ts"), SHARED_BUILD_TS, Reason.Bun),
  TemplateFile.regenerate(letters("REPLACE_ME_WITH_YOUR_APP_FILE_NAME.client.tsx"), SHARED_CLIENT_TSX, Reason.Bun),
  TemplateFile.replaceOwn(letters("REPLACE_ME_WITH_YOUR_APP_FILE_NAME.css"), SHADCN_CSS, Reason.Css, FILES_TABLE_2),
  TemplateFile.regenerate(letters("REPLACE_ME_WITH_YOUR_APP_FILE_NAME.html"), SHARED_HTML, Reason.Html),
  TemplateFile.replaceOwn(letters("styles/globals.css"), IMPORT_TAILWINDCSS_IMPORT, Reason.Shadcn, [SHADCN_CSS]),
  TemplateFile.keep(letters("bunfig.toml"), SHARED_BUNFIG_TOML, Reason.Bun),
  TemplateFile.keep(letters("package.json"), SHARED_PACKAGE_JSON, Reason.Npm),
  TemplateFile.keep(letters("tsconfig.json"), COMPILEROPTIONS_JSX_REACT, Reason.Tsc),
  TemplateFile.keep(letters("components.json"), SCHEMA_HTTPS_UI, Reason.Shadcn),
];

/** Data → discriminant projection. */
export function templateTag(self: Template): Tag {
  "use inline";
  switch (self.kind) {
    case TemplateKind.ReactTailwindSpa:
      return Tag.ReactTailwindSpa;
    case TemplateKind.ReactSpa:
      return Tag.ReactSpa;
    case TemplateKind.ReactShadcnSpa:
      return Tag.ReactShadcnSpa;
  }
}

export const enum TemplateKind {
  ReactTailwindSpa,
  ReactSpa,
  ReactShadcnSpa,
}
export type Template =
  | { readonly kind: TemplateKind.ReactTailwindSpa }
  | { readonly kind: TemplateKind.ReactSpa }
  | { readonly kind: TemplateKind.ReactShadcnSpa; readonly components: Pinned<StringSet> };

const enum Tag {
  ReactTailwindSpa,
  ReactSpa,
  ReactShadcnSpa,
}

function tagLabel(self: Tag): Bytes {
  "use inline";
  switch (self) {
    case Tag.ReactTailwindSpa:
      return letters("React + Tailwind");
    case Tag.ReactSpa:
      return letters("React");
    default:
      return letters("React + shadcn/ui + Tailwind");
  }
}

export function tagFiles(self: Tag): Lasting<TemplateFile[]> {
  "use inline";
  switch (self) {
    case Tag.ReactTailwindSpa:
      return REACT_TAILWIND_SPA_FILES;
    case Tag.ReactSpa:
      return REACT_SPA_FILES;
    default:
      return REACT_SHADCN_SPA_FILES;
  }
}

export class Logger implements Value {
  constructor(
    public hasWrittenInitialMessage: boolean,
    readonly template: Tag,
  ) {}

  file(this: Pinned<Logger>, templateFile: TemplateFile, name: Bytes, maxNameLen: usize): void {
    this.hasWrittenInitialMessage = true;
    printTintedTo(Destination.Stdout, c => ` ${c.green}create${c.r}  `);
    printTo(Destination.Stdout, asUtf8(name));
    const from = name.length;
    for (let i = from; i < maxNameLen; i++) printTo(Destination.Stdout, " ");
    const p02 = FromFrom(templateFile.reason);
    printTintedTo(Destination.Stdout, c => `   ${c.d}${p02}${c.r}\n`);
  }

  ifNew(this: Pinned<Logger>): void {
    if (!this.hasWrittenInitialMessage) return;
    const p = tagLabel(this.template);
    printTintedTo(
      Destination.Stdout,
      c =>
        `${c.r}${c.d}--------------------------------${c.r}\n\xe2\x9c\xa8 ${c.b}${asUtf8(p)}${c.r} project configured\n\n${c.b}${c.cyan}Development${c.r}${c.d} - frontend dev server with hot reload${c.r}\n\n  ${c.cyan}${c.b}bun dev${c.r}\n\n${c.b}${c.green}Production${c.r}${c.d} - build optimized assets${c.r}\n\n  ${c.green}${c.b}bun run build${c.r}\n\n${c.blue}Happy bunning! \xf0\x9f\x90\x87${c.r}\n`,
    );
  }
}
