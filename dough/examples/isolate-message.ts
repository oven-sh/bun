"use dough";
import { channel } from "dough";

class Session {
  hits = 0;
}

const [here, there] = channel<{ session: Session }, int>();
here.close();
there.close();
