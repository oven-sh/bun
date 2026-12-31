import { renderToString } from "@solidjs/web";
import { App } from "./App";

export const html = await renderToString(() => <App />);
