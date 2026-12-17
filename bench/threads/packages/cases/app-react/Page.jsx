import { createContext, useContext, useMemo, useState } from "react";

const User = createContext("nobody");

function Row({ n }) {
  const user = useContext(User);
  const [count] = useState(n);
  return <li>{useMemo(() => `${user}:${count}`, [user, count])}</li>;
}

export function Page({ user, rows }) {
  return (
    <User.Provider value={user}>
      <ul>{rows.map(n => <Row key={n} n={n} />)}</ul>
    </User.Provider>
  );
}
