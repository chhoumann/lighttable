import { test } from "node:test"
import { sweepShop } from "./qa-sweep.ts"

test("qa passes every gate on a desktop, light and dark, over the full packet", () => sweepShop("desktop"))
