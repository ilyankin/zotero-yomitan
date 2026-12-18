import {readFileSync} from "node:fs";
import {verifyAddon} from "./verification.mjs";

verifyAddon((file) => readFileSync("addon/" + file, "utf8"), process.argv.includes("--release"));
console.log("Verified manifest, Fluent translations and preference pane");
