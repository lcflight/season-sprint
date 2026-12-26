import { chart, dots, expect, open, reload, seasonPicker, test } from "./fixtures.js";

const add = (page) => page.getByRole("button", { name: "Add today's fans" });
const sheet = (page) => page.getByRole("dialog", { name: "Add your score" });
const goalRank = (page) => page.getByLabel("Goal rank");
const records = (page) => page.getByRole("button", { name: "Records and seasons" });

async function type(page, digits) {
  for (const d of digits) await sheet(page).getByRole("button", { name: d, exact: true }).tap();
}

test("adding today's score with the keypad", async ({ page, user }) => {
  await open(page);
  await expect(page.getByText("9,000 / 22,000")).toBeVisible();
  await add(page).tap();
  await expect(sheet(page)).toContainText("Gold 3");
  await sheet(page).getByRole("button", { name: "Higher badge" }).tap();
  await type(page, "5000");
  await sheet(page).getByRole("button", { name: "Delete digit" }).tap();
  await expect(sheet(page)).toContainText("= 132,500 this season, +13,500 today");
  await sheet(page).getByRole("button", { name: "Save" }).tap();

  await expect(sheet(page)).toHaveCount(0);
  await expect(page.getByText("500 / 24,000")).toBeVisible();
  await expect(dots(page)).toHaveCount(6);
  await expect.poll(() => user.saved()).toMatchObject({ "2026-12-26": 132500 });
  await reload(page);
  await expect(page.getByText("500 / 24,000")).toBeVisible();
});

test("editing and deleting scores", async ({ page, user }) => {
  await open(page);
  await records(page).tap();
  await expect(chart(page)).toBeHidden();
  await page.getByRole("button", { name: "Fri, Dec 25, 2026 119,000" }).tap();
  await page.getByLabel("Season total").fill("120000");
  await page.getByRole("button", { name: "Save" }).tap();
  await expect(page.getByRole("button", { name: "Fri, Dec 25, 2026 120,000" })).toBeVisible();
  await expect.poll(() => user.saved()).toMatchObject({ "2026-12-25": 120000 });

  await page.getByRole("button", { name: /^Sat, Dec 5, 2026/ }).tap();
  await page.getByRole("button", { name: "Delete", exact: true }).tap();
  await expect(page.getByRole("button", { name: /^Sat, Dec 5, 2026/ })).toHaveCount(0);
  await expect.poll(async () => "2026-12-05" in (await user.saved())).toBe(false);

  await page.getByRole("button", { name: "Back to main screen" }).tap();
  await expect(chart(page)).toBeVisible();
  await expect(dots(page)).toHaveCount(4);
});

test("deleting everything takes two taps", async ({ page, user }) => {
  await open(page, "/world-tour?view=records");
  await page.getByRole("button", { name: "Delete all records" }).tap();
  await expect(page.getByRole("button", { name: "Tap again to delete all 8 records" })).toBeVisible();
  expect(Object.keys(await user.saved())).toHaveLength(8);
  await page.getByRole("button", { name: "Tap again to delete all 8 records" }).tap();
  await expect(page.getByText("No records yet")).toBeVisible();
  await expect.poll(() => user.saved()).toEqual({});
});

test("choosing a goal gives a daily target", async ({ page, user }) => {
  await open(page);
  await expect(page.getByText("Choose a goal for a daily target")).toBeVisible();
  await goalRank(page).selectOption("Platinum 4 (180,000)");
  await expect(page.getByRole("heading", { name: /a day$/ })).toBeVisible();
  await expect(chart(page).getByText("Goal: Platinum 4")).toBeVisible();
  await expect.poll(() => user.goal()).toBe("Platinum 4");
  await reload(page);
  await expect(page.getByText("fans needed for")).toContainText("Platinum 4");
});

test("looking back at last season", async ({ page, user }) => {
  expect(Object.keys(await user.saved())).toHaveLength(8);
  await open(page);
  await records(page).tap();
  await seasonPicker(page).selectOption("Season 11");
  await expect(add(page)).toHaveCount(0);
  await page.getByRole("button", { name: "Back to main screen" }).tap();
  await expect(page.getByText("Final total, Season 11")).toBeVisible();
  await expect(page.getByRole("heading", { name: "1,875 WP" })).toBeVisible();
  await expect(dots(page)).toHaveCount(3);

  await records(page).tap();
  await seasonPicker(page).selectOption("PRIME TIME (current)");
  await expect(add(page)).toBeVisible();
});
