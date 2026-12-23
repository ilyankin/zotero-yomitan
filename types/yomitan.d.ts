declare module "yomitan/js/application.js" {
  import type {API} from "yomitan/js/comm/api.js";
  import type {HybridCrossFrame} from "./runtime.js";

  export class Application {
    readonly api: API;
    readonly crossFrame: HybridCrossFrame;
    constructor(api: API, crossFrame: HybridCrossFrame);
    prepare(): void;
    ready(): void;
    on(eventName: string, callback: (...args: unknown[]) => unknown): void;
    off(eventName: string, callback: (...args: unknown[]) => unknown): void;
  }
}

declare module "yomitan/js/comm/api.js" {
  import type {WebExtension} from "yomitan/js/extension/web-extension.js";
  import type {OptionsContext, YomitanProfileOptions} from "./runtime.js";

  export interface MediaDrawRequest {
    path: string;
    dictionary: string;
    canvas?: HTMLCanvasElement | null;
  }

  export interface MediaResult {
    content: string;
    mediaType: string;
  }

  export class API {
    constructor(webExtension: WebExtension, tabId?: number | null, frameId?: number | null);
    drawMedia: (requests: MediaDrawRequest[]) => void;
    connectToDatabaseWorker: () => void;
    getMedia(requests: Array<{path: string; dictionary: string}>): Promise<Array<MediaResult | null>>;
    getDictionaryInfo(): Promise<Array<Record<string, unknown>>>;
    getAnkiConnectVersion(): Promise<number | null>;
    getEnvironmentInfo(): Promise<{browser: string; platform: {os: string; arch: string}}>;
    optionsGet(optionsContext: OptionsContext): Promise<YomitanProfileOptions>;
    optionsGetFull(): Promise<{
      profiles: Array<{name: string; options: YomitanProfileOptions; conditionGroups: unknown[]}>;
      profileCurrent: number;
      version?: number;
    }>;
    commandExec(command: string, params?: Record<string, unknown>): Promise<unknown>;
    modifySettings(modifications: Array<Record<string, unknown>>, source: string): Promise<unknown[]>;
    termsFind(
      text: string,
      details: Record<string, unknown>,
      optionsContext: OptionsContext,
    ): Promise<{dictionaryEntries: unknown[]; originalTextLength: number}>;
    kanjiFind(text: string, optionsContext: OptionsContext): Promise<unknown[]>;
  }
}

declare module "yomitan/js/data/array-buffer-util.js" {
  export function base64ToArrayBuffer(content: string): ArrayBuffer;
}

declare module "yomitan/js/extension/web-extension.js" {
  export class WebExtension {
    constructor();
  }
}

declare module "yomitan/js/background/backend.js" {
  import type {WebExtension} from "yomitan/js/extension/web-extension.js";
  import type {YomitanBackendLike} from "./runtime.js";

  export class Backend implements YomitanBackendLike {
    constructor(webExtension: WebExtension);
    prepare(): Promise<void>;
  }
}

declare module "yomitan/js/dictionary/dictionary-worker-handler.js" {
  export class DictionaryWorkerHandler {
    constructor();
    prepare(): void;
  }
}

declare module "yomitan/lib/zip.js" {
  export function configure(options: {useWebWorkers?: boolean}): void;
}

declare module "yomitan/js/templates/anki-template-renderer.js" {
  export class AnkiTemplateRenderer {
    readonly templateRenderer: unknown;
    constructor(document: Document, window: Window);
    prepare(): Promise<void>;
  }
}

declare module "yomitan/js/templates/template-renderer-frame-api.js" {
  export class TemplateRendererFrameApi {
    constructor(templateRenderer: unknown);
    prepare(): void;
  }
}

declare module "yomitan/js/dom/document-focus-controller.js" {
  export class DocumentFocusController {
    constructor(autofocusElementSelector?: string | null);
    prepare(): void;
    focusElement(): void;
  }
}

declare module "yomitan/js/dom/query-selector.js" {
  export function querySelectorNotNull<T extends Element = HTMLElement>(parent: ParentNode, selector: string): T;
}

declare module "yomitan/js/input/hotkey-handler.js" {
  import type {HybridCrossFrame} from "./runtime.js";

  export class HotkeyHandler {
    constructor();
    prepare(crossFrame: HybridCrossFrame): void;
  }
}

declare module "yomitan/js/display/display.js" {
  import type {Application} from "yomitan/js/application.js";
  import type {DocumentFocusController} from "yomitan/js/dom/document-focus-controller.js";
  import type {HotkeyHandler} from "yomitan/js/input/hotkey-handler.js";
  import type {OptionsContext, PopupContentDetails, YomitanProfileOptions} from "./runtime.js";

  export class Display {
    _dictionaryInfo: Array<Record<string, unknown>>;
    constructor(
      application: Application,
      pageType: string,
      documentFocusController: DocumentFocusController,
      hotkeyHandler: HotkeyHandler,
    );
    prepare(): Promise<void>;
    setFontOptions(fontFamily: string, fontSize: number, lineHeight: string): void;
    initializeState(): void;
    updateOptions(): Promise<void>;
    getOptions(): YomitanProfileOptions | null;
    setOptionsContext(optionsContext: OptionsContext): Promise<void>;
    setContent(details: PopupContentDetails): void;
    _setContentScale(scale: number): void;
    _copyText?(text: string): void;
    _onMessageConfigure(details: Record<string, unknown>): Promise<void>;
    _onMessageVisibilityChanged(details: {value: boolean}): void;
  }
}

declare module "yomitan/js/display/display-audio.js" {
  import type {Display} from "yomitan/js/display/display.js";

  export class DisplayAudio {
    constructor(display: Display);
    prepare(): void;
  }
}

declare module "yomitan/js/display/display-anki.js" {
  import type {Display} from "yomitan/js/display/display.js";
  import type {DisplayAudio} from "yomitan/js/display/display-audio.js";

  export class DisplayAnki {
    constructor(display: Display, displayAudio: DisplayAudio);
    prepare(): void;
  }
}

declare module "yomitan/js/display/display-profile-selection.js" {
  import type {Display} from "yomitan/js/display/display.js";

  export class DisplayProfileSelection {
    constructor(display: Display);
    prepare(): Promise<void>;
  }
}

declare module "yomitan/js/display/display-resizer.js" {
  import type {Display} from "yomitan/js/display/display.js";

  export class DisplayResizer {
    constructor(display: Display);
    prepare(): void;
  }
}

declare module "yomitan/js/dom/text-source-range.js" {
  export interface TextSourceLike {
    text(): string;
    getRects(): DOMRect[];
    getWritingMode?(): string;
  }

  export class TextSourceRange implements TextSourceLike {
    static create(range: Range): TextSourceRange;
    text(): string;
    getRects(): DOMRect[];
    getWritingMode?(): string;
  }
}

declare module "yomitan/js/dom/text-source-generator.js" {
  import type {TextSourceLike} from "yomitan/js/dom/text-source-range.js";
  import type {SentenceInfo} from "./runtime.js";

  export class TextSourceGenerator {
    constructor();
    extractSentence(
      source: TextSourceLike,
      layoutAwareScan: boolean,
      extent: number,
      terminateAtNewlines: boolean,
      terminatorMap: unknown,
      forwardQuoteMap: unknown,
      backwardQuoteMap: unknown,
    ): SentenceInfo;
  }
}

declare module "yomitan/js/language/text-scanner.js" {
  import type {API} from "yomitan/js/comm/api.js";
  import type {TextSourceGenerator} from "yomitan/js/dom/text-source-generator.js";
  import type {TextSourceLike} from "yomitan/js/dom/text-source-range.js";
  import type {LookupContext, OptionsContext, SentenceInfo} from "./runtime.js";

  export interface TextScannerSearchSuccessEvent {
    type: string;
    dictionaryEntries: unknown[];
    sentence: SentenceInfo | null;
    textSource: TextSourceLike;
    optionsContext: OptionsContext | null;
    detail: {documentTitle?: string} | null;
    pageTheme?: string;
  }

  export interface TextScannerSearchErrorEvent {
    error: unknown;
  }

  export class TextScanner {
    language: string;
    _layoutAwareScan?: boolean;
    _sentenceScanExtent?: number;
    _sentenceTerminateAtNewlines?: boolean;
    _sentenceTerminatorMap?: unknown;
    _sentenceForwardQuoteMap?: unknown;
    _sentenceBackwardQuoteMap?: unknown;
    constructor(details: {
      api: API;
      node: Window | Document | Element;
      getSearchContext: () => LookupContext;
      searchTerms: boolean;
      searchKanji: boolean;
      textSourceGenerator: TextSourceGenerator;
      browser: string;
    });
    prepare(): void;
    setOptions(options: Record<string, unknown>): void;
    setEnabled(enabled: boolean): void;
    clearSelection(): void;
    _scanTimerClear?(): void;
    on(eventName: "searchSuccess", callback: (event: TextScannerSearchSuccessEvent) => void): void;
    on(eventName: "searchError", callback: (event: TextScannerSearchErrorEvent) => void): void;
    on(
      eventName: "searchEmpty",
      callback: (event: {inputInfo: {modifiers: string[]; modifierKeys: string[]; pointerType: string}}) => void,
    ): void;
    on(eventName: "clear", callback: () => void): void;
  }
}

declare module "yomitan/js/pages/common/extension-content-controller.js" {
  export class ExtensionContentController {
    constructor();
    prepare(): void;
  }
}

declare module "yomitan/js/pages/settings/status-footer.js" {
  export class StatusFooter {
    constructor(node: Element);
    prepare(): void;
  }
}

declare module "yomitan/js/pages/settings/modal-controller.js" {
  export class ModalController {
    constructor(templates: string[]);
    prepare(): Promise<void>;
    getModal(name: string): {setVisible(visible: boolean): void; isVisible(): boolean} | null;
  }
}

declare module "yomitan/js/app/theme-controller.js" {
  export class ThemeController {
    theme: string;
    siteOverride: boolean;
    constructor(element: HTMLElement);
    prepare(): void;
    updateTheme(): void;
  }
}

declare module "yomitan/js/input/hotkey-util.js" {
  export class HotkeyUtil {
    os: string;
    constructor();
    getModifierDisplayValue(value: string): string;
  }
}

declare module "yomitan/js/input/hotkey-help-controller.js" {
  import type {API} from "yomitan/js/comm/api.js";
  import type {YomitanProfileOptions} from "./runtime.js";

  export class HotkeyHelpController {
    constructor();
    prepare(api: API): Promise<void>;
    setOptions(options: YomitanProfileOptions): void;
    setupNode(node: HTMLElement): void;
  }
}

declare module "yomitan/js/pages/settings/settings-controller.js" {
  import type {Application} from "yomitan/js/application.js";

  export class SettingsController {
    constructor(application: Application);
    prepare(): Promise<void>;
  }
}

declare module "yomitan/js/pages/settings/settings-display-controller.js" {
  import type {ModalController} from "yomitan/js/pages/settings/modal-controller.js";
  import type {SettingsController} from "yomitan/js/pages/settings/settings-controller.js";

  export class SettingsDisplayController {
    constructor(settingsController: SettingsController, modalController: ModalController);
    prepare(): Promise<void>;
  }
}

declare module "yomitan/js/pages/settings/dictionary-controller.js" {
  import type {ModalController} from "yomitan/js/pages/settings/modal-controller.js";
  import type {SettingsController} from "yomitan/js/pages/settings/settings-controller.js";
  import type {StatusFooter} from "yomitan/js/pages/settings/status-footer.js";

  export class DictionaryController {
    constructor(settingsController: SettingsController, modalController: ModalController, statusFooter: StatusFooter);
    prepare(): Promise<void>;
  }
}

declare module "yomitan/js/pages/settings/dictionary-import-controller.js" {
  import type {ModalController} from "yomitan/js/pages/settings/modal-controller.js";
  import type {SettingsController} from "yomitan/js/pages/settings/settings-controller.js";
  import type {StatusFooter} from "yomitan/js/pages/settings/status-footer.js";

  export class DictionaryImportController {
    constructor(settingsController: SettingsController, modalController: ModalController, statusFooter: StatusFooter);
    prepare(): void;
  }
}

declare module "yomitan/js/pages/settings/generic-setting-controller.js" {
  import type {SettingsController} from "yomitan/js/pages/settings/settings-controller.js";

  export class GenericSettingController {
    constructor(settingsController: SettingsController);
    prepare(): Promise<void>;
    refresh(): Promise<void>;
  }
}

declare module "yomitan/js/pages/settings/audio-controller.js" {
  import type {ModalController} from "yomitan/js/pages/settings/modal-controller.js";
  import type {SettingsController} from "yomitan/js/pages/settings/settings-controller.js";

  export class AudioController {
    constructor(settingsController: SettingsController, modalController: ModalController);
    prepare(): Promise<void>;
  }
}

declare module "yomitan/js/pages/settings/profile-controller.js" {
  import type {ModalController} from "yomitan/js/pages/settings/modal-controller.js";
  import type {SettingsController} from "yomitan/js/pages/settings/settings-controller.js";

  export class ProfileController {
    constructor(settingsController: SettingsController, modalController: ModalController);
    prepare(): Promise<void>;
  }
}

declare module "yomitan/js/pages/settings/backup-controller.js" {
  import type {ModalController} from "yomitan/js/pages/settings/modal-controller.js";
  import type {SettingsController} from "yomitan/js/pages/settings/settings-controller.js";

  export class BackupController {
    constructor(settingsController: SettingsController, modalController: ModalController | null);
    prepare(): Promise<void>;
  }
}

declare module "yomitan/js/pages/settings/anki-controller.js" {
  import type {Application} from "yomitan/js/application.js";
  import type {ModalController} from "yomitan/js/pages/settings/modal-controller.js";
  import type {SettingsController} from "yomitan/js/pages/settings/settings-controller.js";

  export class AnkiController {
    constructor(settingsController: SettingsController, application: Application, modalController: ModalController);
    prepare(): Promise<void>;
  }
}

declare module "yomitan/js/pages/settings/anki-deck-generator-controller.js" {
  import type {Application} from "yomitan/js/application.js";
  import type {AnkiController} from "yomitan/js/pages/settings/anki-controller.js";
  import type {ModalController} from "yomitan/js/pages/settings/modal-controller.js";
  import type {SettingsController} from "yomitan/js/pages/settings/settings-controller.js";

  export class AnkiDeckGeneratorController {
    constructor(
      application: Application,
      settingsController: SettingsController,
      modalController: ModalController,
      ankiController: AnkiController,
    );
    prepare(): Promise<void>;
  }
}

declare module "yomitan/js/pages/settings/anki-templates-controller.js" {
  import type {Application} from "yomitan/js/application.js";
  import type {AnkiController} from "yomitan/js/pages/settings/anki-controller.js";
  import type {ModalController} from "yomitan/js/pages/settings/modal-controller.js";
  import type {SettingsController} from "yomitan/js/pages/settings/settings-controller.js";

  export class AnkiTemplatesController {
    constructor(
      application: Application,
      settingsController: SettingsController,
      modalController: ModalController,
      ankiController: AnkiController,
    );
    prepare(): Promise<void>;
  }
}

declare module "yomitan/js/pages/settings/scan-inputs-controller.js" {
  import type {SettingsController} from "yomitan/js/pages/settings/settings-controller.js";

  export class ScanInputsController {
    constructor(settingsController: SettingsController);
    prepare(): Promise<void>;
  }
}

declare module "yomitan/js/pages/settings/scan-inputs-simple-controller.js" {
  import type {SettingsController} from "yomitan/js/pages/settings/settings-controller.js";

  export class ScanInputsSimpleController {
    constructor(settingsController: SettingsController);
    prepare(): Promise<void>;
  }
}

declare module "yomitan/js/pages/settings/secondary-search-dictionary-controller.js" {
  import type {SettingsController} from "yomitan/js/pages/settings/settings-controller.js";

  export class SecondarySearchDictionaryController {
    constructor(settingsController: SettingsController);
    prepare(): Promise<void>;
  }
}

declare module "yomitan/js/pages/settings/languages-controller.js" {
  import type {SettingsController} from "yomitan/js/pages/settings/settings-controller.js";

  export class LanguagesController {
    constructor(settingsController: SettingsController);
    prepare(): Promise<void>;
  }
}

declare module "yomitan/js/pages/settings/translation-text-replacements-controller.js" {
  import type {SettingsController} from "yomitan/js/pages/settings/settings-controller.js";

  export class TranslationTextReplacementsController {
    constructor(settingsController: SettingsController);
    prepare(): Promise<void>;
  }
}

declare module "yomitan/js/pages/settings/sentence-termination-characters-controller.js" {
  import type {SettingsController} from "yomitan/js/pages/settings/settings-controller.js";

  export class SentenceTerminationCharactersController {
    constructor(settingsController: SettingsController);
    prepare(): Promise<void>;
  }
}

declare module "yomitan/js/pages/settings/keyboard-shortcuts-controller.js" {
  import type {SettingsController} from "yomitan/js/pages/settings/settings-controller.js";

  export class KeyboardShortcutController {
    constructor(settingsController: SettingsController);
    prepare(): Promise<void>;
  }
}

declare module "yomitan/js/pages/settings/collapsible-dictionary-controller.js" {
  import type {SettingsController} from "yomitan/js/pages/settings/settings-controller.js";

  export class CollapsibleDictionaryController {
    constructor(settingsController: SettingsController);
    prepare(): Promise<void>;
  }
}

declare module "yomitan/js/pages/settings/sort-frequency-dictionary-controller.js" {
  import type {SettingsController} from "yomitan/js/pages/settings/settings-controller.js";

  export class SortFrequencyDictionaryController {
    constructor(settingsController: SettingsController);
    prepare(): Promise<void>;
  }
}

declare module "yomitan/js/pages/settings/recommended-settings-controller.js" {
  import type {SettingsController} from "yomitan/js/pages/settings/settings-controller.js";

  export class RecommendedSettingsController {
    constructor(settingsController: SettingsController);
    prepare(): Promise<void>;
  }
}

declare module "yomitan/js/app/popup-factory.js" {
  import type {Application} from "yomitan/js/application.js";

  export class PopupFactory {
    constructor(application: Application);
    prepare(): void;
  }
}

declare module "yomitan/js/pages/settings/popup-preview-controller.js" {
  import type {SettingsController} from "yomitan/js/pages/settings/settings-controller.js";

  export class PopupPreviewController {
    constructor(settingsController: SettingsController);
    prepare(): void;
  }
}

declare module "yomitan/js/pages/settings/popup-preview-frame.js" {
  import type {Application} from "yomitan/js/application.js";
  import type {PopupFactory} from "yomitan/js/app/popup-factory.js";
  import type {HotkeyHandler} from "yomitan/js/input/hotkey-handler.js";

  export class PopupPreviewFrame {
    constructor(application: Application, popupFactory: PopupFactory, hotkeyHandler: HotkeyHandler);
    prepare(): Promise<void>;
  }
}

declare module "yomitan/js/display/search-persistent-state-controller.js" {
  export class SearchPersistentStateController {
    constructor();
    prepare(): void;
  }
}

declare module "yomitan/js/display/search-action-popup-controller.js" {
  import type {SearchPersistentStateController} from "yomitan/js/display/search-persistent-state-controller.js";

  export class SearchActionPopupController {
    constructor(searchPersistentStateController: SearchPersistentStateController);
    prepare(): void;
  }
}

declare module "yomitan/js/display/search-display-controller.js" {
  import type {Display} from "yomitan/js/display/display.js";
  import type {DisplayAudio} from "yomitan/js/display/display-audio.js";
  import type {SearchPersistentStateController} from "yomitan/js/display/search-persistent-state-controller.js";

  export class SearchDisplayController {
    constructor(
      display: Display,
      displayAudio: DisplayAudio,
      searchPersistentStateController: SearchPersistentStateController,
    );
    prepare(): Promise<void>;
  }
}
