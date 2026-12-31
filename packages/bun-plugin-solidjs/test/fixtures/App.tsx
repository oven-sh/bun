import { Label } from "./Label";
import { message } from "./message";

const example = `
_$$refresh("vite", import.meta.hot, _REGISTRY);
`;

export function App() {
  return (
    <main title={example}>
      <Label text={message} />
    </main>
  );
}
