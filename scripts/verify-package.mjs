import {readFile} from "node:fs/promises";
import {unzipSync} from "fflate";
import {verifyAccessibility, verifyCss, verifyInterface, verifySelectors} from "./interface.mjs";
import {verifyLicenses, verifySize} from "./package-quality.mjs";
import {vendor} from "./upstream.mjs";

const bytes = await readFile("dist/zotero-yomitan.xpi");
const files = new Map(Object.entries(unzipSync(bytes)).map(([name, data]) => [name, Buffer.from(data)]));
switch (process.argv[2]) {
  case "css":
    await verifyCss(files);
    break;
  case "selectors":
    verifySelectors(files, {verbose: true});
    break;
  case "accessibility":
    await verifyAccessibility(files);
    break;
  case "interface":
    await verifyInterface(files);
    break;
  case "licenses":
    verifyLicenses(files, vendor);
    break;
  case "bundle":
    verifySize(files);
    break;
  default:
    throw new Error("Expected css, selectors, accessibility, interface, licenses or bundle");
}
