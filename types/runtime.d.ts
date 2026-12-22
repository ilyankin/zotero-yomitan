export interface AnchorRect {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

export interface ClientBoxRect extends AnchorRect {
  width: number;
  height: number;
}

export interface WindowBounds {
  screenX?: number;
  screenY?: number;
  outerWidth?: number;
  outerHeight?: number;
}

export interface PopupSize {
  width: number;
  height: number;
}

export interface PopupLayoutOptions {
  displayMode?: string;
  fullWidthPosition?: string;
  horizontalTextPosition?: string;
  verticalTextPosition?: string;
  horizontalOffset?: number;
  verticalOffset?: number;
  horizontalOffset2?: number;
  verticalOffset2?: number;
  scale?: number;
  writingMode?: string;
}

export interface PopupGeometry {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface PlatformInfo {
  os: "mac" | "win" | "linux";
  arch: "arm64" | "x86-64" | "x86-32" | "arm";
}

export type HttpUserAgentMode = "default" | "app" | "auto" | string;

export type HttpHeadersInput =
  | Record<string, unknown>
  | Array<[unknown, unknown]>
  | {entries(): IterableIterator<[unknown, unknown]>}
  | Headers
  | null
  | undefined;

export interface HttpRequestOptions {
  headers?: HttpHeadersInput;
  body?: string | ArrayBuffer | ArrayBufferView | URLSearchParams | null;
  signal?: AbortSignal | null;
  responseType?: "text" | "arraybuffer";
  anon?: boolean;
  origin?: string | null;
  noCache?: boolean;
  followRedirects?: boolean;
  timeout?: number;
  inactivityTimeout?: number;
  maxResponseBytes?: number;
  userAgent?: HttpUserAgentMode;
  onProgress?: ((loaded: number, total: number, lengthComputable: boolean) => void) | null;
}

export interface HttpResponse {
  status: number;
  statusText: string;
  url: string;
  headers: Array<[string, string]>;
  bytes?: Uint8Array;
  text?: string;
}

export type StorageRecord = Record<string, unknown>;

export interface StorageLocalArea {
  getAll(): Promise<StorageRecord>;
  set(items: StorageRecord): Promise<void>;
  remove(keys: string[]): Promise<void>;
  clear(): Promise<void>;
}

export interface StorageSessionArea {
  getAll(): StorageRecord;
  set(items: StorageRecord): void;
  remove(keys: string[]): void;
  clear(): void;
}

export interface StorageManager {
  setPath(path: string | null): void;
  getPath(): string | null;
  storageLocal: StorageLocalArea;
  storageSession: StorageSessionArea;
}

export interface OptionsContext {
  depth: number;
  url: string;
  [key: string]: unknown;
}

export interface SentenceInfo {
  text: string;
  offset: number;
}

export interface ReaderMetadata {
  url: string;
  documentTitle: string;
  itemKey: string | null;
  readerType: string;
}

export interface LookupContext {
  optionsContext: OptionsContext;
  detail: {
    documentTitle: string;
  };
}

export interface PopupContentDetails {
  focus: boolean;
  historyMode: string;
  params: {
    type: string;
    query: string;
    wildcards?: string;
  };
  state: {
    focusEntry: number;
    optionsContext: OptionsContext;
    url?: string;
    pageTheme?: "light" | "dark" | string;
    sentence?: SentenceInfo;
    documentTitle?: string;
  };
  content: {
    contentOrigin: {tabId: number; frameId: number};
    dictionaryEntries?: unknown[];
  };
}

export interface PopupLookupExtra {
  optionsContext?: OptionsContext;
  documentTitle?: string;
  pageTheme?: string;
  sentence?: SentenceInfo;
  writingMode?: string;
}

export interface PopupController {
  display: unknown;
  api: unknown;
  onVisibilityChange(visible: boolean): void;
  showContent(details: PopupContentDetails): Promise<PopupLayoutOptions>;
  lookupText(rawText: string, extra?: PopupLookupExtra): Promise<PopupLayoutOptions>;
  clear(): void;
}

export interface ReaderHighlightOverlay {
  show(rects: ClientBoxRect[]): void;
  clear(): void;
  destroy(): void;
}

export interface ReaderHandle {
  textScanner: unknown;
  highlight: ReaderHighlightOverlay;
  debugState: {
    events: Array<Record<string, unknown>>;
    errors: string[];
  };
  extractSelectionSentence(): SentenceInfo | null;
  lookupCurrentSelection(): boolean;
  resetTransientState(): void;
  scanAt(clientX: number, clientY: number): void;
  cleanup(): void;
}

export interface RuntimeSenderInfo {
  id: string;
  tab: {id: number; url: string};
  frameId: number;
  url: string;
}

export type RuntimeMessageListener = (
  message: unknown,
  sender: RuntimeSenderInfo,
  sendResponse: (response?: unknown) => void,
) => unknown;

export interface RuntimeContextEntry {
  role: string;
  tabId: number;
  frameId: number;
  listeners: Set<RuntimeMessageListener>;
  crossFrameHandlers?: Map<string, (params: unknown) => unknown>;
  url: string;
}

export interface VirtualTab {
  id: number;
  url: string;
  active: boolean;
}

export interface YomitanBackendLike {
  prepare(): Promise<void>;
  _options?: {
    profiles?: unknown[];
  };
  _dictionaryDatabase?: {
    isPrepared?(): boolean;
    close?(): Promise<void> | void;
    getDictionaryInfo?(): Promise<Array<Record<string, unknown>>>;
  };
  _anki?: {
    enabled?: boolean;
    server?: string;
    getVersion?(): Promise<number>;
  };
  _onApiTermsFind?(params: {
    text: string;
    details: Record<string, unknown>;
    optionsContext: OptionsContext;
  }): Promise<unknown>;
  _getProfileOptions?(context: OptionsContext, createCopy: boolean): YomitanProfileOptions | null;
}

export interface YomitanScanningInput {
  include?: string;
  exclude?: string;
  types?: {mouse?: boolean; touch?: boolean; pen?: boolean};
}

export interface YomitanProfileOptions {
  general?: {
    enable?: boolean;
    language?: string;
    enableContextMenuScanSelected?: boolean;
    popupWidth?: number;
    popupHeight?: number;
    popupScalingFactor?: number;
    popupDisplayMode?: string;
    resultOutputMode?: string;
    customPopupCss?: string;
    customPopupOuterCss?: string;
    popupFullWidthPosition?: string;
    popupHorizontalTextPosition?: string;
    popupVerticalTextPosition?: string;
    popupHorizontalOffset?: number;
    popupVerticalOffset?: number;
    popupHorizontalOffset2?: number;
    popupVerticalOffset2?: number;
  };
  scanning?: {
    inputs?: YomitanScanningInput[];
    deepDomScan?: boolean;
    selectText?: boolean;
    delay?: number;
    touchInputEnabled?: boolean;
    pointerEventsEnabled?: boolean;
    length?: number;
    layoutAwareScan?: boolean;
    preventMiddleMouse?: {onWebPages?: boolean; onTextHover?: boolean};
    matchTypePrefix?: boolean;
    scanWithoutMousemove?: boolean;
    scanOnDoubleClick?: boolean;
    scanResolution?: string;
    autoHideResults?: boolean;
    hideDelay?: number;
    hidePopupOnCursorExit?: boolean;
    hidePopupOnCursorExitDelay?: number;
  };
  sentenceParsing?: Record<string, unknown>;
  anki?: {
    enable?: boolean;
    server?: string;
  };
  audio?: {
    enabled?: boolean;
    autoPlay?: boolean;
    enableDefaultAudioSources?: boolean;
    sources?: Array<{
      type?: string;
      url?: string;
      voice?: string;
    }>;
  };
  dictionaries?: Array<{
    name?: string;
    enabled?: boolean;
    styles?: string;
  }>;
}

export interface DiagnosticsDictionaryInfo {
  title: string;
  revision: string;
  enabled: boolean;
  hasStyles: boolean;
}

export interface DiagnosticsSearchPipelineStatus {
  status: "ok" | "error" | "skipped";
  durationMs: number | null;
  error: string | null;
}

export interface DiagnosticsTemplateRendererStatus {
  status: "ok" | "error" | "not-checked";
  error: string | null;
}

export interface DiagnosticsAudioStatus {
  enabled: boolean;
  autoPlay: boolean;
  enableDefaultSources: boolean;
  sourceTypes: string[];
}

export interface DiagnosticsCssStatus {
  scopingMode: "native-nesting" | "legacy-fallback" | "unknown";
  hasCustomPopupCss: boolean;
  hasCustomPopupOuterCss: boolean;
  dictionariesWithStyles: number;
}

export interface DiagnosticsReaderInfo {
  type: string;
  subWindows: number;
  attachedHandles: number;
  windowMode: "main" | "detached";
}

export interface DiagnosticsExtensionInfo {
  id: string;
  name: string;
  version: string;
}

export interface DiagnosticsSettingsSummary {
  scanInputs: string[];
  deepDomScan: boolean;
  layoutAwareScan: boolean;
  scanOnDoubleClick: boolean;
  selectText: boolean;
  popupDisplayMode: string;
  popupScalingFactor: number;
  resultOutputMode: string;
  hasCustomPopupCss: boolean;
  profileCount: number;
}

export interface DiagnosticsAnkiStatus {
  enabled: boolean;
  status: "disabled" | "ok" | "error";
  server: string;
  version: number | null;
  error: string | null;
}

export interface DiagnosticsApiCheck {
  name: string;
  available: boolean;
}

export interface DiagnosticsReport {
  generatedAt: string;
  environment: {
    pluginId: string;
    pluginVersion: string;
    upstreamRevision: string;
    homepageUrl: string;
    zoteroVersion: string;
    geckoVersion: string;
    platform: PlatformInfo;
    devicePixelRatio: number;
    theme: string;
    uiLocale: string;
    menuMode: string;
    mainWindows: number;
    debugLoggingEnabled: boolean;
    enabled: boolean;
    language: string;
  };
  backend: {
    ready: boolean;
    dictionaryDbReady: boolean;
    searchPipeline: DiagnosticsSearchPipelineStatus;
    templateRenderer: DiagnosticsTemplateRendererStatus;
    storageConfigured: boolean;
    storageExists: boolean;
    storageBytes: number | null;
    storageKeyCount: number;
    idbUsageBytes: number | null;
    idbQuotaBytes: number | null;
    activeContexts: number;
    openPopups: number;
  };
  audio: DiagnosticsAudioStatus;
  css: DiagnosticsCssStatus;
  dictionaries: DiagnosticsDictionaryInfo[];
  readers: DiagnosticsReaderInfo[];
  settings: DiagnosticsSettingsSummary | null;
  extensions: DiagnosticsExtensionInfo[];
  recentErrors: string[];
  debugLines: string[];
  anki: DiagnosticsAnkiStatus;
  apis: DiagnosticsApiCheck[];
}

export interface ReaderAttachBridge {
  host: import("../src/host/host.js").YomitanHost;
  mainWindow: Window;
  reader?: ZoteroReaderLike | null;
  readerType?: string;
}

export interface ZoteroReaderViewLike {
  _iframeWindow?: Window | null;
  initializedPromise?: Promise<unknown>;
}

export interface ZoteroInternalReaderLike {
  _primaryView?: ZoteroReaderViewLike | null;
  _state?: {
    primaryViewStats?: {
      pageIndex?: number;
    };
  };
}

export interface ZoteroReaderLike {
  type?: string;
  itemID?: number;
  _window?: Window | null;
  _iframeWindow?: Window | null;
  _internalReader?: ZoteroInternalReaderLike | null;
  _lastView?: ZoteroReaderViewLike | null;
  _initPromise?: Promise<unknown>;
  _state?: {
    primaryViewStats?: {
      pageIndex?: number;
    };
  };
}

export interface ChromeEvent {
  addListener(fn: (...args: unknown[]) => unknown): void;
  removeListener(fn: (...args: unknown[]) => unknown): void;
  hasListener(fn: (...args: unknown[]) => unknown): boolean;
}

export interface ChromeStorageArea {
  get(
    keys?: string | string[] | Record<string, unknown> | null,
    cb?: (items: StorageRecord) => void,
  ): Promise<StorageRecord>;
  set(items: StorageRecord, cb?: () => void): Promise<void>;
  remove(keys: string | string[], cb?: () => void): Promise<void>;
  clear(cb?: () => void): Promise<void>;
}

export interface ChromeShimContext {
  role: string;
  tabId?: number;
  frameId?: number;
  win?: Window;
  crossFrameHandlers?: Map<string, (params: unknown) => unknown>;
  onCrossFrameInvoke?: (
    action: string,
    params: Record<string, unknown> | undefined,
    meta: {tabId: number; targetFrameId: number},
  ) => unknown;
}

export interface HybridCrossFrame {
  tabId: number;
  frameId: number;
  prepare(): void;
  registerHandlers(list: Array<[string, (...args: unknown[]) => unknown]>): void;
  invoke(targetFrameId: number, action: string, params?: Record<string, unknown>): Promise<unknown>;
  invokeTab(
    targetTabId: number,
    targetFrameId: number,
    action: string,
    params?: Record<string, unknown>,
  ): Promise<unknown>;
  _handlers: Map<string, (...args: unknown[]) => unknown>;
}
