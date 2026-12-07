<script setup lang="ts">
import { computed } from "vue"
import type { ExtraPaymentOutcome } from "@argent/shared"
import { useExtraPaymentPreview, type CreateDebtExtraPaymentBody, type DebtKind } from "../../api"
import { Button, ErrorText } from "../../components/ui"
import { fmtCur, fmtDate } from "../../lib/format"
import { useDebounced } from "../../lib/debounced"
import { fmtMonths } from "./extraSavings"

/** What the extra payment being entered would do: interest saved, and the earlier end or the lower payment. Nothing is saved. */
const props = defineProps<{ kind: DebtKind; debtId: string; partId: string; currency: string; body: CreateDebtExtraPaymentBody | null; extraCount: number }>()
const emit = defineEmits<{ choose: [effect: "shorten_term" | "lower_payment"] }>()

const settled = useDebounced(() => props.body)
const { data, error, isFetching } = useExtraPaymentPreview(props.kind, props.debtId, props.partId, settled, () => props.extraCount)
const preview = computed(() => (props.body && settled.value ? data.value : undefined))

const money = (n: number) => fmtCur(n, props.currency)
const outcome = computed(() => preview.value?.outcome)
const perEuro = computed(() => (preview.value && preview.value.applied > 0 ? preview.value.outcome.interestSaved / preview.value.applied : 0))
const drop = computed(() => (preview.value ? preview.value.current.monthlyPayment - preview.value.outcome.monthlyPayment : 0))
const sooner = (o: ExtraPaymentOutcome) => (o.monthsSaved > 0 ? `paid off ${fmtMonths(o.monthsSaved)} sooner` : "the end date stays")
const LABEL = "text-xs text-gray-500 dark:text-gray-400"
const OLD = "line-through opacity-60 tabular-nums mr-1.5"
const NEW = "text-lg font-semibold tabular-nums text-gray-900 dark:text-gray-100"
</script>

<template>
  <section v-if="preview && outcome" class="mt-3 rounded-lg border border-indigo-200 dark:border-indigo-900 bg-indigo-50/60 dark:bg-indigo-950/30 px-4 py-3" :class="{ 'opacity-60': isFetching }" aria-label="Effect of this extra payment" aria-live="polite">
    <p class="text-xs font-semibold uppercase tracking-wider text-indigo-500 dark:text-indigo-400 mb-2">If you make this payment</p>
    <p v-if="preview.balanceBefore <= 0" class="text-sm text-gray-600 dark:text-gray-300">Nothing is owed on this part on that date, so the payment would change nothing.</p>
    <template v-else>
      <div class="grid gap-x-8 gap-y-3 sm:grid-cols-3">
        <div>
          <p :class="LABEL">Interest saved</p>
          <p class="text-2xl font-bold tabular-nums leading-tight text-green-700 dark:text-green-300">{{ money(outcome.interestSaved) }}</p>
          <p v-if="perEuro > 0" :class="LABEL">{{ money(perEuro) }} back per {{ money(1) }}</p>
        </div>

        <div v-if="outcome.effect === 'shorten_term'">
          <p :class="LABEL">Term</p>
          <p :class="NEW">{{ outcome.monthsSaved > 0 ? `${fmtMonths(outcome.monthsSaved)} shorter` : "Unchanged" }}</p>
          <p :class="LABEL">
            Last payment
            <span v-if="outcome.endDate !== preview.current.endDate" :class="OLD">{{ fmtDate(preview.current.endDate) }}</span>
            <span class="font-medium tabular-nums text-gray-800 dark:text-gray-100">{{ fmtDate(outcome.endDate) }}</span>
          </p>
        </div>
        <div v-else>
          <p :class="LABEL">Monthly payment</p>
          <p><span :class="[OLD, 'text-sm text-gray-500 dark:text-gray-400']">{{ money(preview.current.monthlyPayment) }}</span><span :class="NEW">{{ money(outcome.monthlyPayment) }}</span></p>
          <p :class="LABEL">{{ money(drop) }} less a month; last payment stays {{ fmtDate(outcome.endDate) }}</p>
        </div>

        <div>
          <p :class="LABEL">Interest over the whole term</p>
          <p><span :class="[OLD, 'text-sm text-gray-500 dark:text-gray-400']">{{ money(preview.current.interestTotal) }}</span><span :class="NEW">{{ money(outcome.interestTotal) }}</span></p>
        </div>
      </div>

      <p v-if="preview.paysOff" class="mt-2 text-xs font-medium text-green-700 dark:text-green-300">This repays the part in full ({{ money(preview.applied) }}).</p>
      <p v-else-if="preview.alternative" class="mt-3 pt-2 border-t border-indigo-100 dark:border-indigo-900 text-xs text-gray-600 dark:text-gray-300 flex flex-wrap items-center gap-x-2">
        <span v-if="preview.alternative.effect === 'lower_payment'">Lowering the payment instead: saves {{ money(preview.alternative.interestSaved) }}, {{ money(preview.alternative.monthlyPayment) }} a month.</span>
        <span v-else>Shortening the term instead: saves {{ money(preview.alternative.interestSaved) }}, {{ sooner(preview.alternative) }}.</span>
        <Button variant="link" size="xs" @click="emit('choose', preview.alternative.effect)">Use that</Button>
      </p>
    </template>
  </section>
  <ErrorText v-else-if="body" :error="error" />
</template>
