<script setup lang="ts">
import { computed } from "vue"
import { useAccounts, useDebts, useEquityPlans, usePensionPlans, useProperties, useSubscriptions, useTransactions } from "../../api"
import { Card } from "../../components/ui"
import { todayIso } from "../../lib/dates"
import { attentionItems, unlabeledSince } from "./attention"

/** The dashboard's to-do list: one line per kind of thing that is waiting, each linking to where it is done. */
const today = todayIso()

const unlabeled = useTransactions({ categoryId: "uncategorized", excludeTransfers: true, from: unlabeledSince(today), to: today, page: 1, pageSize: 1 })
const subscriptions = useSubscriptions()
const accounts = useAccounts()
const mortgages = useDebts("mortgages")
const loans = useDebts("loans")
const properties = useProperties()
const pensions = usePensionPlans()
const equity = useEquityPlans()
const sources = [unlabeled, subscriptions, accounts, mortgages, loans, properties, pensions, equity]

const items = computed(() =>
  attentionItems({
    today,
    unlabeled: unlabeled.data.value?.total ?? 0,
    subscriptions: subscriptions.data.value ?? [],
    accounts: accounts.data.value ?? [],
    mortgages: mortgages.data.value ?? [],
    loans: loans.data.value ?? [],
    properties: properties.data.value ?? [],
    pensions: pensions.data.value ?? [],
    equity: equity.data.value ?? [],
  }),
)
// "all clear" may only be said when everything has actually been looked at
const checked = computed(() => sources.every((s) => s.data.value !== undefined))
</script>

<template>
  <Card v-if="items.length > 0" size="xl" class="overflow-hidden" as="section" aria-label="Needs attention">
    <p class="flex items-center gap-2 px-6 py-3 text-sm font-semibold text-gray-700 dark:text-gray-300 border-b border-gray-100 dark:border-gray-800">
      Needs attention
      <span data-plate="warn" class="rounded-full bg-amber-100 dark:bg-amber-900/50 px-2 text-xs font-semibold text-amber-800 dark:text-amber-300">{{ items.length }}</span>
    </p>
    <ul class="divide-y divide-gray-50 dark:divide-gray-800/60">
      <li v-for="item in items" :key="item.key + item.to">
        <RouterLink :to="item.to" class="flex items-center gap-3 px-6 py-2.5 hover:bg-gray-50 dark:hover:bg-gray-800/50">
          <span class="w-2 h-2 shrink-0 rounded-full bg-amber-500 dark:bg-amber-400" aria-hidden="true" />
          <span class="text-sm font-medium text-gray-900 dark:text-gray-100">{{ item.title }}</span>
          <span v-if="item.detail" class="min-w-0 flex-1 truncate text-xs text-gray-500 dark:text-gray-400">{{ item.detail }}</span>
          <span class="ml-auto text-gray-400" aria-hidden="true">→</span>
        </RouterLink>
      </li>
    </ul>
  </Card>
  <p v-else-if="checked" class="text-sm text-gray-500 dark:text-gray-400"><span class="text-green-600 dark:text-green-400" aria-hidden="true">✓</span> Nothing needs attention</p>
</template>
