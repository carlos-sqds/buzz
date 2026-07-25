import { Buffer } from "node:buffer";
import { expect, test } from "@playwright/test";

import { installMockBridge } from "../helpers/bridge";

type CommandLogEntry = { command: string; payload: unknown };

const GENERAL_CHANNEL_ID = "9a1657ac-f7aa-5db0-b632-d8bbeb6dfb50";
const DOC_SHA256 = "d".repeat(64);
const DOC_URL = `https://mock.relay/media/${DOC_SHA256}.bin`;
const DOC_FILENAME = "forge-notes.md";
const DOC_CONTENT = `# Forge notes

- Rendered **inside Buzz**.
- Keeps download as a fallback.`;
const ERROR_COPY = "Couldn't load preview. Download the file instead.";

async function readCommandLog(page: import("@playwright/test").Page) {
  return page.evaluate(
    () =>
      (
        window as Window & {
          __BUZZ_E2E_COMMAND_LOG__?: CommandLogEntry[];
        }
      ).__BUZZ_E2E_COMMAND_LOG__ ?? [],
  );
}

async function invokeMockCommand(
  page: import("@playwright/test").Page,
  command: string,
  payload: Record<string, unknown>,
) {
  await page.waitForFunction(
    () =>
      typeof (
        window as Window & {
          __BUZZ_E2E_INVOKE_MOCK_COMMAND__?: unknown;
        }
      ).__BUZZ_E2E_INVOKE_MOCK_COMMAND__ === "function",
    null,
    { timeout: 5_000 },
  );
  return page.evaluate(
    async ({ command: cmd, payload: request }) => {
      const invoke = (
        window as Window & {
          __BUZZ_E2E_INVOKE_MOCK_COMMAND__: (
            command: string,
            payload: Record<string, unknown>,
          ) => Promise<unknown>;
        }
      ).__BUZZ_E2E_INVOKE_MOCK_COMMAND__;
      return invoke(cmd, request);
    },
    { command, payload },
  );
}

async function seedAndOpenGeneralWithMarkdownFile(
  page: import("@playwright/test").Page,
  opts: {
    body?: Buffer | string;
    content?: string;
    filename?: string;
    size?: number;
  } = {},
) {
  const content = opts.content ?? DOC_CONTENT;
  const body = opts.body ?? content;
  const filename = opts.filename ?? DOC_FILENAME;
  const size =
    opts.size ??
    (typeof body === "string"
      ? new TextEncoder().encode(body).byteLength
      : body.byteLength);

  await page.route(DOC_URL, async (route) => {
    await route.fulfill({
      body,
      contentType: "application/octet-stream",
      status: 200,
    });
  });

  await installMockBridge(page);
  await page.goto("/");

  await invokeMockCommand(page, "send_channel_message", {
    channelId: GENERAL_CHANNEL_ID,
    content: `[${filename}](${DOC_URL})`,
    mediaTags: [
      [
        "imeta",
        `url ${DOC_URL}`,
        "m application/octet-stream",
        `x ${DOC_SHA256}`,
        `size ${size}`,
        `filename ${filename}`,
      ],
    ],
  });

  await page.getByTestId("channel-general").click();
}

test("octet-stream markdown attachment opens an in-app preview", async ({
  page,
}) => {
  await seedAndOpenGeneralWithMarkdownFile(page);

  const card = page.getByTestId("file-card").last();
  await expect(card).toBeVisible({ timeout: 5_000 });
  await expect(card).toHaveAttribute("data-preview-kind", "markdown");
  await expect(card).toContainText(DOC_FILENAME);
  await expect(card.getByTestId("file-card-trigger")).toHaveAccessibleName(
    `Preview ${DOC_FILENAME}`,
  );
  await expect(card.getByTestId("file-card-download")).toBeVisible();
  await expect(card.getByTestId("file-card-preview")).toHaveText("Preview");

  await card.getByTestId("file-card-trigger").click();

  const dialog = page.getByTestId("markdown-file-preview-dialog");
  await expect(dialog).toBeVisible({ timeout: 5_000 });
  await expect(
    dialog.getByRole("heading", { name: DOC_FILENAME }),
  ).toBeVisible();
  await expect(
    dialog.getByRole("heading", { name: "Forge notes" }),
  ).toBeVisible();
  await expect(dialog).toContainText("Rendered inside Buzz");

  const log = await readCommandLog(page);
  expect(
    log.filter((entry) => entry.command === "fetch_media_bytes").length,
  ).toBeGreaterThanOrEqual(1);
  expect(log.filter((entry) => entry.command === "download_file").length).toBe(
    0,
  );
});

test("oversize markdown attachment skips fetch and keeps download available", async ({
  page,
}) => {
  await seedAndOpenGeneralWithMarkdownFile(page, {
    size: 256 * 1024 + 1,
  });

  const card = page.getByTestId("file-card").last();
  await expect(card).toBeVisible({ timeout: 5_000 });
  await card.getByTestId("file-card-preview").click();

  const dialog = page.getByTestId("markdown-file-preview-dialog");
  await expect(
    dialog.getByTestId("markdown-file-preview-oversize"),
  ).toBeVisible({
    timeout: 5_000,
  });
  await expect(
    dialog.getByTestId("markdown-file-preview-download"),
  ).toBeVisible();

  let log = await readCommandLog(page);
  expect(
    log.filter((entry) => entry.command === "fetch_media_bytes").length,
  ).toBe(0);

  await dialog.getByTestId("markdown-file-preview-download").click();

  log = await readCommandLog(page);
  expect(
    log.filter((entry) => entry.command === "download_file").length,
  ).toBeGreaterThanOrEqual(1);
});

test("preview errors use friendly fallback copy", async ({ page }) => {
  await seedAndOpenGeneralWithMarkdownFile(page, {
    body: Buffer.from([0xff]),
    size: 1,
  });

  const card = page.getByTestId("file-card").last();
  await expect(card).toBeVisible({ timeout: 5_000 });
  await card.getByTestId("file-card-preview").click();

  const dialog = page.getByTestId("markdown-file-preview-dialog");
  await expect(dialog.getByTestId("markdown-file-preview-error")).toHaveText(
    ERROR_COPY,
  );
  await expect(dialog).not.toContainText("TextDecoder");
});

test("preview dialog stays inside a narrow desktop viewport", async ({
  page,
}) => {
  await seedAndOpenGeneralWithMarkdownFile(page, {
    content: `# ${"Very long heading ".repeat(8)}

| ${"Very long column ".repeat(6)} | Another column |
| --- | --- |
| ${"Very long cell ".repeat(10)} | value |

\`\`\`ts
${"const veryLongIdentifierName = 'value'; ".repeat(8)}
\`\`\`
`,
    filename: `very-long-${"markdown-".repeat(10)}notes.md`,
  });
  await page.setViewportSize({ height: 780, width: 420 });

  const card = page.getByTestId("file-card").last();
  await expect(card).toBeVisible({ timeout: 5_000 });
  await card.getByTestId("file-card-preview").click();

  const dialog = page.getByTestId("markdown-file-preview-dialog");
  await expect(dialog).toBeVisible({ timeout: 5_000 });

  const metrics = await dialog.evaluate((el) => {
    const rect = el.getBoundingClientRect();
    return {
      clientWidth: el.clientWidth,
      left: rect.left,
      right: rect.right,
      viewportWidth: window.innerWidth,
    };
  });

  expect(metrics.left).toBeGreaterThanOrEqual(0);
  expect(metrics.right).toBeLessThanOrEqual(metrics.viewportWidth);
  expect(metrics.clientWidth).toBeLessThanOrEqual(metrics.viewportWidth);
});
