// Fetches the shared tracker templates (packages/tracker-templates/*.pgm), which the
// build adds as files of their own. New ones (e.g. a ranked header) are picked up
// automatically.
const urls = import.meta.glob<string>('../../../tracker-templates/*.pgm', {
  eager: true,
  query: '?url',
  import: 'default',
})

/** By file name. */
export async function loadTemplateFiles(): Promise<Record<string, ArrayBuffer>> {
  const entries = await Promise.all(
    Object.entries(urls).map(async ([path, url]): Promise<[string, ArrayBuffer]> => {
      const name = path.split('/').pop()!
      const res = await fetch(url)
      if (!res.ok) throw new Error(`template ${name}: HTTP ${res.status}`)
      return [name, await res.arrayBuffer()]
    }),
  )
  return Object.fromEntries(entries)
}
