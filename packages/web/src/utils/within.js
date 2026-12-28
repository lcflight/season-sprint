/** The promise's result, or an error if it takes longer than `ms`. */
export function within(ms, promise) {
  let timer
  const late = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error('Timed out')), ms)
  })
  return Promise.race([promise, late]).finally(() => clearTimeout(timer))
}
