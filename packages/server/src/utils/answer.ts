import type { TypedResponse } from "hono";

/**
 * An answer the website knows the shape of, from the shared package:
 * `c.json(flag) satisfies Answer<Flag>`. It is compared as it arrives, so a Date
 * counts as a string.
 */
export type Answer<T> = TypedResponse<T>;
