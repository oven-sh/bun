import { render } from "../react-stand-in/render";
import { Button } from "./Button.jsx";

console.log(render(Button, { run: (callback: () => string) => callback() }));
