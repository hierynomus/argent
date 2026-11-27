import type { CreateLabelRuleBody, LabelRule } from "@argent/shared"
import { http } from "./client"

export const getLabelRules = () => http.get<LabelRule[]>("/label-rules")
export const createLabelRule = (body: CreateLabelRuleBody) => http.post<{ rule: LabelRule; labeled: number }>("/label-rules", body)
export const applyLabelRules = () => http.post<{ labeled: number }>("/label-rules/apply", {})
export const deleteLabelRule = (id: string) => http.delete(`/label-rules/${id}`)
