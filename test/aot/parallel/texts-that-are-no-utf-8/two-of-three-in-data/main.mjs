import json from "./marked.json";
import jsonc from "./marked.jsonc";
import html from "./marked.md";
console.log(escape(Object.entries(json)), escape(Object.entries(jsonc)), escape(html));
