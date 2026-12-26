import { describe, expect, it } from "vitest";
import { createSSRApp } from "vue";
import { renderToString } from "vue/server-renderer";
import SetPointsCard from "@/components/SetPointsCard.vue";

const render = (p) => renderToString(createSSRApp(SetPointsCard, p));

describe("SetPointsCard", () => {
  it("starts on the saved badge, so only the first number has to be typed", async () => {
    const html = await render({ fans: true, total: 76050 });
    expect(html).toMatch(/<option(?=[^>]* selected)[^>]*>Silver 1</);
    expect(html).toContain('placeholder="4050"');
    expect(html).toContain("/ 18,000");
    expect(html.match(/type="number"/g)).toHaveLength(1);
  });

  it("offers unranked and every badge up to Emerald 1", async () => {
    const html = await render({ fans: true });
    expect(html.match(/<option/g)).toHaveLength(25);
    expect(html).toMatch(/<option(?=[^>]* selected)[^>]*>Unranked</);
    expect(html).toContain("/ 2,000");
  });

  it("asks for the total when the season has no fans", async () => {
    const html = await render({ fans: false, total: 500 });
    expect(html).toContain('placeholder="points"');
    expect(html).not.toContain("Your current badge");
  });
});
