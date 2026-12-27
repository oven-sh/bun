// Programs of ../files-that-throw-while-they-load.ts, one per seed. That file describes them.
import { endless } from "../family";
import { generate } from "../files-that-throw-while-they-load";
import { Random } from "../random";

export default endless("files that throw while they load", index => ({
  name: `seed ${index + 1}.`,
  make: () => generate(new Random(index + 1)),
}));
