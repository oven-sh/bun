import { PHASE_PRODUCTION_BUILD } from "next/constants";

export const revalidate = 1;

export default function Page() {
  const by = process.env.NEXT_PHASE === PHASE_PRODUCTION_BUILD ? "the build" : "the server";
  return <p>a page that is made again: by {by}</p>;
}
