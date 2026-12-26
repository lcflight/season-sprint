import fs from "node:fs";
import { chart, dots, drawing, expect, open, reload, seasonPicker, test } from "./fixtures.js";
import { THIS_SEASON } from "./seed.mjs";

const viewPoints = (page) => page.getByRole("button", { name: /^View points/ });
const row = (page, date) => page.getByRole("listitem").filter({ hasText: date });
const goalRank = (page) => page.getByLabel("Goal rank");
const badge = (page) => page.getByLabel("Your current badge");
const fansInBadge = (page) => page.getByLabel("Fans in this badge");

test("adding today's score", async ({ page, user }) => {
  await open(page);
  await expect(dots(page)).toHaveCount(5);
  await expect(page.getByText("No points logged today")).toBeVisible();

  // Starts on the badge of the last saved total: 119,000 is Gold 3.
  await expect(badge(page).locator("option:checked")).toHaveText("Gold 3");
  await page.getByRole("button", { name: "Higher badge" }).click();
  await fansInBadge(page).fill("500");
  await expect(page.getByText("= 132,500 fans this season")).toBeVisible();
  await page.getByRole("button", { name: "Add for today" }).click();

  await expect(dots(page)).toHaveCount(6);
  await expect(page.getByText("+13,500 fans")).toBeVisible();
  await expect.poll(() => user.saved()).toMatchObject({ "2026-12-25": 119000, "2026-12-26": 132500 });

  // Again on the same day: replaces it.
  await fansInBadge(page).fill("900");
  await page.getByRole("button", { name: "Add for today" }).click();
  await expect.poll(() => user.saved()).toMatchObject({ "2026-12-26": 132900 });

  await reload(page);
  await expect(dots(page)).toHaveCount(6);
  await expect(page.getByText("+13,900 fans")).toBeVisible();
});

test("adding a score for an earlier day", async ({ page, user }) => {
  await open(page);
  await page.getByLabel("Use custom date").check();
  await page.locator('.custom-point input[type="date"]').fill("2026-12-15");
  await badge(page).selectOption("Gold 3");
  await fansInBadge(page).fill("0");
  await page.getByRole("button", { name: "Add", exact: true }).click();
  await expect(dots(page)).toHaveCount(6);
  await expect.poll(() => user.saved()).toMatchObject({ "2026-12-15": 110000 });
});

test("editing and removing scores", async ({ page, user }) => {
  await open(page);
  await viewPoints(page).click();
  await row(page, "2026-12-25").getByRole("button", { name: "edit" }).click();
  await page.getByLabel("points", { exact: true }).fill("120000");
  await page.getByRole("button", { name: "save" }).click();
  await expect(row(page, "2026-12-25")).toContainText("120000");
  await expect.poll(() => user.saved()).toMatchObject({ "2026-12-25": 120000 });

  await row(page, "2026-12-05").getByRole("button", { name: "remove" }).click();
  await expect(row(page, "2026-12-05")).toHaveCount(0);
  await expect.poll(async () => "2026-12-05" in (await user.saved())).toBe(false);

  await reload(page);
  await expect(dots(page)).toHaveCount(4);
  await viewPoints(page).click();
  await expect(row(page, "2026-12-25")).toContainText("120000");
});

test("clearing every score, in this mode only", async ({ page, user }) => {
  await user.give([{ date: "2026-12-20", winPoints: 21000 }], "ranked");
  await open(page);
  await page.getByRole("button", { name: "Clear" }).click();
  await expect(dots(page)).toHaveCount(0);
  await expect.poll(() => user.saved()).toEqual({});
  expect(await user.saved("ranked")).toEqual({ "2026-12-20": 21000 });
});

test("importing and exporting CSV", async ({ page, newUser }) => {
  await newUser.give([{ date: "2026-10-28", winPoints: 14000 }]);
  await open(page);
  await page.getByRole("button", { name: "Import CSV" }).click();
  await page.locator('input[type="file"]').setInputFiles({
    name: "scores.csv",
    mimeType: "text/csv",
    // Two date styles, a thousands separator and a line to skip.
    buffer: Buffer.from('date,y\n2026-10-28,15000\n11/20/2026,"69,000"\nnot a date,5\n2026-12-05,98000\n'),
  });
  await expect(page.getByRole("heading", { name: "Import CSV" })).toHaveCount(0);
  await expect(dots(page)).toHaveCount(3);
  const imported = { "2026-10-28": 15000, "2026-11-20": 69000, "2026-12-05": 98000 };
  await expect.poll(() => newUser.saved()).toEqual(imported);
  await reload(page);
  await expect(dots(page)).toHaveCount(3);

  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: "Export CSV" }).click();
  const file = await download;
  expect(file.suggestedFilename()).toBe("line-data-2026-12-26.csv");
  const lines = fs.readFileSync(await file.path(), "utf8").trim().split("\n");
  expect(lines.shift()).toBe("date,y");
  expect(lines.sort()).toEqual(Object.entries(imported).map(([date, y]) => `${date},${y}`));
});

test("a CSV with nothing usable changes nothing", async ({ page, user }) => {
  await open(page);
  await page.getByRole("button", { name: "Import CSV" }).click();
  await page.locator('input[type="file"]').setInputFiles({
    name: "wrong.csv", mimeType: "text/csv", buffer: Buffer.from("hello\n"),
  });
  await expect(page.getByText("No valid rows found")).toBeVisible();
  await page.getByRole("button", { name: "Cancel" }).click();
  await expect(dots(page)).toHaveCount(5);
  expect(Object.keys(await user.saved())).toHaveLength(8);
});

test("looking back at last season", async ({ page, user }) => {
  expect(Object.keys(await user.saved())).toHaveLength(8);
  await open(page);
  const season = seasonPicker(page);
  await expect(season.locator("option")).toHaveText(["PRIME TIME (current)", "Season 11"]); // no scores in 10

  await season.selectOption("Season 11");
  await expect(page.getByRole("heading", { name: "Season 11" })).toContainText("read-only");
  await expect(dots(page)).toHaveCount(3);
  await expect(goalRank(page).locator("option", { hasText: "Emerald 1" })).toHaveText("Emerald 1 (2,400 WP)");
  await expect(fansInBadge(page)).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Import CSV" })).toBeDisabled();
  await expect(page.getByRole("button", { name: "Clear" })).toBeDisabled();
  await viewPoints(page).click();
  await expect(page.getByRole("button", { name: "edit" })).toHaveCount(0);
  await page.getByRole("button", { name: "Close" }).click();

  await season.selectOption("PRIME TIME (current)");
  await expect(dots(page)).toHaveCount(5);
  await expect(goalRank(page).locator("option", { hasText: "Emerald 1" })).toHaveText("Emerald 1 (444,000 fans)");
  await expect(fansInBadge(page)).toBeVisible();

  await page.getByRole("combobox", { name: "Compare" }).selectOption("Season 11");
  await expect(chart(page).locator("g.overlay-point")).toHaveCount(3);
  await expect(dots(page)).toHaveCount(5);
});

test("picking a goal, here and on another device", async ({ page, secondDevice, user }) => {
  await Promise.all([open(page), open(secondDevice)]);
  await expect(secondDevice.getByTitle("Connected to live updates")).toBeVisible();
  await goalRank(page).selectOption("Platinum 4 (180,000 fans)");
  await expect.poll(() => user.goal()).toBe("Platinum 4");
  await expect(goalRank(secondDevice).locator("option:checked")).toContainText("Platinum 4");
  await reload(page);
  await expect(goalRank(page).locator("option:checked")).toContainText("Platinum 4");
});

test("reaching the goal", async ({ page, user }) => {
  await user.call("PUT", "/me/goals/world-tour", { badge: "Gold 2" });
  await open(page);
  await expect(goalRank(page).locator("option:checked")).toContainText("Gold 2");
  const reached = page.getByRole("status").filter({ hasText: "Goal reached" });
  await expect(reached).toHaveCount(0);

  await badge(page).selectOption("Gold 2");
  await fansInBadge(page).fill("0");
  await page.getByRole("button", { name: "Add for today" }).click();
  await expect(reached).toContainText("Gold 2");
  await page.getByRole("button", { name: "Return to Graph" }).click();
  await expect(reached).toHaveCount(0);

  await reload(page); // back on every page load
  await expect(reached).toBeVisible();
  await page.getByRole("button", { name: "Next goal: Gold 1" }).click();
  await expect(reached).toHaveCount(0);
  await expect.poll(() => user.goal()).toBe("Gold 1");
});

test("Ranked keeps its own scores and goal", async ({ page, user }) => {
  await user.give([{ date: "2026-12-01", winPoints: 18000 }, { date: "2026-12-20", winPoints: 21000 }], "ranked");
  await open(page);
  await page.getByRole("link", { name: "Ranked" }).click();
  await expect(page).toHaveURL(/\/ranked$/);
  await expect(dots(page)).toHaveCount(2);
  await goalRank(page).selectOption("Platinum 4 (30,000 RS)");
  await page.getByPlaceholder("points").fill("22600");
  await page.getByRole("button", { name: "Add for today" }).click();
  await expect(dots(page)).toHaveCount(3);
  await expect.poll(() => user.saved("ranked")).toMatchObject({ "2026-12-26": 22600 });
  await expect.poll(() => user.goal("ranked")).toBe("Platinum 4");
  expect(await user.goal()).toBeUndefined();
  expect("2026-12-26" in (await user.saved())).toBe(false);
});

test("a new user's first visit", async ({ page, newUser }) => {
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "Welcome to Season Sprint" })).toBeVisible();
  await page.getByLabel("Fans in your current badge").fill("1250");
  await page.getByLabel("Fans your current badge needs").fill("6000");
  await page.getByRole("button", { name: "Get started" }).click();
  await expect(dots(page)).toHaveCount(1);
  expect(await newUser.saved()).toEqual({ "2026-12-26": 7250 });
  await reload(page);
  await expect(page.getByRole("heading", { name: "Welcome to Season Sprint" })).toHaveCount(0);
});

// Every line, dot, band and label of the graph, exactly. Moving its code must
// not change this; when the graph is meant to look different, update it with
// pnpm --filter web run test:e2e --update-snapshots
test("the graph's drawing", async ({ page, user }) => {
  await user.call("PUT", "/me/goals/world-tour", { badge: "Emerald 4" });
  await open(page);
  await expect(goalRank(page).locator("option:checked")).toContainText("Emerald 4");
  await expect(dots(page)).toHaveCount(THIS_SEASON.length);
  expect(await drawing(page)).toMatchSnapshot("graph.txt");

  await seasonPicker(page).selectOption("Season 11");
  await expect(dots(page)).toHaveCount(3);
  expect(await drawing(page)).toMatchSnapshot("graph-past-season.txt");
});
