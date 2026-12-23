import type {YomitanHost} from "../src/host/host.js";
import type {
  HttpRequestOptions,
  PopupController,
  ReaderAttachBridge,
  ReaderHandle,
  YomitanBackendLike,
} from "./runtime.js";

declare global {
  const ADDON_UNINSTALL: number | undefined;
  const APP_SHUTDOWN: number | undefined;
  var __yomitanHost: YomitanHost | undefined;
  var chrome: Record<string, unknown> | undefined;
  var browser: Record<string, unknown> | undefined;

  interface nsIXPCComponents_Classes {
    [contractId: string]: {
      createInstance<T>(iid: T): nsQIResult<T>;
      getService<T>(iid: T): nsQIResult<T>;
    };
  }

  interface nsIXPCComponents_Results {
    readonly NS_OK: number;
    readonly NS_BINDING_ABORTED: number;
  }

  interface nsIClipboard {
    readonly kGlobalClipboard: nsIClipboard_ClipboardType;
  }

  interface nsIClipboardHelper {
    copyString(aString: string): void;
  }

  interface nsITransferable {
    init(aSource: nsILoadContext | null): void;
  }

  interface nsIFilePicker {
    readonly modeSave: nsIFilePicker_Mode;
    readonly filterAll: number;
  }

  interface mozIDOMWindowProxy extends Window {}

  interface BrowsingContext {
    readonly topChromeWindow?: Window | null;
    readonly currentWindowGlobal?: {
      drawSnapshot?(rect: DOMRect, scale: number, backgroundColor: string): Promise<ImageBitmap>;
    } | null;
  }

  interface XULPopupPanelElement extends HTMLElement {
    readonly state?: string;
    openPopupAtScreen(x: number, y: number, isContextMenu?: boolean): void;
    hidePopup(): void;
    moveTo(x: number, y: number): void;
  }

  interface XULIFrameElement extends HTMLElement {
    readonly contentWindow: Window | null;
  }

  namespace _ZoteroTypes {
    interface HTTP {
      readonly CancelledException?: new (...args: unknown[]) => Error;
      readonly TimeoutException?: new (...args: unknown[]) => Error;
      checkSecurity?(channel: unknown): void;
    }
  }

  namespace Zotero {
    var Yomitan: YomitanHost | undefined;
    const Profile: {readonly dir: string};
    function logError(err: unknown): void;
    function getErrors(asStrings?: boolean): unknown[];
  }

  interface Window {
    __yomitanHost?: YomitanHost;
    __yomitanBackend?: YomitanBackendLike;
    __yomitanPopup?: PopupController;
    __yomitanPopupReady?: Promise<PopupController>;
    __yomitanPopupPreview?: unknown;
    __yomitanPopupPreviewTabId?: number;
    __yomitanPopupPreviewReady?: Promise<void>;
    __yomitanSearch?: unknown;
    __yomitanSearchReady?: Promise<void>;
    __yomitanInfo?: unknown;
    __yomitanInfoReady?: Promise<void>;
    __yomitanOpenMedia?: (blobUrl: string, mediaType?: string) => void;
    __yomitanSettings?: {
      openModalForHash?: (hash: string) => void;
      [key: string]: unknown;
    };
    __yomitanSettingsReady?: Promise<void>;
    __yomitanActionPopup?: {
      refresh(): Promise<void>;
      getSize(): {width: number; height: number};
      [key: string]: unknown;
    };
    __yomitanActionPopupReady?: Promise<void>;
    __yomitanDiagnostics?: {
      refresh(): Promise<import("./runtime.js").DiagnosticsReport>;
      getLastReport(): import("./runtime.js").DiagnosticsReport | null;
      getMarkdown(): string;
    };
    __yomitanDiagnosticsReady?: Promise<void>;
    __yomitanSaveBlob?: (blob: Blob, fileName: string) => Promise<boolean>;
    __yomitanTemplateRenderer?: unknown;
    __yomitanTemplateRendererReady?: Promise<unknown>;
    __yomitanReaderAttached?: ReaderHandle;
    __yomitanAttachReader?: (bridge: ReaderAttachBridge) => Promise<ReaderHandle>;
    __yomitanFetch?: (url: string, init?: RequestInit, extra?: HttpRequestOptions) => Promise<Response>;
    __yomitanReadClipboardText?: () => string;
    __yomitanReadClipboardImage?: () => string | null;
    __yomitanOnDeactivate?: () => void;
    chrome?: Record<string, unknown>;
    browser?: Record<string, unknown>;
    mozInnerScreenX?: number;
    mozInnerScreenY?: number;
    PDFViewerApplication?: {
      initializedPromise?: Promise<unknown>;
    };
    MozXULElement?: {
      insertFTLIfNeeded?(ftlFile: string): void;
    };
    Zotero?: typeof Zotero;
    Zotero_Tabs?: _ZoteroTypes.Zotero_Tabs & {
      _tabs?: Array<{id: string}>;
      getTabInfo?(id: string): unknown;
    };
    Services?: typeof Services;
    browsingContext?: {
      topChromeWindow?: Window | null;
      currentWindowGlobal?: {
        drawSnapshot?(rect: DOMRect, scale: number, backgroundColor: string): Promise<ImageBitmap>;
      } | null;
    };
    openDialog?(url: string, name?: string, features?: string, ...args: unknown[]): Window | null;
  }

  interface Document {
    createXULElement(name: "panel"): XULPopupPanelElement;
    createXULElement(name: "iframe"): XULIFrameElement;
    createXULElement(name: "menuitem"): HTMLElement;
    l10n?: {
      setAttributes?(element: Element, id: string, args?: Record<string, unknown>): void;
    };
  }
}

export {};
