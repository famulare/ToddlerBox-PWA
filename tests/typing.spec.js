import { test, expect } from "@playwright/test";

const paper = (page) => page.getByRole("textbox", { name: "Page" });
const button = (page, name) => page.getByRole("button", { name, exact: true });

async function open(page) {
  await page.locator("#typing").click();
  await expect(paper(page)).toBeFocused();
}

test("Typing styles new text, undoes edits, and recalls pages offline", async ({
  page,
  context,
}) => {
  await page.goto("/");
  await page.waitForFunction(() => navigator.serviceWorker.controller);
  await context.setOffline(true);
  await open(page);
  await page.keyboard.type("cat ");
  await button(page, "Large").click();
  await button(page, "Bold").click();
  await page.keyboard.type("D");
  await button(page, "Italic").click();
  await page.keyboard.type("F");
  await expect(paper(page)).toHaveJSProperty("textContent", "cat DF");
  await expect(paper(page).locator(".typing-bold")).toHaveCSS(
    "font-size",
    "100px",
  );
  await expect(paper(page).locator(".typing-italic")).toHaveCSS(
    "font-style",
    "italic",
  );
  await button(page, "Undo").click();
  await expect(paper(page)).toHaveJSProperty("textContent", "cat D");

  await expect(page.locator(".typing-recall-preview")).toHaveText("cat D");
  await button(page, "Redo").click();
  await expect(paper(page)).toHaveJSProperty("textContent", "cat DF");
  await button(page, "Undo").click();
  await button(page, "Small").click();
  await button(page, "Plain").click();
  await page.keyboard.press("Enter");
  await page.keyboard.type("dog");
  await page.keyboard.press("Backspace");
  await expect(paper(page)).toHaveJSProperty("textContent", "cat D\ndo");
  await page.keyboard.press("ArrowLeft");
  await page.getByRole("button", { name: "Home", exact: true }).click();
  await expect(page.locator("#launcher")).toBeVisible();
  await page.reload();
  await open(page);
  await page.keyboard.type("X");
  await expect(paper(page)).toHaveJSProperty("textContent", "cat D\ndXo");
  await expect(paper(page).locator(".typing-bold")).toHaveText("D");

  await button(page, "New").click();
  await expect(paper(page)).toHaveJSProperty("textContent", "");
  await expect(page.locator(".typing-recall-preview")).toHaveText("cat D dXo");
  await expect(paper(page)).toBeFocused();
  await page.keyboard.type("new page");
  await button(page, "Recall").click();
  await button(page, "cat D dXo").click();
  await expect(paper(page)).toHaveJSProperty("textContent", "cat D\ndXo");
  await expect(paper(page).locator(".typing-bold")).toHaveCSS(
    "font-size",
    "100px",
  );
  await button(page, "Recall").click();
  await button(page, "new page").click();
  await expect(paper(page)).toHaveJSProperty("textContent", "new page");
});

test("A failed Typing save preserves the current editor on New and Home", async ({
  page,
}) => {
  await page.goto("/");
  await open(page);
  await page.evaluate(() => {
    const original = IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put = function (...args) {
      if (
        this.transaction.db.name === "toddlerbox-typing" &&
        this.name === "pictures"
      ) {
        window.failedWrites = (window.failedWrites || 0) + 1;
        this.transaction.abort();
        return;
      }
      return original.apply(this, args);
    };
    window.restoreWrites = () => {
      IDBObjectStore.prototype.put = original;
    };
  });
  await page.keyboard.type("keep me");
  await button(page, "New").click();
  await expect.poll(() => page.evaluate(() => window.failedWrites)).toBeGreaterThan(0);
  await expect(paper(page)).toHaveJSProperty("textContent", "keep me");
  const beforeHome = await page.evaluate(() => window.failedWrites);
  await page.getByRole("button", { name: "Home", exact: true }).click();
  await expect.poll(() => page.evaluate(() => window.failedWrites)).toBeGreaterThan(beforeHome);
  await expect(paper(page)).toHaveJSProperty("textContent", "keep me");
  await expect(paper(page)).toHaveAttribute("contenteditable", "true");
  await page.evaluate(() => window.restoreWrites());
  await page.getByRole("button", { name: "Home", exact: true }).click();
  await expect(page.locator("#launcher")).toBeVisible();
  await open(page);
  await expect(paper(page)).toHaveJSProperty("textContent", "keep me");
});

test("Concurrent Typing edits keep both offline pages", async ({
  page,
  context,
}) => {
  await page.goto("/");
  await page.waitForFunction(() => navigator.serviceWorker.controller);
  await context.setOffline(true);
  await open(page);
  await page.keyboard.type("shared");
  await page.getByRole("button", { name: "Home", exact: true }).click();
  await expect(page.locator("#launcher")).toBeVisible();
  const second = await context.newPage();
  await second.goto("/");
  await open(page);
  await open(second);
  await page.keyboard.type(" A");
  await second.keyboard.type(" B");
  await page.getByRole("button", { name: "Home", exact: true }).click();
  await expect(page.locator("#launcher")).toBeVisible();
  await second.getByRole("button", { name: "Home", exact: true }).click();
  await expect(second.locator("#launcher")).toBeVisible();

  await open(second);
  await expect(paper(second)).toHaveJSProperty("textContent", "shared B");
  await button(second, "Recall").click();
  await button(second, "shared A").click();
  await expect(paper(second)).toHaveJSProperty("textContent", "shared A");
});

test.describe("Typing on a touch device with a keyboard", () => {
  test.use({ hasTouch: true });

  test("keys edit the page after tapping the menu and recalling a page", async ({ page }) => {
    await page.goto("/");
    await page.locator("#typing").tap();
    await expect(paper(page)).toBeFocused();
    await page.keyboard.type("ac");
    await button(page, "Bold").tap();
    await page.keyboard.press("ArrowLeft");
    await page.keyboard.type("b");
    await expect(paper(page)).toHaveText("abc");
    await button(page, "New").tap();
    await expect(paper(page)).toHaveText("");
    await button(page, "Recall").tap();
    await button(page, "abc").tap();
    await expect(paper(page)).toBeFocused();
    await page.keyboard.press("ArrowRight");
    await page.keyboard.type("!");
    await expect(paper(page)).toHaveText("abc!");
  });
});

test("Typing keeps blank New pages and cursor/font preferences out of the document queue", async ({
  page,
  context,
}) => {
  await page.goto("/");
  await page.waitForFunction(() => navigator.serviceWorker.controller);
  await context.setOffline(true);
  await open(page);
  await page.keyboard.type("saved text");
  await button(page, "Home").click();
  await expect(page.locator("#launcher")).toBeVisible();
  const records = () => page.evaluate(async () => {
    const { documentLibrary } = await import("/library.js");
    return (await documentLibrary.catalog()).filter(record => record.pending).map(({ id, revision, modified, pending }) =>
      ({ id, revision, modified, pending }));
  });
  const saved = await records();
  expect(saved).toHaveLength(1);
  await open(page);
  await page.keyboard.press("ArrowLeft");
  await button(page, "Large").click();
  await button(page, "Bold").click();
  await button(page, "Home").click();
  await expect(page.locator("#launcher")).toBeVisible();
  expect(await records()).toEqual(saved);
  await open(page);
  await expect(button(page, "Large")).toHaveAttribute("aria-pressed", "true");
  await expect(button(page, "Bold")).toHaveAttribute("aria-pressed", "true");
  expect(await page.evaluate(() => getSelection().anchorOffset)).toBe("saved tex".length);
  await button(page, "New").click();
  await expect(paper(page)).toHaveText("");
  await button(page, "Home").click();
  await expect(page.locator("#launcher")).toBeVisible();
  expect(await records()).toEqual(saved);
  await open(page);
  await expect(paper(page)).toHaveText("");
});

test("Typing native block edits ignore the trailing caret placeholder", async ({ page }) => {
  await page.goto("/");
  await open(page);
  await page.keyboard.type("line");
  await page.keyboard.press("Enter");
  await paper(page).evaluate((editor) => {
    const block = document.createElement("div");
    block.textContent = "next";
    editor.insertBefore(block, editor.querySelector("[data-trailing]"));
    editor.dispatchEvent(new InputEvent("input", { bubbles: true, inputType: "insertText" }));
  });
  await expect(paper(page)).toHaveJSProperty("textContent", "line\nnext");
});

test("Caps Lock toggles new letters and keeps typing in the page", async ({ page }) => {
  await page.goto("/");
  await open(page);
  const caps = button(page, "Caps Lock");
  await expect(caps).toHaveText("ABCDEF");
  await page.keyboard.type("a");
  await caps.click();
  await expect(caps).toHaveText("abcdef");
  await expect(caps).toHaveAttribute("aria-pressed", "true");
  await expect(paper(page)).toBeFocused();
  await page.keyboard.type("b2!");
  await page.keyboard.insertText("é");
  await caps.click();
  await expect(caps).toHaveAttribute("aria-pressed", "false");
  await page.keyboard.type("d");
  await expect(paper(page)).toHaveText("aB2!Éd");
  await button(page, "Undo").click();
  await expect(paper(page)).toHaveText("aB2!É");
  await button(page, "Home").click();
  await open(page);
  await expect(paper(page)).toHaveText("aB2!É");
});
