import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

const { validateWidget } = await import("../scripts/check-widget.mjs");

const WIDGET_DIR = resolve(import.meta.dirname, "../public/widget");
const manifest = JSON.parse(readFileSync(resolve(WIDGET_DIR, "manifest.json"), "utf8"));
const layout = JSON.parse(readFileSync(resolve(WIDGET_DIR, "layout.json"), "utf8"));
const icon = readFileSync(resolve(WIDGET_DIR, "icon.png"));

function pngSize(buffer) {
  return { width: buffer.readUInt32BE(16), height: buffer.readUInt32BE(20) };
}

test("the packaged widget files pass every Even Hub limit", () => {
  const { issues, warnings } = validateWidget({
    manifest,
    layout,
    iconSize: pngSize(icon),
    files: ["manifest.json", "layout.json", manifest.icon],
  });
  assert.deepEqual(issues, []);
  assert.deepEqual(warnings, []);
});

test("both views declare the containers the bindings name", () => {
  const names = (view) =>
    view.textObject.map((container) => container.containerName).sort();
  assert.deepEqual(names(layout.card), ["cardBody", "headline"]);
  assert.deepEqual(names(layout.expanded), ["expandedBody", "headline"]);
  for (const binding of Object.keys(manifest.bindings)) {
    assert.ok(
      [...names(layout.card), ...names(layout.expanded)].includes(binding),
      `binding ${binding} has no container`,
    );
  }
});

test("the card and expanded canvases are the documented sizes", () => {
  for (const [view, width] of [["card", 352], ["expanded", 576]]) {
    for (const container of layout[view].textObject) {
      assert.ok(
        container.xPosition + container.width <= width,
        `${view} container overflows ${width}px`,
      );
      assert.ok(
        container.yPosition + container.height <= 288,
        `${view} container overflows 288px`,
      );
    }
  }
});

test("the manifest declares notifications with a separate endpoint", () => {
  assert.ok(manifest.notify, "notify block missing");
  assert.ok(manifest.notify.interval >= 60);
  assert.notEqual(manifest.notify.endpoint, manifest.data.endpoint);
  assert.equal(manifest.config.pair.required, true);
  assert.equal(manifest.config.pair.source.localStorage, "lensWidgetPair");
  assert.ok(manifest.defaultData.config.pair.length > 0);
});

test("the validator rejects a required config whose defaultData example is empty", () => {
  const broken = JSON.parse(JSON.stringify(manifest));
  broken.defaultData.config.pair = "";
  const { issues } = validateWidget({
    manifest: broken,
    layout,
    iconSize: pngSize(icon),
    files: ["manifest.json", "layout.json", manifest.icon],
  });
  assert.ok(issues.some((issue) => issue.includes("defaultData.config.pair")));
});

test("the validator rejects a manifest without the notify interval", () => {
  const broken = JSON.parse(JSON.stringify(manifest));
  broken.notify.interval = 30;
  const { issues } = validateWidget({
    manifest: broken,
    layout,
    iconSize: pngSize(icon),
    files: ["manifest.json", "layout.json", manifest.icon],
  });
  assert.ok(issues.some((issue) => issue.includes("notify.interval")));
});
