import { ref } from "vue"

/** Whether a banner shows its details: folded by default, and remembered per banner across visits. */
export function useExpanded(key: string) {
  const name = `debt-banner:${key}`
  let saved = false
  try { saved = localStorage.getItem(name) === "open" } catch { /* storage unavailable */ }
  const expanded = ref(saved)
  const toggle = () => {
    expanded.value = !expanded.value
    try { localStorage.setItem(name, expanded.value ? "open" : "closed") } catch { /* not remembered */ }
  }
  return { expanded, toggle }
}
