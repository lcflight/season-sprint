import { computed, ref, type Ref } from 'vue'
import { useAppMode } from '@/composables/useAppMode'
import { useElementSize } from '@/composables/useElementSize'

/**
 * How big the graph is drawn, and where the pace graph below it goes.
 *
 * Browser layout: a fixed 600×400 drawing that the svg scales to fit. App
 * layout: drawn at the frame's real pixel size, so it fills the tab and text
 * and strokes keep their size on a phone.
 *
 * Returns sizes in the svg's own units, and chartFrame: put it on the element around the svg.
 */
export function useChartSize({ showPaceGraph }: { showPaceGraph: Ref<boolean> }) {
  const { isApp } = useAppMode()
  const paceGap = 12
  const paceHeight = 70
  const pacePadY = 6

  const chartFrame = ref<HTMLElement | null>(null)
  const frame = useElementSize(chartFrame)
  const isFitted = computed(() => isApp.value && frame.width > 0)
  const padding = computed(() => (isApp.value ? 24 : 40))
  const width = computed(() => (isFitted.value ? frame.width : 600))
  // How much the pace graph (below the main plot) adds to the svg's height; the
  // 22 leaves room for the "Season Timeline" label.
  const paceExtra = computed(() => paceGap + paceHeight + 22 - padding.value)
  const height = computed(() => (isFitted.value ? Math.max(180, frame.height) : 400))
  const plotHeight = computed(() => height.value - padding.value * 2)
  const axisLabelX = computed(() => padding.value - 18)
  const paceTop = computed(() => height.value - padding.value + paceGap)
  const paceBottom = computed(() => paceTop.value + paceHeight)
  const svgHeight = computed(() => height.value + (showPaceGraph.value && !isApp.value ? paceExtra.value : 0))

  return {
    chartFrame,
    width,
    height,
    padding,
    plotHeight,
    svgHeight,
    axisLabelX,
    paceTop,
    paceBottom,
    paceHeight,
    pacePadY,
  }
}

export type ChartSize = ReturnType<typeof useChartSize>
