import { expect, test } from "@playwright/test";
import { copy } from "../src/ui/copy";

// Crypto task 9.2: the group flow in the built app (real Key_Store in IndexedDB).
const GROUP = "Shelter Nine";
const g = copy.group;

test("group flow: create, share, send locked, switch mode, reload, leave", async ({
  page,
}) => {
  test.setTimeout(120_000);
  await page.goto("?e2e=1");

  // Skip onboarding, then power on from a real tap.
  await page.getByRole("dialog").getByRole("button", { name: "Skip" }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await page.getByRole("switch", { name: "Power" }).click();
  await expect(page.getByRole("switch", { name: "Power" })).toHaveAttribute(
    "aria-checked",
    "true",
  );

  // No group yet: the open bar.
  const bar = page.getByRole("group", { name: g.bar.group, exact: true });
  await expect(bar).toContainText(g.bar.openTitle);

  // Key -> Lock your messages -> Create group -> Name your group.
  await bar.getByRole("button", { name: g.bar.key }).click();
  await page
    .getByRole("dialog")
    .getByRole("button", { name: g.sheet.createGroup })
    .click();
  const create = page.getByRole("dialog");
  await create.getByRole("textbox", { name: g.create.fieldLabel }).fill(GROUP);
  await create.getByRole("button", { name: g.sheet.createKey }).click();

  // The Share sheet shows the name and four check words.
  const share = page.locator('[data-sheet="key-share"]');
  await expect(share).toBeVisible();
  await expect(share).toContainText(GROUP);
  const words = share.getByRole("img", { name: /^Check words: / });
  await expect(words).toBeVisible();
  await expect(words.locator(".check-word")).toHaveCount(4);
  await share.getByRole("button", { name: g.sheet.done }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);

  // The bar is locked, the switch reads Locked and Transmit is locked to the group.
  const locked = page.getByRole("group", {
    name: g.bar.groupNamed(GROUP),
  });
  await expect(locked).toBeVisible();
  const modeSwitch = page.getByRole("switch", {
    name: g.mode.name(g.mode.locked),
  });
  await expect(modeSwitch).toBeVisible();
  await expect(
    page.getByRole("button", { name: g.transmit.locked(GROUP) }),
  ).toBeVisible();

  // Transmit a locked message: a Sent slip with the Lock_Mark.
  await page.getByRole("textbox", { name: "Message" }).fill("Water at gym");
  const transmit = page.getByRole("button", {
    name: g.transmit.locked(GROUP),
  });
  await expect(transmit).toBeEnabled();
  await transmit.click();
  const sent = page.locator('article.slip[data-kind="sent"]');
  await expect(sent.first()).toContainText(copy.slip.lockedLabel(GROUP), {
    timeout: 60_000,
  });
  await expect(sent.first()).toContainText("Water at gym");

  // Mode_Switch to Open and back.
  await modeSwitch.click();
  const openSwitch = page.getByRole("switch", {
    name: g.mode.name(g.mode.open),
  });
  await expect(openSwitch).toBeVisible();
  await expect(
    page.getByRole("button", { name: g.transmit.open }),
  ).toBeVisible();
  await openSwitch.click();
  await expect(
    page.getByRole("switch", { name: g.mode.name(g.mode.locked) }),
  ).toBeVisible();

  // Reload: the group is restored from IndexedDB.
  await page.reload();
  await expect(
    page.getByRole("group", { name: g.bar.groupNamed(GROUP) }),
  ).toBeVisible();
  await expect(
    page.getByRole("switch", { name: g.mode.name(g.mode.locked) }),
  ).toBeVisible();

  // Leave through the confirm.
  await page
    .getByRole("group", { name: g.bar.groupNamed(GROUP) })
    .getByRole("button", { name: g.bar.share })
    .click();
  const share2 = page.locator('[data-sheet="key-share"]');
  await share2.getByRole("button", { name: g.sheet.leaveLink }).click();
  await expect(share2).toContainText(g.leave.ask(GROUP));
  await share2.getByRole("button", { name: g.sheet.leave }).click();

  await expect(page.getByRole("dialog")).toHaveCount(0);
  const openBar = page.getByRole("group", { name: g.bar.group, exact: true });
  await expect(openBar).toContainText(g.bar.openTitle);
  await expect(openBar).toContainText(g.bar.openStatus);
});
