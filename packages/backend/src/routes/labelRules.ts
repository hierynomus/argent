import { Hono } from "hono"
import { and, eq } from "drizzle-orm"
import { createLabelRuleSchema } from "@argent/shared"
import { db } from "../db"
import { labelRules } from "../db/schema"
import { getEditableAccountIds, toAccessContext } from "../services/accessControl"
import { applyLabelRules } from "../services/labelRules"
import { validateJson } from "../middleware/validate"
import type { AuthUser } from "../middleware/auth"

/** Rules that label transactions automatically. Each user has their own; they only touch accounts the user may edit. */
const app = new Hono<{ Variables: { user: AuthUser } }>()

const editableAccounts = (user: AuthUser) => getEditableAccountIds(toAccessContext(user))

app.get("/", async (c) => {
  const user = c.get("user")
  const rows = await db.query.labelRules.findMany({ where: eq(labelRules.ownerSub, user.sub), orderBy: (r, { asc }) => [asc(r.createdAt)] })
  return c.json(rows)
})

app.post("/", validateJson(createLabelRuleSchema), async (c) => {
  const user = c.get("user")
  const { apply, ...body } = c.req.valid("json")
  const category = await db.query.categories.findFirst({ where: (k, { eq }) => eq(k.id, body.categoryId) })
  if (!category) return c.json({ error: "That label does not exist" }, 400)
  const [rule] = await db
    .insert(labelRules)
    .values({ ownerSub: user.sub, categoryId: body.categoryId, field: body.field, op: body.op, value: body.value.trim(), direction: body.direction ?? null, extra: (body.extra ?? []).map((c) => ({ ...c, value: c.value.trim() })) })
    .returning()
  const labeled = apply ? await applyLabelRules(user.sub, await editableAccounts(user), rule!.id) : 0
  return c.json({ rule, labeled }, 201)
})

/** Run all rules over the unlabeled transactions the user can edit. */
app.post("/apply", async (c) => {
  const user = c.get("user")
  return c.json({ labeled: await applyLabelRules(user.sub, await editableAccounts(user)) })
})

app.delete("/:id", async (c) => {
  const user = c.get("user")
  const [gone] = await db.delete(labelRules).where(and(eq(labelRules.id, c.req.param("id")), eq(labelRules.ownerSub, user.sub))).returning()
  if (!gone) return c.json({ error: "Not found" }, 404)
  return c.body(null, 204)
})

export default app
