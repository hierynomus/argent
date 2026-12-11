<script setup lang="ts">
import { computed, ref } from "vue"
import type { Subscription } from "@argent/shared"
import { Button, Card, EmptyState } from "../../components/ui"
import { fmtCur, fmtDayMonth, fmtMonthLabel, fmtSignedAmount } from "../../lib/format"
import { monthEntries, monthTotals, monthWeeks, shiftMonth, type CalendarEntry } from "./calendar"
import { amountColor } from "./recurring"
import { useDebtInstallments } from "../../api"

/**
 * A month of the confirmed recurring items and the mortgage and loan installments: what came, what is still
 * to come and what was missed. The grid is for wider screens; the list under it says the same and carries
 * the amounts.
 */
const props = withDefaults(defineProps<{ subs: Subscription[]; today?: string }>(), { today: () => new Date().toISOString().slice(0, 10) })

const offset = ref(0)
const month = computed(() => shiftMonth(props.today.slice(0, 7), offset.value))
const label = computed(() => fmtMonthLabel(new Date(`${month.value}-01T12:00:00`)))
const { data: mortgagePayments } = useDebtInstallments("mortgages")
const { data: loanPayments } = useDebtInstallments("loans")
const installments = computed(() => [...(mortgagePayments.value ?? []), ...(loanPayments.value ?? [])])
const entries = computed(() => monthEntries(props.subs, month.value, installments.value, props.today))
const totals = computed(() => monthTotals(entries.value))
const weeks = computed(() => monthWeeks(month.value))
const on = (date: string) => entries.value.filter((e) => e.date === date)

const WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"]
const STATUS = { paid: "Done", expected: "Expected", missed: "Missed" }
const chip = (e: CalendarEntry) =>
  e.kind === "missed"
    ? "bg-amber-100 dark:bg-amber-900/40 text-amber-800 dark:text-amber-200"
    : [e.kind === "expected" ? "border border-dashed border-gray-300 dark:border-gray-600" : "bg-gray-100 dark:bg-gray-800", amountColor(e.direction)]
</script>

<template>
  <Card class="p-4">
    <div class="flex flex-wrap items-center justify-between gap-3 mb-3">
      <div class="flex items-center gap-2">
        <Button variant="secondary" size="xs" aria-label="Previous month" @click="offset--">‹</Button>
        <h2 class="text-base font-semibold text-gray-900 dark:text-gray-100 w-40 text-center">{{ label }}</h2>
        <Button variant="secondary" size="xs" aria-label="Next month" @click="offset++">›</Button>
      </div>
      <dl class="flex flex-wrap gap-x-5 text-xs text-gray-500 dark:text-gray-400" aria-label="Month totals">
        <template v-for="t in totals" :key="t.currency">
          <div class="flex gap-1">
            <dt>Out</dt>
            <dd class="font-mono text-gray-900 dark:text-gray-100">{{ fmtCur(t.out.done, t.currency) }} done · {{ fmtCur(t.out.toCome, t.currency) }} to come</dd>
          </div>
          <div class="flex gap-1">
            <dt>In</dt>
            <dd class="font-mono text-gray-900 dark:text-gray-100">{{ fmtCur(t.in.done, t.currency) }} done · {{ fmtCur(t.in.toCome, t.currency) }} to come</dd>
          </div>
        </template>
      </dl>
    </div>

    <div class="hidden sm:block mb-4" aria-hidden="true">
      <div class="grid grid-cols-7 text-xs text-gray-400 dark:text-gray-500">
        <div v-for="d in WEEKDAYS" :key="d" class="px-1 pb-1">{{ d }}</div>
      </div>
      <div v-for="(week, w) in weeks" :key="w" class="grid grid-cols-7">
        <div v-for="(day, d) in week" :key="d" class="min-h-16 min-w-0 border-t border-gray-100 dark:border-gray-800 p-1">
          <template v-if="day">
            <div class="text-xs mb-0.5" :class="day === today ? 'font-bold text-indigo-600 dark:text-indigo-400' : 'text-gray-400 dark:text-gray-500'">{{ Number(day.slice(8)) }}</div>
            <div v-for="(e, i) in on(day)" :key="i" class="rounded-sm px-1 mb-0.5 text-[11px] truncate" :class="chip(e)" :title="`${STATUS[e.kind]}: ${e.name}`">{{ e.name }}</div>
          </template>
        </div>
      </div>
    </div>

    <EmptyState v-if="entries.length === 0" title="Nothing due in this month." />
    <ul v-else class="divide-y divide-gray-100 dark:divide-gray-800">
      <li v-for="(e, i) in entries" :key="i" class="flex items-center gap-3 py-1.5 text-sm">
        <span class="w-16 shrink-0 text-gray-500 dark:text-gray-400">{{ fmtDayMonth(e.date) }}</span>
        <span class="flex-1 min-w-0 truncate text-gray-900 dark:text-gray-100">
          {{ e.name }}
          <span v-if="e.debt" class="ml-1.5 text-xs text-gray-400 dark:text-gray-500">{{ e.debt === e.name ? "instalment" : `pays ${e.debt}` }}</span>
        </span>
        <span class="text-xs" :class="e.kind === 'missed' ? 'font-medium text-amber-600 dark:text-amber-400' : 'text-gray-400 dark:text-gray-500'">{{ STATUS[e.kind] }}</span>
        <span class="w-28 shrink-0 text-right font-mono whitespace-nowrap" :class="amountColor(e.direction)">{{ fmtSignedAmount(e.amount, e.direction, e.currency) }}</span>
      </li>
    </ul>
  </Card>
</template>
