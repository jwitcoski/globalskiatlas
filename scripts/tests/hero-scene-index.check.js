import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "../..");
const sceneRoot = join(root, "clay_scenes");
const index = JSON.parse(readFileSync(join(sceneRoot, "scene-index.json"), "utf8"));
const complete = readdirSync(sceneRoot, { withFileTypes: true })
  .filter((entry) => (
    entry.isDirectory()
    && existsSync(join(sceneRoot, entry.name, "scene-manifest.json"))
  ))
  .filter((entry) => {
    const sceneDir = join(sceneRoot, entry.name);
    const manifest = JSON.parse(readFileSync(join(sceneDir, "scene-manifest.json"), "utf8"));
    const assets = [
      manifest.terrain?.mesh,
      manifest.terrain?.mesh_metadata,
      ...Object.values(manifest.vectors || {}),
    ].filter(Boolean);
    return assets.every((asset) => existsSync(join(sceneDir, asset)));
  })
  .map((entry) => entry.name)
  .sort();

assert.ok(Array.isArray(index.resort_ids), "scene index resort_ids must be an array");
assert.deepEqual([...index.resort_ids].sort(), complete);
console.log("hero-scene-index-check: ok");
