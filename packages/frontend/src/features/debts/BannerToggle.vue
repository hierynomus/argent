<script setup lang="ts">
/** The chevron that opens or folds a banner. */
defineProps<{ expanded: boolean; what: string }>()
defineEmits<{ toggle: [] }>()
</script>

<template>
  <button
    type="button"
    class="justify-self-end shrink-0 p-1 rounded-md text-gray-400 hover:text-gray-700 hover:bg-black/5 dark:hover:text-gray-200 dark:hover:bg-white/10"
    :aria-expanded="expanded"
    :aria-label="`${expanded ? 'Hide' : 'Show'} details: ${what}`"
    @click="$emit('toggle')"
  >
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" class="transition-transform" :class="expanded && 'rotate-180'"><polyline points="6 9 12 15 18 9" /></svg>
  </button>
</template>
