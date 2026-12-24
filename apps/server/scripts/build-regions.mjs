#!/usr/bin/env node

/**
 * Rebuilds data/regions/boundaries.geojson from the published HDX COD-AB
 * derivative. Run it only to change the source version; the output is committed.
 *
 *   node scripts/build-regions.mjs
 */

import { createHash } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { gunzipSync } from "node:zlib";

const SOURCE = {
  url: "https://registry.npmjs.org/@nusawilayah/geo-data/-/geo-data-2025.2.0.tgz",
  integrity: "sha512-gHQUCUU8SWj2t6yoWWZjvoqWDWGU92fPC5muU3wOyQcmThXdIS4kswakuHHRzf+wjFIJPnTHr8R/q6EUrol0GA=="
};
const dataDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../data/regions");

/** The regular files of a tar archive, by path. */
function* tarEntries(archive) {
  for (let offset = 0; offset + 512 <= archive.length; ) {
    const field = (start, length) => archive.toString("utf8", offset + start, offset + start + length).replace(/\0.*$/s, "");
    const name = field(0, 100);
    if (!name) return;
    const size = parseInt(field(124, 12), 8);
    const prefix = field(345, 155);
    yield [prefix ? `${prefix}/${name}` : name, archive.subarray(offset + 512, offset + 512 + size)];
    offset += 512 + Math.ceil(size / 512) * 512;
  }
}

const response = await fetch(SOURCE.url);
if (!response.ok) throw new Error(`${SOURCE.url}: HTTP ${response.status}`);
const tarball = Buffer.from(await response.arrayBuffer());
const integrity = `sha512-${createHash("sha512").update(tarball).digest("base64")}`;
if (integrity !== SOURCE.integrity) throw new Error(`Unexpected source content: ${integrity}`);

const geometryByKemendagri = new Map();
for (const [name, content] of tarEntries(gunzipSync(tarball))) {
  if (!/\/dist\/kabupaten\/\d+\.geojson$/.test(name)) continue;
  for (const feature of JSON.parse(content.toString("utf8")).features) {
    geometryByKemendagri.set(feature.properties.kode, feature.geometry);
  }
}

const [, ...rows] = (await readFile(path.join(dataDir, "codes.csv"), "utf8")).trim().split("\n");
const features = [];
for (const row of rows) {
  const [bps, , kemendagri] = row.split(",");
  if (bps.length !== 4) continue; // Province outlines are the union of their kabupaten/kota.
  const geometry = geometryByKemendagri.get(kemendagri);
  if (!geometry) throw new Error(`No boundary for ${row}`);
  geometryByKemendagri.delete(kemendagri);
  features.push(JSON.stringify({ type: "Feature", id: bps, properties: {}, geometry }));
}
if (geometryByKemendagri.size > 0) throw new Error(`Unused boundaries: ${[...geometryByKemendagri.keys()]}`);

await writeFile(
  path.join(dataDir, "boundaries.geojson"),
  `{"type":"FeatureCollection","features":[\n${features.join(",\n")}\n]}\n`
);
console.log(`Wrote ${features.length} boundaries`);
