import { onScopeDispose, reactive, watch, type Ref } from 'vue'

/**
 * Content-box size of an element, in CSS pixels. Keeps the last real size while
 * the element is hidden (display: none reports 0×0).
 */
export function useElementSize(elRef: Ref<Element | null>) {
  const size = reactive({ width: 0, height: 0 })
  if (typeof ResizeObserver === 'undefined') return size
  const observer = new ResizeObserver(([entry]) => {
    const { width, height } = entry.contentRect
    if (!width || !height) return
    size.width = Math.round(width)
    size.height = Math.round(height)
  })
  watch(
    elRef,
    (el, old) => {
      if (old) observer.unobserve(old)
      if (el) observer.observe(el)
    },
    { immediate: true, flush: 'post' },
  )
  onScopeDispose(() => observer.disconnect())
  return size
}
