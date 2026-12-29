import { createRenderer, markRaw } from 'vue'

/**
 * Draws a component into plain objects instead of a browser's page, so a test can find
 * an element and use it: el.fire('wheel', { … }). Unlike start() in component.js, the
 * template's refs and listeners are real. The spec's name has to end in
 * OnScreen.spec.js: vitest.config.js treats those differently.
 *
 * An element: { tag, attrs, children, fire(event, details) }
 */
export function show(component, props = {}) {
  // Vue asks whether an input is in one of these.
  global.Document ??= class {}
  global.ShadowRoot ??= class {}
  // markRaw: Vue leaves real elements as they are, but would wrap these.
  const node = (tag, text = '') =>
    markRaw({
      tag,
      text,
      attrs: {},
      style: {},
      children: [],
      parent: null,
      addEventListener() {},
      getRootNode: () => page,
      // A <dialog>'s
      showModal() {
        this.open = true
      },
      close() {
        this.open = false
      },
      focus() {
        page.focused = this
      },
      fire(name, details) {
        const listener = this.attrs[`on${name[0].toUpperCase()}${name.slice(1)}`]
        listener({ preventDefault() {}, currentTarget: this, ...details })
      },
    })
  const remove = (el) => {
    if (el.parent) el.parent.children = el.parent.children.filter((c) => c !== el)
    el.parent = null
  }
  const { createApp } = createRenderer({
    createElement: (tag) => node(tag),
    createText: (text) => node('#text', text),
    createComment: () => node('#comment'),
    setText: (el, text) => (el.text = text),
    setElementText: (el, text) => (el.children = [Object.assign(node('#text', text), { parent: el })]),
    patchProp: (el, name, _, value) => (el.attrs[name] = value),
    parentNode: (el) => el.parent,
    nextSibling: (el) => el.parent.children[el.parent.children.indexOf(el) + 1] || null,
    remove,
    insert(el, parent, before) {
      remove(el)
      el.parent = parent
      parent.children.splice(before ? parent.children.indexOf(before) : parent.children.length, 0, el)
    },
  })
  const page = node('page')
  const app = createApp(component, props)
  app.mount(page)
  const all = (el) => [el, ...el.children.flatMap(all)]
  return {
    /** The first element that passes the check, or undefined. */
    find: (check, within = page) => all(within).find(check),
    stop: () => app.unmount(),
  }
}
