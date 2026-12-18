import {checkout, reviewedFiles, compareLatest} from "./upstream.mjs";
await checkout();
await reviewedFiles();
if (process.argv.includes("--latest")) await compareLatest();
