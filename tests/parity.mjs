import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
import {build} from "esbuild";

const root = ".build/yomitan/test";
const readCorpus = async (file) => JSON.parse(await readFile(`${root}/data/translator-test-${file}.json`, "utf8"));

export async function prepareCorpus() {
  const {tests, optionsPresets} = await readCorpus("inputs");
  const {outputFiles} = await build({
    entryPoints: [root + "/utilities/translator.js"],
    bundle: true,
    write: false,
    format: "iife",
    globalName: "translatorOptions",
    target: "firefox115",
  });
  return outputFiles[0].text + "\nconst corpus = " + JSON.stringify({tests, optionsPresets}) + ";";
}

export async function verifyParity(results) {
  // Upstream renames the same fixture during import. Our UI imports its original title.
  const expected = JSON.parse(JSON.stringify(await readCorpus("results")), (_, value) =>
    value === "Test Dictionary 2" ? "Test Dictionary" : value,
  );
  // The mock media loader reports 100x100 for every image. Gecko reads the GIF header.
  const gif = await readFile(root + "/data/dictionaries/valid-dictionary1/image.gif");
  assert(expected.length > 0);
  let idOffset;
  assert.equal(results.length, expected.length);
  for (const [i, result] of results.entries()) {
    for (const [j, entry] of expected[i].dictionaryEntries.entries()) {
      if (entry.type !== "term") continue;
      for (const [k, definition] of entry.definitions.entries()) {
        // Auto-increment starts at a different key on Gecko. Require one constant offset across all lookups.
        const id = result.dictionaryEntries[j]?.definitions[k]?.id;
        assert(Number.isSafeInteger(id), "Missing definition ID for " + result.name);
        idOffset ??= id - definition.id;
        definition.id += idOffset;
        for (const item of definition.entries) {
          if (item.type === "image" && item.path === "image.gif") {
            item.width = gif.readUInt16LE(6);
            item.height = gif.readUInt16LE(8);
          }
        }
      }
    }
    assert.deepEqual(result, expected[i], `Upstream case ${i}: ${expected[i].name}`);
  }
  console.log(`Verified ${expected.length} upstream Yomitan translator cases`);
}
