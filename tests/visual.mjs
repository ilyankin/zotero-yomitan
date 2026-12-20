import assert from "node:assert/strict";
import {mkdir, readFile, writeFile} from "node:fs/promises";
import {join} from "node:path";
import {PNG} from "pngjs";
import pixelmatch from "pixelmatch";

export async function compareScreenshots(version, directory) {
  const baseline = join("tests/visual", process.platform + "-" + version);
  const failures = [];
  for (const name of ["popup-structured", "settings"]) {
    const actual = PNG.sync.read(await readFile(join(directory, name + ".png")));
    const expected = PNG.sync.read(await readFile(join(baseline, name + ".png")));
    const {width, height} = expected;
    assert.equal(actual.width, width, name + " width");
    assert.equal(actual.height, height, name + " height");
    const diff = new PNG({width, height});
    const changed = pixelmatch(expected.data, actual.data, diff.data, width, height, {threshold: 0.1});
    console.log(`${name}: ${changed} changed pixels`);
    if (changed > width * height * 0.001) {
      const out = join("dist/visual", name);
      await mkdir(out, {recursive: true});
      for (const [kind, image] of Object.entries({actual, expected, diff}))
        await writeFile(join(out, kind + ".png"), PNG.sync.write(image));
      failures.push(out);
    }
  }
  assert.equal(failures.length, 0, "Visual changes: " + failures.join(", "));
}
