<script setup lang="ts">
import { computed } from "vue"
import { fmtCur } from "../../lib/format"
import type { MonthlySplit, Split } from "./monthly"
import BannerToggle from "./BannerToggle.vue"
import { useExpanded } from "./useExpanded"

/**
 * What the next monthly payment is made of: repayment (indigo) and interest (amber), as one bar for the whole
 * debt and, with more than one part, a bar per part. The part bars share one scale, so their lengths compare.
 */
const props = defineProps<{ split: MonthlySplit; currency: string }>()

const { expanded, toggle } = useExpanded("monthly")
// one part: there is nothing more to show
const foldable = computed(() => props.split.parts.length > 1)
const money = (n: number) => fmtCur(n, props.currency)
const largest = computed(() => Math.max(...props.split.parts.map((p) => p.payment), 1))
const pct = (n: number, of: number) => `${Math.min(100, Math.max(0, (n / of) * 100))}%`
const interestShare = (s: Split) => (s.payment > 0 ? Math.round((s.interest / s.payment) * 100) : 0)
const describe = (name: string, s: Split) => `${name}: ${money(s.principal)} repayment and ${money(s.interest)} interest`
const REPAY = "bg-indigo-600 dark:bg-indigo-400"
const INTEREST = "bg-amber-500 dark:bg-amber-400"
const DOT = "inline-block w-2 h-2 rounded-full align-baseline mr-1"
</script>

<template>
  <section :class="expanded && foldable ? 'py-4' : 'py-2.5'" class="px-6 bg-amber-50/60 dark:bg-amber-950/20 border-b border-amber-100 dark:border-amber-900/60" aria-label="Monthly payment">
    <div class="grid gap-x-8 gap-y-3 grid-cols-[minmax(0,1fr)_auto] lg:grid-cols-[16rem_minmax(0,1fr)_auto] items-center">
      <div class="flex items-center gap-3">
        <span class="inline-flex items-center justify-center w-10 h-10 rounded-full bg-amber-100 dark:bg-amber-900/50 text-amber-700 dark:text-amber-300 shrink-0" aria-hidden="true">
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="4" width="18" height="18" rx="2" /><path d="M16 2v4M8 2v4M3 10h18" /></svg>
        </span>
        <div>
          <p class="text-xs text-gray-500 dark:text-gray-400">Next monthly payment</p>
          <p class="text-2xl font-bold tabular-nums leading-tight text-amber-700 dark:text-amber-300">{{ money(split.payment) }}</p>
        </div>
      </div>

      <div class="order-last col-span-2 lg:order-none lg:col-span-1">
        <div class="flex flex-wrap items-baseline justify-between gap-x-4 text-xs text-gray-500 dark:text-gray-400">
          <span><span :class="[DOT, REPAY]" /><span class="tabular-nums font-medium text-gray-800 dark:text-gray-100">{{ money(split.principal) }}</span> repayment</span>
          <span><span :class="[DOT, INTEREST]" /><span class="tabular-nums font-medium text-gray-800 dark:text-gray-100">{{ money(split.interest) }}</span> interest ({{ interestShare(split) }}%)</span>
        </div>
        <div data-bar class="mt-1 flex h-2.5 gap-0.5 rounded-full overflow-hidden" role="img" :aria-label="describe('All parts', split)">
          <div :class="REPAY" :style="{ width: pct(split.principal, split.payment) }" />
          <div :class="INTEREST" :style="{ width: pct(split.interest, split.payment) }" />
        </div>
      </div>

      <BannerToggle v-if="foldable" :expanded="expanded" what="monthly payment" @toggle="toggle" />
      <span v-else class="w-6" />
    </div>

    <ul v-if="foldable && expanded" class="mt-4 space-y-2" aria-label="Monthly payment per part">
      <li v-for="p in split.parts" :key="p.id" class="grid gap-x-4 gap-y-1 items-center sm:grid-cols-[minmax(0,10rem)_minmax(0,1fr)_auto]">
        <span class="text-sm text-gray-700 dark:text-gray-300 truncate">{{ p.name }}</span>
        <div data-bar class="flex h-2 gap-0.5" role="img" :aria-label="describe(p.name, p)">
          <div v-if="p.principal > 0" :class="[REPAY, 'rounded-l-full', p.interest > 0 ? '' : 'rounded-r-full']" :style="{ width: pct(p.principal, largest) }" />
          <div v-if="p.interest > 0" :class="[INTEREST, 'rounded-r-full', p.principal > 0 ? '' : 'rounded-l-full']" :style="{ width: pct(p.interest, largest) }" />
        </div>
        <span class="text-xs tabular-nums text-gray-500 dark:text-gray-400 sm:text-right whitespace-nowrap">
          <span class="font-medium text-gray-900 dark:text-gray-100">{{ money(p.payment) }}</span>
          = {{ money(p.principal) }} + <span class="text-amber-700 dark:text-amber-300">{{ money(p.interest) }}</span>
        </span>
      </li>
    </ul>
  </section>
</template>
