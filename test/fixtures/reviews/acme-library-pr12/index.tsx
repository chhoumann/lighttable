import { defineReview, fromDataPack } from "@chhoumann/lighttable"
import architecture from "./data/architecture-diff.json"
import databaseSchema from "./data/database-schema.json"
import specimens from "./data/data-specimens.json"
import core from "./data/review-core.json"

/*
  The sparse fixture: a small PR whose Before pictures hold one module and
  one table, two tables side by side that do not both fit beside the table
  inspector, counts of one, a code note of every annotation kind in the hunk
  qa opens first, and a specimen table with a row of every change. qa holds
  the shell to all of it on this packet.
*/
export const review = defineReview(fromDataPack({ core, architecture, specimens, databaseSchema }))
