import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
import {pathToFileURL} from "node:url";
import {resolve} from "node:path";
import {build} from "esbuild";
import {JSDOM} from "jsdom";

const root = ".build/yomitan/test";
const extRoot = ".build/yomitan/ext";
const readCorpus = async (file) => JSON.parse(await readFile(`${root}/data/translator-test-${file}.json`, "utf8"));

const ANKI_TEMPLATE_DATA = {
  marker: "test",
  commonData: {
    dictionaryEntry: {
      type: "term",
      isPrimary: true,
      textProcessorRuleChainCandidates: [[]],
      inflectionRuleChainCandidates: [],
      score: 10,
      frequencyOrder: 0,
      dictionaryIndex: 0,
      dictionaryAlias: "Test Dictionary",
      sourceTermExactMatchCount: 1,
      matchPrimaryReading: false,
      maxOriginalTextLength: 2,
      headwords: [
        {
          index: 0,
          headwordIndex: 0,
          term: "内容",
          reading: "ないよう",
          sources: [
            {
              originalText: "内容",
              transformedText: "内容",
              deinflectedText: "内容",
              matchType: "exact",
              matchSource: "term",
              isPrimary: true,
            },
          ],
          tags: [],
          wordClasses: ["n"],
        },
      ],
      definitions: [
        {
          index: 0,
          headwordIndices: [0],
          dictionary: "Test Dictionary",
          dictionaryIndex: 0,
          dictionaryAlias: "Test Dictionary",
          id: 1,
          score: 10,
          frequencyOrder: 0,
          sequences: [1],
          isPrimary: true,
          tags: [],
          entries: [
            "contents; matter; substance",
            {
              type: "structured-content",
              content: [
                "Reading: ",
                {
                  tag: "ruby",
                  content: ["内", {tag: "rp", content: "("}, {tag: "rt", content: "ない"}, {tag: "rp", content: ")"}],
                },
                {
                  tag: "ruby",
                  content: ["容", {tag: "rp", content: "("}, {tag: "rt", content: "よう"}, {tag: "rp", content: ")"}],
                },
              ],
            },
            {
              type: "structured-content",
              content: [
                {
                  tag: "div",
                  style: {fontWeight: "bold", fontStyle: "italic", textDecorationLine: ["underline", "overline"]},
                  data: {category: "grammar"},
                  content: "Styled glossary note",
                },
                {
                  tag: "ul",
                  content: [
                    {tag: "li", content: "First point"},
                    {tag: "li", content: "Second point"},
                  ],
                },
                {
                  tag: "table",
                  content: [
                    {
                      tag: "thead",
                      content: [
                        {
                          tag: "tr",
                          content: [
                            {tag: "th", content: "Form"},
                            {tag: "th", content: "Note"},
                          ],
                        },
                      ],
                    },
                    {
                      tag: "tbody",
                      content: [
                        {
                          tag: "tr",
                          content: [
                            {tag: "td", content: "内容", style: {textAlign: "center"}},
                            {tag: "td", content: "Noun", colSpan: 1},
                          ],
                        },
                      ],
                    },
                  ],
                },
              ],
            },
          ],
        },
      ],
      pronunciations: [
        {
          index: 0,
          headwordIndex: 0,
          dictionary: "Test Dictionary",
          dictionaryIndex: 0,
          dictionaryAlias: "Test Dictionary",
          pronunciations: [
            {
              type: "pitch-accent",
              positions: 0,
              nasalPositions: [],
              devoicePositions: [],
              tags: [],
            },
            {
              type: "pitch-accent",
              positions: 3,
              nasalPositions: [3],
              devoicePositions: [2],
              tags: [],
            },
          ],
        },
      ],
      frequencies: [
        {
          index: 0,
          headwordIndex: 0,
          dictionary: "Test Dictionary",
          frequencyMode: null,
          dictionaryIndex: 0,
          dictionaryAlias: "Test Dictionary",
          hasReading: false,
          frequency: 42,
          displayValue: null,
          displayValueParsed: false,
        },
        {
          index: 1,
          headwordIndex: 0,
          dictionary: "Test Dictionary",
          frequencyMode: null,
          dictionaryIndex: 0,
          dictionaryAlias: "Test Dictionary",
          hasReading: false,
          frequency: 7,
          displayValue: "seven",
          displayValueParsed: false,
        },
      ],
    },
    resultOutputMode: "group",
    cardFormat: {
      type: "term",
      name: "test",
      deck: "Japanese",
      model: "Basic",
      fields: {},
      icon: "big-circle",
    },
    glossaryLayoutMode: "default",
    compactTags: false,
    context: {
      url: "zotero://select/library/items/ABCD1234",
      documentTitle: "Yomitan EPUB Test",
      query: "内容",
      fullQuery: "内容を読む。",
      sentence: {
        text: "内容を読む。",
        offset: 0,
      },
    },
    media: undefined,
    dictionaryStylesMap: new Map(),
  },
};

const TEMPLATE_RESULT_GUARDS = new Map([
  [
    "default marker {glossary}",
    (out) => /<table[\s>]/i.test(out) && /<ruby[\s>]/i.test(out) && /font-weight/i.test(out),
  ],
  ["default marker {glossary-no-dictionary}", (out) => /<table[\s>]/i.test(out) && /<ruby[\s>]/i.test(out)],
  [
    "default marker {pitch-accents}",
    (out) => out.replace(/<[^>]+>/g, "").includes("ないよう") && out.includes("border-top-style:solid"),
  ],
  ["default marker {pitch-accent-graphs}", (out) => /<svg[\s>]/i.test(out)],
  [
    "default marker {pitch-accent-positions}",
    (out) => {
      const text = out.replace(/<[^>]+>/g, "");
      return text.includes("[0]") && text.includes("[3]");
    },
  ],
  ["default marker {pitch-accent-categories}", (out) => out.includes("heiban") && out.includes("nakadaka")],
  ["default marker {frequencies}", (out) => out.includes("42") && out.includes("seven")],
]);

async function prepareTemplateCorpus() {
  const defaultTemplates = await readFile(`${extRoot}/data/templates/default-anki-field-templates.handlebars`, "utf8");
  const cases = [
    {
      name: "regexMatch 1",
      template: '{{#regexMatch "test" "gu"}}this is a test of regexMatch{{/regexMatch}}',
      marker: "test",
    },
    {
      name: "regexMatch 2",
      template: '{{regexMatch "test" "gu" "this is a test of regexMatch"}}',
      marker: "test",
    },
    {
      name: "regexMatch 3",
      template: '{{#if (regexMatch "test" "gu" "this is a test of regexMatch")}}true{{else}}false{{/if}}',
      marker: "test",
    },
    {
      name: "regexReplace 1",
      template: '{{#regexReplace "test" "TEST" "gu"}}this is a test of regexReplace{{/regexReplace}}',
      marker: "test",
    },
    {
      name: "regexReplace 2",
      template: '{{regexReplace "test" "TEST" "gu" "this is a test of regexReplace"}}',
      marker: "test",
    },
    {
      name: "regexReplace 3",
      template: '{{#if (regexReplace "test" "" "gu" "test")}}true{{else}}false{{/if}}',
      marker: "test",
    },
    ...[
      "expression",
      "reading",
      "furigana",
      "furigana-plain",
      "sentence",
      "document-title",
      "url",
      "glossary",
      "glossary-brief",
      "glossary-no-dictionary",
      "pitch-accents",
      "pitch-accent-graphs",
      "pitch-accent-positions",
      "pitch-accent-categories",
      "frequencies",
    ].map((marker) => ({
      name: `default marker {${marker}}`,
      template: defaultTemplates,
      marker,
    })),
  ];
  return {cases, data: ANKI_TEMPLATE_DATA};
}

export async function prepareCorpus() {
  const {tests, optionsPresets} = await readCorpus("inputs");
  const templateCorpus = await prepareTemplateCorpus();
  const {outputFiles} = await build({
    entryPoints: [root + "/utilities/translator.js"],
    bundle: true,
    write: false,
    format: "iife",
    globalName: "translatorOptions",
    target: "firefox115",
  });
  return (
    outputFiles[0].text +
    "\nconst corpus = " +
    JSON.stringify({tests, optionsPresets}) +
    ";\nconst templateCorpus = " +
    JSON.stringify(templateCorpus) +
    ";"
  );
}

export async function verifyTemplateParity(zoteroResults) {
  const {cases, data} = await prepareTemplateCorpus();
  assert.equal(zoteroResults.length, cases.length, "Template parity result count mismatch");

  const {fetch: upstreamFetch} = await import(pathToFileURL(resolve(root, "mocks/common.js")).href);
  const {AnkiTemplateRenderer} = await import(
    pathToFileURL(resolve(extRoot, "js/templates/anki-template-renderer.js")).href
  );
  const prevFetch = globalThis.fetch;
  const dom = new JSDOM("<!doctype html><html><body></body></html>");
  globalThis.fetch = upstreamFetch;
  try {
    const renderer = new AnkiTemplateRenderer(dom.window.document, dom.window);
    await renderer.prepare();
    for (const [i, item] of cases.entries()) {
      const renderData = {...data, marker: item.marker};
      const expected = renderer.templateRenderer.render(item.template, renderData, "ankiNote").result;
      assert.equal(zoteroResults[i].name, item.name);
      assert.equal(zoteroResults[i].result, expected, `Upstream Anki template parity mismatch for ${item.name}`);
      const guard = TEMPLATE_RESULT_GUARDS.get(item.name);
      if (guard) {
        assert(
          guard(zoteroResults[i].result),
          `Expected rich rendered output for ${item.name}: ${zoteroResults[i].result}`,
        );
      }
    }
  } finally {
    globalThis.fetch = prevFetch;
    dom.window.close();
  }
  console.log(`Verified ${cases.length} upstream Yomitan Anki template parity cases`);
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
