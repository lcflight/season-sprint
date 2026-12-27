import { createRenderer, createSSRApp, proxyRefs, ssrContextKey } from 'vue'
import { renderToString } from 'vue/server-renderer'

const nothing = () => {}
const { createApp } = createRenderer({
  insert: nothing,
  remove: nothing,
  patchProp: nothing,
  setText: nothing,
  setElementText: nothing,
  parentNode: () => null,
  nextSibling: () => null,
  createElement: () => ({}),
  createText: () => ({}),
  createComment: () => ({}),
})

/**
 * Runs a component's code without drawing it, so a test can call its functions
 * directly: no browser needed. Watchers and mount hooks run as in the app.
 *
 * vm       everything in its <script setup>: vm.save(), vm.entry = '5'
 * emitted  the events it sent, in order: [['save', { … }]]
 * html()   what its template shows right now
 */
export function start(component, props = {}) {
  const emitted = []
  let state
  const app = createApp(
    {
      ...component,
      components: {},
      render: () => null,
      setup(p, { attrs, slots, expose }) {
        state = component.setup(p, { attrs, slots, expose, emit: (...event) => emitted.push(event) })
        return state
      },
    },
    props,
  )
  app.provide(ssrContextKey, {})
  app.mount({})
  return {
    vm: proxyRefs(state),
    emitted,
    html: () => renderToString(createSSRApp({ ...component, setup: () => state }, props)),
    stop: () => app.unmount(),
  }
}
