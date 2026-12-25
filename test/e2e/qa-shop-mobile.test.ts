import { test } from "node:test"
import { sweepShop } from "./qa-sweep.ts"

test("qa passes every gate on a phone, light and dark, over the full packet", () => sweepShop("mobile"))
