// Windows open as the browser's own dialogs (#275), and Enter saves a score.
import { afterEach, describe, expect, it, vi } from 'vitest'
import { h, nextTick, ref } from 'vue'
import AppAddSheet from '@/components/AppAddSheet.vue'
import SetPointsCard from '@/components/SetPointsCard.vue'
import DeleteAllModal from '@/components/modals/DeleteAllModal.vue'
import ImportModal from '@/components/modals/ImportModal.vue'
import PointsModal from '@/components/modals/PointsModal.vue'
import { show } from './helpers/screen'

let page
afterEach(() => page.stop())
const isDialog = (el) => el.tag === 'dialog'
const box = { left: 100, right: 300, top: 100, bottom: 300 }
const click = (el, x, y, target = el) =>
  el.fire('click', {
    target,
    clientX: x,
    clientY: y,
    currentTarget: Object.assign(el, { getBoundingClientRect: () => box }),
  })

describe.each([
  ['the scores', PointsModal, { points: [], sortedPointsReverse: [] }, true],
  ['importing', ImportModal, {}, true],
  ['the add sheet', AppAddSheet, { today: '2026-12-28' }, true],
  ['deleting every score', DeleteAllModal, { count: 2, mode: 'ranked' }, false],
])('%s', (_, component, props, closesOnClick) => {
  it('is a dialog with a name, and closes with the browser', async () => {
    const isOpen = ref(true)
    page = show({ render: () => isOpen.value && h(component, { ...props, onClose: () => (isOpen.value = false) }) })
    const dialog = page.find(isDialog)
    expect(dialog.open).toBe(true)
    const name = dialog.attrs['aria-labelledby']
    expect(name ? page.find((el) => el.attrs.id === name) : dialog.attrs['aria-label']).toBeTruthy()
    dialog.fire('close') // Escape
    await nextTick()
    expect(page.find(isDialog)).toBeUndefined()
    expect(dialog.open).toBe(false) // closed first, so the focus goes back
  })

  it(`${closesOnClick ? 'closes' : 'stays open'} on a click next to it, not in it`, () => {
    const onClose = vi.fn()
    page = show(component, { ...props, onClose })
    const dialog = page.find(isDialog)
    click(dialog, 150, 150) // its padding
    click(dialog, 0, 0, {}) // Enter on a button in it
    expect(onClose).not.toHaveBeenCalled()
    click(dialog, 50, 150)
    expect(onClose).toHaveBeenCalledTimes(closesOnClick ? 1 : 0)
  })
})

it('saves the score on Enter, and only a real one', async () => {
  const onAddToday = vi.fn()
  page = show(SetPointsCard, { onAddToday })
  const form = page.find((el) => el.tag === 'form')
  const save = page.find((el) => el.attrs.type === 'submit')
  expect(save.attrs.disabled).toBe(true)
  form.fire('submit')
  expect(onAddToday).not.toHaveBeenCalled()
  page.find((el) => el.attrs.type === 'number').attrs['onUpdate:modelValue'](21000)
  await nextTick()
  expect(save.attrs.disabled).toBe(false)
  form.fire('submit')
  expect(onAddToday).toHaveBeenCalledWith({ y: 21000 })
  // Other buttons in a form also submit it, unless they say otherwise.
  expect(page.find((el) => el.tag === 'button' && !el.attrs.type)).toBeUndefined()
})
