import { expect, test as base } from "@playwright/test";
import { API, SITE } from "./addresses.mjs";
import { LAST_SEASON, THIS_SEASON, TODAY, userKey } from "./seed.mjs";

/** One made-up user, and what the server has saved for them. */
class User {
  constructor(key, request) {
    this.key = key;
    this.request = request;
  }
  async call(method, path, data) {
    const res = await this.request.fetch(API + path, { method, data, headers: { Authorization: this.key } });
    expect(res.ok(), `${method} ${path}: ${res.status()}`).toBe(true);
    return res.json();
  }
  give(records, mode = "world-tour") {
    return this.call("POST", "/me/records/bulk", { records, mode });
  }
  /** { "2026-12-25": 119000, … } */
  async saved(mode = "world-tour") {
    const records = await this.call("GET", `/me/records?mode=${mode}`);
    return Object.fromEntries(records.map((r) => [r.date.slice(0, 10), r.winPoints]).sort());
  }
  async goal(mode = "world-tour") {
    return (await this.call("GET", "/me/goals")).goals[mode];
  }
}

/** Sign a browser in as `user`, on the tests' day, cut off from the internet. */
async function setUp(context, user, installed, problems) {
  await context.clock.setFixedTime(new Date(`${TODAY}T12:00:00Z`));
  await context.addInitScript((standalone) => {
    // Without this the site waits 8 seconds for Clerk before every request.
    window.Clerk = { loaded: true, user: null, session: null };
    // What an iPhone reports for a site opened from the Home Screen.
    if (standalone) Object.defineProperty(navigator, "standalone", { value: true });
  }, installed);
  await context.route("**/*", (route) => {
    const request = route.request();
    const { origin } = new URL(request.url());
    if (origin === SITE) return route.continue();
    if (origin === API) {
      const headers = request.headers();
      if (headers.authorization) headers.authorization = user.key;
      return route.continue({ headers });
    }
    problems.push(`request to ${request.url()}`);
    return route.abort();
  });
  context.on("weberror", (e) => problems.push(`uncaught: ${e.error().stack || e.error()}`));
  context.on("console", (m) => {
    if (m.type() === "error") problems.push(`console: ${m.text()}`);
  });
}

export const test = base.extend({
  /** Run as the app installed on a phone. */
  installed: [false, { option: true }],

  // Fails the test for errors the user wouldn't see. A test that causes one on
  // purpose can empty this.
  // eslint-disable-next-line no-empty-pattern
  problems: async ({}, use) => {
    const problems = [];
    await use(problems);
    expect(problems).toEqual([]);
  },

  newUser: async ({ request }, use) => {
    const n = await (await request.get(`${SITE}/e2e-user`)).text();
    await use(new User(userKey(n), request));
  },

  /** A user partway through this season, who also played the last one. */
  user: async ({ newUser }, use) => {
    await newUser.give([...LAST_SEASON, ...THIS_SEASON]);
    await use(newUser);
  },

  context: async ({ context, newUser, installed, problems }, use) => {
    await setUp(context, newUser, installed, problems);
    await use(context);
  },

  /** The same user on another device. */
  secondDevice: async ({ browser, newUser, installed, problems }, use) => {
    const context = await browser.newContext();
    await setUp(context, newUser, installed, problems);
    await use(await context.newPage());
    await context.close();
  },
});

export { expect };

/** Open a page and wait until the saved scores are on the graph. */
export async function open(page, path = "/world-tour") {
  await page.goto(path);
  await ready(page);
}
export async function reload(page) {
  await page.reload();
  await ready(page);
}
async function ready(page) {
  await expect(chart(page)).toBeAttached();
  await expect(page.getByText("Loading data...")).toHaveCount(0);
}

export const chart = (page) => page.getByRole("img", { name: "Line chart", includeHidden: true });
/** The dots on the graph: one per score in the season on screen. */
export const dots = (page) => chart(page).locator("g.point");

export const seasonPicker = (page) => page.getByRole("combobox", { name: "Season", exact: true });

/** The graph's drawing, one element per line, without Vue's per-file style ids. */
export async function drawing(page) {
  const html = await chart(page).evaluate((svg) => svg.outerHTML);
  return html
    .replace(/<!--.*?-->/gs, "")
    .replace(/ data-v-[0-9a-f]+(="")?/g, "")
    .replace(/></g, ">\n<") + "\n";
}
