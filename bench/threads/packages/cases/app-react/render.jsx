import { renderToString } from "react-dom/server";
import { Page } from "./Page.jsx";

export const render = (user, rows) => renderToString(<Page user={user} rows={rows} />);
