/** The result of `work`, or an error if it takes longer than `ms`. The work itself goes on. */
export async function inTime<T>(work: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      work,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => { reject(new Error("no answer in time")); }, ms);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}
