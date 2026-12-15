import {DictionaryWorkerHandler} from "yomitan/js/dictionary/dictionary-worker-handler.js";
import {configure} from "yomitan/lib/zip.js";

// Nested zip.js workers can fail under chrome:// in Zotero; run inflation inside this worker directly.
configure({useWebWorkers: false});

const handler = new DictionaryWorkerHandler();
handler.prepare();
