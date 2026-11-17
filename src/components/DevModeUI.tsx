import { useState, useRef, useEffect } from "react";
import { createPortal } from "react-dom";
import {
  BeeperAccount,
  BeeperChat,
  BeeperDiscoveryProgress,
  findBeeperDesktop,
  formatMessageText,
  getApiConfig,
  listSpeechProviderModels,
  type SpeechApiConfig,
  type SpeechProviderModel,
} from "../services";
import { PlatformIcon, normalizePlatform, PLATFORM_COLORS } from "./PlatformIcon";
import { describeChatPreview } from "../utils/chatPreview";
import { buildBeeperAssetUrl, loadBeeperImageObjectUrl } from "../utils/beeperAssets";
import { formatRelativeTime, getPlatformTag } from "../glasses/inboxLayout";
import styles from "./DevModeUI.module.css";

/**
 * Resolve a Beeper asset URL into a blob URL.
 *
 * The API needs a bearer token, so an <img src> pointing at
 * /v1/assets/serve answers 401; images have to be downloaded first.
 */
function useBeeperImageUrl(
  assetUrl: string | null | undefined,
  token: string | null | undefined,
  baseUrl?: string,
): string | null {
  const [resolved, setResolved] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    setResolved(null);
    if (!assetUrl || !token) return;

    loadBeeperImageObjectUrl(assetUrl, token ?? null, baseUrl)
      .then((objectUrl) => {
        if (!cancelled) setResolved(objectUrl);
      })
      .catch((error) => {
        if (!cancelled) {
          console.warn("[DevModeUI] Image unavailable:", error);
          setResolved(null);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [assetUrl, token, baseUrl]);

  return resolved;
}

function ChatAvatar({
  chat,
  baseUrl,
  token,
  size,
}: {
  chat: BeeperChat;
  baseUrl?: string;
  token?: string;
  size: number;
}) {
  const raw =
    chat.imgURL ||
    chat.participants?.items?.find(
      (participant) => !participant.isSelf && participant.imgURL,
    )?.imgURL ||
    null;
  const assetUrl = raw && baseUrl ? buildBeeperAssetUrl(baseUrl, raw) : null;
  const resolved = useBeeperImageUrl(assetUrl, token, baseUrl);

  if (resolved) {
    return (
      <img
        src={resolved}
        alt=""
        className={styles.avatarImage}
        width={size}
        height={size}
      />
    );
  }

  return <PlatformIcon platformId={chat.accountID} size={Math.round(size * 0.5)} />;
}

function MessageMedia({
  assetUrl,
  token,
  baseUrl,
}: {
  assetUrl: string;
  token?: string;
  baseUrl?: string;
}) {
  const resolved = useBeeperImageUrl(assetUrl, token, baseUrl);
  if (!resolved) {
    return <p className={styles.content}>[Image]</p>;
  }
  return (
    <img src={resolved} alt="Shared image" className={styles.messageImage} />
  );
}

const TAILSCALE_SETUP_URL =
  "https://github.com/thibautrey/even-messages/blob/main/docs/TAILSCALE_SETUP.md";
const TOKEN_GUIDE_IMAGES = [
  {
    src: "/beeper-desktop-setup/01-integrations.png",
    alt: "Beeper Desktop Settings Integrations page with Allow connections enabled",
    caption: "Enable Allow connections in Settings → Integrations.",
  },
  {
    src: "/beeper-desktop-setup/02-approved-connections.png",
    alt: "Beeper Desktop Approved connections section with the add button",
    caption: "Add an approved connection.",
  },
  {
    src: "/beeper-desktop-setup/03-create-access-token.png",
    alt: "Beeper Desktop dialog with an annotation that Allow sensitive actions can send messages and modify your account; enable it only for replies",
    caption: "Allow sensitive actions lets the token send messages and modify your account. Enable it only for replies.",
  },
] as const;

function getHostnameFromBaseUrl(baseUrl?: string | null): string | null {
  if (!baseUrl) return null;

  try {
    return new URL(baseUrl).hostname.replace(/^\[|\]$/g, "").toLowerCase();
  } catch {
    return null;
  }
}

function isTailscaleIpv4(hostname: string): boolean {
  const parts = hostname.split(".");
  if (parts.length !== 4) return false;

  const octets = parts.map((part) => Number(part));
  if (octets.some((octet) => Number.isNaN(octet) || octet < 0 || octet > 255)) {
    return false;
  }

  return octets[0] === 100 && octets[1] >= 64 && octets[1] <= 127;
}

function isProbablyTailscaleAddress(hostname: string): boolean {
  return (
    isTailscaleIpv4(hostname) ||
    hostname.startsWith("fd7a:115c:a1e0:") ||
    hostname.endsWith(".ts.net") ||
    hostname.endsWith(".tailscale.net")
  );
}

function getDiscoveryStatusMessage(
  isFindingComputer: boolean,
  progress: BeeperDiscoveryProgress | null,
  error: string | null,
): string | null {
  if (isFindingComputer) {
    if (!progress) return "Looking for Beeper Desktop on this network...";
    return `Looking for Beeper Desktop... ${progress.scanned}/${progress.total}`;
  }

  return error;
}

// Debug logging system
interface LogEntry {
  id: number;
  timestamp: Date;
  type:
    | "api-request"
    | "api-response"
    | "api-error"
    | "console"
    | "info"
    | "cors";
  message: string;
  details?: string;
  status?: number;
  duration?: number;
}

let logIdCounter = 0;
const MAX_LOGS = 500;

// Global log storage
const globalLogs: LogEntry[] = [];

// Capture console.log, console.error, console.warn
const originalLog = console.log;
const originalError = console.error;
const originalWarn = console.warn;

console.log = (...args: any[]) => {
  originalLog.apply(console, args);
  addLog("console", args.map((a) => formatValue(a)).join(" "));
};

console.error = (...args: any[]) => {
  originalError.apply(console, args);
  addLog("console", args.map((a) => formatValue(a)).join(" "), "error");
};

console.warn = (...args: any[]) => {
  originalWarn.apply(console, args);
  addLog("console", args.map((a) => formatValue(a)).join(" "), "warn");
};

function formatValue(val: any): string {
  if (val === null) return "null";
  if (val === undefined) return "undefined";
  if (typeof val === "object") {
    try {
      return JSON.stringify(val);
    } catch {
      return String(val);
    }
  }
  return String(val);
}

function addLog(
  type: LogEntry["type"],
  message: string,
  _subtype: "error" | "warn" | "info" = "info",
  details?: string,
  status?: number,
  duration?: number,
) {
  const entry: LogEntry = {
    id: ++logIdCounter,
    timestamp: new Date(),
    type,
    message,
    details,
    status,
    duration,
  };
  globalLogs.unshift(entry);
  if (globalLogs.length > MAX_LOGS) {
    globalLogs.pop();
  }
  // Trigger re-render if listener is set
  if (onNewLog) onNewLog(entry);
}

let onNewLog: ((entry: LogEntry) => void) | null = null;

function getRequestUrl(input: string | URL | Request): string {
  if (typeof input === "string") return input;
  if (input instanceof URL) return input.toString();
  return input.url;
}

function getRequestMethod(
  input: Request | URL | string,
  init?: RequestInit,
): string {
  if (init?.method) return init.method;
  if (input instanceof Request) return input.method;
  return "GET";
}

function isCrossOriginRequest(url: string): boolean {
  try {
    return new URL(url, window.location.href).origin !== window.location.origin;
  } catch {
    return false;
  }
}

const patchedWindow = window as Window & {
  __evenMessagesFetchPatched__?: boolean;
  __evenMessagesOriginalFetch__?: typeof window.fetch;
};

// Patched fetch to capture API requests/responses and likely CORS failures.
// Important: successful CORS responses do not guarantee that ACAO headers are readable from JS,
// so "missing Access-Control-Allow-Origin" is not reliable evidence of a CORS problem.
if (!patchedWindow.__evenMessagesFetchPatched__) {
  const originalFetch =
    patchedWindow.__evenMessagesOriginalFetch__ || window.fetch;
  patchedWindow.__evenMessagesOriginalFetch__ = originalFetch;
  patchedWindow.__evenMessagesFetchPatched__ = true;

  window.fetch = async (...args) => {
    const [input, init = {}] = args;
    const url = getRequestUrl(input as string | URL | Request);
    const method = getRequestMethod(input as string | URL | Request, init);
    const crossOrigin = isCrossOriginRequest(url);
    const startTime = Date.now();

    try {
      const response = await originalFetch.apply(window, args);
      const duration = Date.now() - startTime;
      const status = response.status;
      const readableHeaders = [
        "content-type",
        "content-length",
        "access-control-allow-origin",
      ]
        .map(
          (header) =>
            `${header}: ${response.headers.get(header) || "NOT EXPOSED"}`,
        )
        .join(", ");

      if (
        response.type === "opaque" ||
        response.type === "opaqueredirect" ||
        status === 0
      ) {
        addLog(
          "cors",
          `Browser returned an opaque response`,
          "error",
          `Request: ${method} ${url}\nCross-origin: ${crossOrigin}\nResponse type: ${response.type}\nReadable headers: ${readableHeaders}`,
        );
      } else if (!response.ok) {
        addLog(
          "api-error",
          `${method} ${url} - ${status} (${duration}ms)`,
          "error",
          `Cross-origin: ${crossOrigin}\nResponse type: ${response.type}\nReadable headers: ${readableHeaders}`,
          status,
          duration,
        );
      } else {
        return response;
      }

      return response;
    } catch (error: any) {
      const duration = Date.now() - startTime;
      const errorMessage = error.message || String(error);
      const errorName = error.name || "";
      const errorDetails = error.toString();

      // Fetch rejects before a response is available for actual CORS/network failures.
      if (
        error instanceof TypeError &&
        (errorMessage === "Failed to fetch" ||
          errorMessage.includes("Load failed"))
      ) {
        addLog(
          "cors",
          `Request failed before a response was available`,
          "error",
          `Request: ${method} ${url}\nDuration: ${duration}ms\nCross-origin: ${crossOrigin}\n\nError type: ${errorName}\nError: ${errorDetails}\n\nLikely causes:\n1. Browser/WebView blocked the request before it reached the app\n2. CORS preflight failed\n3. Local network access to Beeper is restricted\n4. The Beeper Desktop API is not reachable`,
        );
      } else {
        addLog(
          "api-error",
          `${method} ${url} - ERROR: ${errorMessage}`,
          "error",
          `Duration: ${duration}ms\nCross-origin: ${crossOrigin}\nError type: ${errorName}\nDetails: ${errorDetails}`,
        );
      }

      throw error;
    }
  };
}

// Utility to format timestamp
function formatTimestamp(date: Date): string {
  return (
    date.toLocaleTimeString("en-US", {
      hour12: false,
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
    }) +
    "." +
    String(date.getMilliseconds()).padStart(3, "0")
  );
}

interface DevModeUIProps {
  isGlassesConnected: boolean;
  currentView: "chats" | "messages";
  selectedChannel: string | null;
  selectedConversation: string | null;
  isAuthenticated?: boolean;
  isLoading?: boolean;
  accounts?: BeeperAccount[];
  chats?: BeeperChat[];
  error?: string | null;
  showSettings?: boolean;
  isSettingsDefaultOpen?: boolean;
  apiConfig?: { baseUrl: string; token: string } | null;
  speechConfig?: SpeechApiConfig | null;
  onLogout?: () => void;
  onOpenSettings?: () => void;
  onCloseSettings?: () => void;
  onSaveSettings?: (baseUrl: string, token: string) => void;
  onSaveSpeechSettings?: (
    baseUrl: string,
    token: string,
    model: string,
  ) => void;
  onChannelSelect: (id: string) => void;
  onConversationSelect: (id: string) => void;
  onBack: () => void;
  onSendMessage: (content: string, replyToMessageID?: string) => void;
  // Expose scroll-to-bottom ref for parent to trigger
  scrollToBottomRef?: React.MutableRefObject<(() => void) | null>;
}

export function DevModeUI({
  isGlassesConnected,
  currentView,
  selectedChannel,
  selectedConversation,
  isAuthenticated = false,
  isLoading = false,
  accounts = [],
  chats = [],
  error,
  showSettings = false,
  apiConfig = null,
  speechConfig = null,
  onLogout,
  onOpenSettings,
  onCloseSettings,
  onSaveSettings,
  onSaveSpeechSettings,
  onChannelSelect,
  onConversationSelect,
  onBack,
  onSendMessage,
}: DevModeUIProps) {
  const displayedChats = chats;
  const unreadMessages = chats.reduce(
    (total, chat) => total + (chat.unreadCount > 0 ? chat.unreadCount : 0),
    0,
  );
  const selectedChat = displayedChats.find(
    (c) => c.id === selectedConversation,
  );
  const configuredHostname = getHostnameFromBaseUrl(apiConfig?.baseUrl);
  const showTailscaleBanner =
    isAuthenticated &&
    !!configuredHostname &&
    !isProbablyTailscaleAddress(configuredHostname) &&
    configuredHostname !== "localhost" &&
    configuredHostname !== "127.0.0.1" &&
    configuredHostname !== "::1";

  // Debug logs state
  const [showDebugLogs, setShowDebugLogs] = useState(false);
  const [logs, setLogs] = useState<LogEntry[]>([]);
  const [, setNewLogCount] = useState(0);

  // Subscribe to new logs
  useEffect(() => {
    onNewLog = (_entry: LogEntry) => {
      setLogs([...globalLogs]);
      if (!showDebugLogs) {
        setNewLogCount((c) => c + 1);
      }
    };
    // Load existing logs
    setLogs([...globalLogs]);

    // Add initial info
    addLog(
      "info",
      `Message Lens Debug Console Initialized`,
      "info",
      `Origin: ${window.location.origin}`,
    );

    return () => {
      onNewLog = null;
    };
  }, []);

  const getLogTypeClass = (type: LogEntry["type"]) => {
    switch (type) {
      case "api-request":
        return styles.logRequest;
      case "api-response":
        return styles.logResponse;
      case "api-error":
      case "cors":
        return styles.logError;
      case "console":
        return styles.logConsole;
      default:
        return styles.logInfo;
    }
  };

  const getLogIcon = (type: LogEntry["type"]) => {
    switch (type) {
      case "api-request":
        return ">";
      case "api-response":
        return "<";
      case "api-error":
        return "!";
      case "cors":
        return "[X]";
      default:
        return "*";
    }
  };

  return (
    <div className={styles.container}>
 

      {/* Error Display */}
      {error && (
        <div className={styles.errorBanner}>
          {error}
          <button className={styles.errorDismiss} onClick={() => {}}>
            Dismiss
          </button>
        </div>
      )}

      {/* Settings Modal */}
      {showSettings && (
        <SettingsModal
          onSave={onSaveSettings!}
          onSaveSpeech={onSaveSpeechSettings!}
          apiConfig={apiConfig}
          speechConfig={speechConfig}
          onClose={onCloseSettings!}
        />
      )}

      {/* Main Content */}
      <main className={styles.main}>
        {!isAuthenticated && !isLoading && (
          <div className={styles.loginSection}>
            <SettingsForm onSave={onSaveSettings!} savedConfig={apiConfig} />
          </div>
        )}

        {isLoading && (
          <div className={styles.loginSection}>
            <div className={styles.loginCard}>
              <h2>Loading...</h2>
              <p>Checking for saved configuration...</p>
            </div>
          </div>
        )}

        {isAuthenticated && (
          <>
            {/* Navigation */}
            <nav className={styles.breadcrumb}>
              <button
                onClick={() => onConversationSelect("")}
                className={
                  currentView !== "messages" ? styles.active : undefined
                }
              >
                Inbox
                {unreadMessages > 0 && (
                  <span className={styles.navBadge}>{unreadMessages}</span>
                )}
              </button>
              {selectedChat && (
                <>
                  <span className={styles.separator}>/</span>
                  <span className={styles.active}>{selectedChat.title}</span>
                </>
              )}
              <button className={styles.logoutButton} onClick={onLogout}>
                Logout
              </button>
            </nav>

            {showTailscaleBanner && (
              <div className={styles.networkNotice}>
                <strong>Using a non-Tailscale address:</strong> your current
                Beeper URL looks like <code>{configuredHostname}</code>. If you
                want to use Message Lens away from home, follow the{" "}
                <a
                  href={TAILSCALE_SETUP_URL}
                  target="_blank"
                  rel="noreferrer"
                  className={styles.helpLink}
                >
                  Tailscale setup guide
                </a>
                .
              </div>
            )}

            {/* Inbox View */}
            {currentView !== "messages" && (
              <div className={styles.inbox}>
                <div className={styles.chipRow}>
                  <button
                    type="button"
                    className={`${styles.chip} ${
                      !selectedChannel || selectedChannel === "all"
                        ? styles.chipActive
                        : ""
                    }`}
                    onClick={() => onChannelSelect("all")}
                  >
                    All chats
                    <span className={styles.chipCount}>{chats.length}</span>
                  </button>
                  {accounts.map((account) => {
                    const label =
                      account.user.fullName ||
                      account.user.username ||
                      account.accountID;
                    const isActive = selectedChannel === account.accountID;
                    return (
                      <button
                        key={account.accountID}
                        type="button"
                        className={`${styles.chip} ${
                          isActive ? styles.chipActive : ""
                        }`}
                        onClick={() => onChannelSelect(account.accountID)}
                      >
                        <PlatformIcon
                          platformId={account.accountID}
                          size={14}
                          color={isActive ? undefined : PLATFORM_COLORS[normalizePlatform(account.accountID)]}
                        />
                        {label}
                      </button>
                    );
                  })}
                </div>

                {displayedChats.length === 0 ? (
                  <p className={styles.emptyState}>No conversations found</p>
                ) : (
                  <div className={styles.inboxList}>
                    {displayedChats.map((chat) => (
                      <button
                        key={chat.id}
                        className={`${styles.inboxCard} ${
                          chat.unreadCount > 0 ? styles.inboxCardUnread : ""
                        }`}
                        onClick={() => onConversationSelect(chat.id)}
                      >
                        <span
                          className={styles.avatar}
                          style={{
                            borderColor: PLATFORM_COLORS[normalizePlatform(chat.accountID)],
                          }}
                        >
                          <ChatAvatar
                            chat={chat}
                            baseUrl={apiConfig?.baseUrl}
                            token={apiConfig?.token}
                            size={36}
                          />
                        </span>
                        <span className={styles.inboxBody}>
                          <span className={styles.inboxTopRow}>
                            <span className={styles.inboxName}>
                              {chat.title}
                            </span>
                            <span className={styles.inboxTag}>
                              {getPlatformTag(chat.accountID)}
                            </span>
                            <span className={styles.inboxTime}>
                              {formatRelativeTime(chat.lastActivity)}
                            </span>
                          </span>
                          <span className={styles.inboxPreview}>
                            {describeChatPreview(chat.preview)}
                          </span>
                        </span>
                        {chat.unreadCount > 0 && (
                          <span className={styles.badge}>
                            {chat.unreadCount}
                          </span>
                        )}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )}

            {/* Messages View */}
            {currentView === "messages" && (
              <MessagesView
                chatId={selectedConversation}
                chatTitle={selectedChat?.title || "Chat"}
                chatAccountId={selectedChat?.accountID}
                apiConfig={apiConfig}
                onBack={onBack}
                onSendMessage={onSendMessage}
                scrollToBottomRef={undefined}
              />
            )}
          </>
        )}
      </main>

      {/* Footer */}
      <footer className={styles.footer}>
        <div className={styles.footerTopRow}>
          <p>Message Lens</p>
          <button className={styles.settingsButton} onClick={onOpenSettings}>
            Settings
          </button>
        </div>
        <div className={styles.footerStatus}>
          <span className={styles.statusBadge}>
            <span
              className={`${styles.statusDot} ${isGlassesConnected ? styles.statusOnline : styles.statusOffline}`}
            />
            Glasses
          </span>
          <span className={styles.statusBadge}>
            <span
              className={`${styles.statusDot} ${
                isAuthenticated
                  ? styles.statusOnline
                  : isLoading
                    ? styles.statusPending
                    : styles.statusOffline
              }`}
            />
            Beeper
          </span>
          <span className={styles.statusBadge}>
            <span
              className={`${styles.statusDot} ${
                speechConfig?.baseUrl && speechConfig?.model
                  ? styles.statusOnline
                  : styles.statusOffline
              }`}
            />
            Speech
          </span>
        </div>

        {/* <button className={styles.showLogsButton} onClick={handleToggleLogs}>
          {showDebugLogs
            ? "Hide logs"
            : `Show logs${newLogCount > 0 ? ` (${newLogCount} new)` : ""}`}
        </button> */}
      </footer>

      {/* Debug Logs Panel */}
      {showDebugLogs && (
        <DebugLogsPanel
          logs={logs}
          onClose={() => setShowDebugLogs(false)}
          getLogTypeClass={getLogTypeClass}
          getLogIcon={getLogIcon}
        />
      )}
    </div>
  );
}

// Settings Form Component (for inline use)
function SettingsForm({
  onSave,
  savedConfig,
}: {
  onSave: (baseUrl: string, token: string) => void;
  savedConfig?: { baseUrl: string; token: string } | null;
  defaultOpen?: boolean;
}) {
  const [step, setStep] = useState<1 | 2 | 3>(1);
  const [baseUrl, setBaseUrl] = useState(
    savedConfig?.baseUrl || "http://localhost:23373",
  );
  const [token, setToken] = useState(savedConfig?.token || "");
  const [showToken, setShowToken] = useState(false);
  const [selectedTokenGuideImage, setSelectedTokenGuideImage] = useState<
    (typeof TOKEN_GUIDE_IMAGES)[number] | null
  >(null);
  const tokenGuideTriggerRef = useRef<HTMLButtonElement | null>(null);
  const tokenGuideCloseButtonRef = useRef<HTMLButtonElement | null>(null);
  const tokenGuideShouldRestoreFocusRef = useRef(false);
  const [isFindingComputer, setIsFindingComputer] = useState(false);
  const [wasComputerFound, setWasComputerFound] = useState(false);
  const [discoveryProgress, setDiscoveryProgress] =
    useState<BeeperDiscoveryProgress | null>(null);
  const [discoveryError, setDiscoveryError] = useState<string | null>(null);

  const handleFindComputer = async () => {
    if (isFindingComputer) return;

    setIsFindingComputer(true);
    setStep(2);
    setDiscoveryProgress(null);
    setDiscoveryError(null);

    try {
      const result = await findBeeperDesktop(baseUrl, setDiscoveryProgress);
      if (result) {
        setBaseUrl(result.baseUrl);
        setWasComputerFound(true);
        setDiscoveryError(null);
        setStep(3);
      } else {
        setWasComputerFound(false);
        setDiscoveryError(
          "Could not find Beeper Desktop. Make sure it is open and Allow connections is enabled in Settings → Integrations.",
        );
      }
    } catch (err) {
      console.error("Failed to find Beeper Desktop:", err);
      setDiscoveryError("Could not scan this network from the browser.");
    } finally {
      setIsFindingComputer(false);
    }
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (baseUrl.trim() && token.trim()) {
      onSave(baseUrl.trim(), token.trim());
    }
  };

  const discoveryStatus = getDiscoveryStatusMessage(
    isFindingComputer,
    discoveryProgress,
    discoveryError,
  );

  const openTokenGuide = (
    guide: (typeof TOKEN_GUIDE_IMAGES)[number],
    event: React.MouseEvent<HTMLButtonElement>,
  ) => {
    tokenGuideTriggerRef.current = event.currentTarget;
    setSelectedTokenGuideImage(guide);
  };

  const closeTokenGuide = () => {
    tokenGuideShouldRestoreFocusRef.current = true;
    setSelectedTokenGuideImage(null);
  };

  const handleTokenGuideKeyDown = (
    event: React.KeyboardEvent<HTMLDivElement>,
  ) => {
    if (event.key === "Escape") {
      event.preventDefault();
      closeTokenGuide();
      return;
    }

    if (event.key === "Tab") {
      event.preventDefault();
      tokenGuideCloseButtonRef.current?.focus();
    }
  };

  useEffect(() => {
    const appRoot = document.getElementById("root");

    if (selectedTokenGuideImage) {
      appRoot?.setAttribute("inert", "");
      tokenGuideCloseButtonRef.current?.focus();
      return () => appRoot?.removeAttribute("inert");
    }

    if (tokenGuideShouldRestoreFocusRef.current) {
      tokenGuideTriggerRef.current?.focus();
      tokenGuideShouldRestoreFocusRef.current = false;
    }
  }, [selectedTokenGuideImage]);

  return (
    <>
    <form onSubmit={handleSubmit} className={styles.setupGuide}>
      <div className={styles.setupHeader}>
        <span className={styles.setupStepLabel}>Step {step} of 3</span>
        <h2>Connect Beeper Desktop</h2>
        <p>
          Message Lens reads and sends your messages through Beeper Desktop.
          Beeper needs to stay open on your computer while you use the glasses.
        </p>
      </div>

      <div className={styles.setupProgress} aria-hidden="true">
        <span className={step >= 1 ? styles.setupProgressActive : ""} />
        <span className={step >= 2 ? styles.setupProgressActive : ""} />
        <span className={step >= 3 ? styles.setupProgressActive : ""} />
      </div>

      {step === 1 && (
        <section className={styles.setupStepPanel}>
          <h3>Is Beeper installed and running?</h3>
          <p>
            Open Beeper Desktop on the computer that has access to your
            messages. In Beeper, open <strong>Settings → Integrations</strong>{" "}
            and turn on <strong>Allow connections</strong> under{" "}
            <strong>Beeper Desktop API</strong>.
          </p>
          <p>
            If you do not have Beeper yet, download it from{" "}
            <a
              href="https://www.beeper.com/"
              target="_blank"
              rel="noreferrer"
              className={styles.helpLink}
            >
              beeper.com
            </a>
            .
          </p>
          <div className={styles.setupActions}>
            <button
              type="button"
              className={styles.loginButton}
              onClick={handleFindComputer}
              disabled={isFindingComputer}
            >
              Yes, find my computer
            </button>
          </div>
        </section>
      )}

      {step === 2 && (
        <section className={styles.setupStepPanel}>
          <h3>Find the computer</h3>
          <p>
            Message Lens will scan your local network for the Beeper Desktop API
            and fill in the computer address automatically.
          </p>

          <div className={styles.formGroup}>
            <label htmlFor="baseUrl">Computer address</label>
            <div className={styles.urlInputRow}>
              <input
                id="baseUrl"
                type="url"
                value={baseUrl}
                onChange={(e) => {
                  setBaseUrl(e.target.value);
                  setWasComputerFound(false);
                }}
                placeholder="http://localhost:23373"
                className={wasComputerFound ? styles.discoveredInput : undefined}
                required
              />
              <button
                type="button"
                className={styles.findComputerButton}
                onClick={handleFindComputer}
                disabled={isFindingComputer}
              >
                {isFindingComputer ? "Finding..." : "Find computer"}
              </button>
            </div>
            {discoveryStatus && (
              <span
                className={
                  discoveryError ? styles.discoveryError : styles.discoveryStatus
                }
              >
                {discoveryStatus}
              </span>
            )}
          </div>

          <div className={styles.setupActions}>
            <button
              type="button"
              className={styles.cancelButton}
              onClick={() => setStep(1)}
              disabled={isFindingComputer}
            >
              Back
            </button>
            <button
              type="button"
              className={styles.loginButton}
              onClick={() => setStep(3)}
              disabled={!baseUrl.trim() || isFindingComputer}
            >
              Continue
            </button>
          </div>
        </section>
      )}

      {step === 3 && (
        <section className={styles.setupStepPanel}>
          <h3>Add the Beeper token</h3>
          <p>
            The token lets Message Lens fetch your conversations and send
            replies through Beeper Desktop.
          </p>

          <div
            className={styles.tokenGuideGallery}
            aria-label="Beeper Desktop token setup screenshots"
          >
            {TOKEN_GUIDE_IMAGES.map((guide, index) => (
              <button
                type="button"
                className={styles.tokenGuideMedia}
                key={guide.src}
                onClick={(event) => openTokenGuide(guide, event)}
                aria-label={`Open step ${index + 1} larger: ${guide.caption}`}
              >
                <img src={guide.src} alt={guide.alt} />
                <span className={styles.tokenGuideExpandHint}>
                  Step {index + 1}: Tap to expand
                </span>
              </button>
            ))}
          </div>

          <div className={styles.instructions}>
            <ol>
              <li>
                In Beeper Desktop, open <strong>Settings → Integrations</strong>.
              </li>
              <li>
                Under <strong>Beeper Desktop API</strong>, turn on{" "}
                <strong>Allow connections</strong>.
              </li>
              <li>
                Under <strong>Approved connections</strong>, select the plus
                button to{" "}
                <strong>Create a new token for Beeper Desktop API</strong>.
              </li>
              <li>
                <strong>Allow sensitive actions</strong> lets the token send messages
                and modify your account. Enable it only if you want Message Lens to
                send replies, then create the token and paste it below.
              </li>
            </ol>
          </div>

          <p className={styles.supportNote}>
            <strong>Support note:</strong> Please do not ask the Beeper Developer
            Community for help using Message Lens. It is for people building
            integrations, not end-user support.
          </p>

          <div className={styles.formGroup}>
            <label htmlFor="token">API Token</label>
            <div className={styles.tokenInputWrapper}>
              <input
                id="token"
                type={showToken ? "text" : "password"}
                value={token}
                onChange={(e) => setToken(e.target.value)}
                placeholder="Paste your Beeper token"
                required
              />
              <button
                type="button"
                className={styles.toggleToken}
                onClick={() => setShowToken(!showToken)}
              >
                {showToken ? "Hide" : "Show"}
              </button>
            </div>
          </div>

          <details className={styles.manualAddressDetails}>
            <summary>Computer address</summary>
            <div className={styles.urlInputRow}>
              <input
                type="url"
                value={baseUrl}
                onChange={(e) => {
                  setBaseUrl(e.target.value);
                  setWasComputerFound(false);
                }}
                placeholder="http://localhost:23373"
                className={wasComputerFound ? styles.discoveredInput : undefined}
                required
              />
              <button
                type="button"
                className={styles.findComputerButton}
                onClick={handleFindComputer}
                disabled={isFindingComputer}
              >
                {isFindingComputer ? "Finding..." : "Find computer"}
              </button>
            </div>
          </details>

          <div className={styles.setupActions}>
            <button
              type="button"
              className={styles.cancelButton}
              onClick={() => setStep(2)}
              disabled={isFindingComputer}
            >
              Back
            </button>
            <button
              type="submit"
              className={styles.loginButton}
              disabled={!baseUrl.trim() || !token.trim() || isFindingComputer}
            >
              Connect
            </button>
          </div>

          <p className={styles.helpText}>
            Need to use the app away from home?{" "}
            <a
              href={TAILSCALE_SETUP_URL}
              target="_blank"
              rel="noreferrer"
              className={styles.helpLink}
            >
              Read the Tailscale setup guide
            </a>
            .
          </p>
        </section>
      )}
    </form>
    {selectedTokenGuideImage && createPortal(
      <div
        className={styles.tokenGuideOverlay}
        role="dialog"
        aria-modal="true"
        aria-label={`Beeper token guide: ${selectedTokenGuideImage.caption}`}
        onKeyDown={handleTokenGuideKeyDown}
      >
        <div
          className={styles.tokenGuideBackdrop}
          aria-hidden="true"
          onClick={closeTokenGuide}
        />
        <div className={styles.tokenGuideDialog}>
          <button
            type="button"
            ref={tokenGuideCloseButtonRef}
            className={styles.tokenGuideClose}
            onClick={closeTokenGuide}
            aria-label="Close token guide"
          >
            ×
          </button>
          <img
            src={selectedTokenGuideImage.src}
            alt={selectedTokenGuideImage.alt}
          />
        </div>
      </div>,
      document.body,
    )}
    </>
  );
}

type SettingsTab = "beeper" | "speech";

function BeeperSettingsPane({
  onSave,
  savedConfig,
}: {
  onSave: (baseUrl: string, token: string) => void;
  savedConfig?: { baseUrl: string; token: string } | null;
}) {
  const [baseUrl, setBaseUrl] = useState(
    savedConfig?.baseUrl || "http://localhost:23373",
  );
  const [token, setToken] = useState(savedConfig?.token || "");
  const [showToken, setShowToken] = useState(false);
  const [isFindingComputer, setIsFindingComputer] = useState(false);
  const [wasComputerFound, setWasComputerFound] = useState(false);
  const [discoveryProgress, setDiscoveryProgress] =
    useState<BeeperDiscoveryProgress | null>(null);
  const [discoveryError, setDiscoveryError] = useState<string | null>(null);

  const handleFindComputer = async () => {
    if (isFindingComputer) return;

    setIsFindingComputer(true);
    setDiscoveryProgress(null);
    setDiscoveryError(null);

    try {
      const result = await findBeeperDesktop(baseUrl, setDiscoveryProgress);
      if (result) {
        setBaseUrl(result.baseUrl);
        setWasComputerFound(true);
        setDiscoveryError(null);
      } else {
        setWasComputerFound(false);
        setDiscoveryError(
          "Could not find Beeper Desktop. Make sure it is open and Allow connections is enabled in Settings → Integrations.",
        );
      }
    } catch (err) {
      console.error("Failed to find Beeper Desktop:", err);
      setDiscoveryError("Could not scan this network from the browser.");
    } finally {
      setIsFindingComputer(false);
    }
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (baseUrl.trim() && token.trim()) {
      onSave(baseUrl.trim(), token.trim());
    }
  };

  return (
    <form onSubmit={handleSubmit} className={styles.modalBody}>
      <div className={styles.formGroup}>
        <label htmlFor="beeperBaseUrl">API Base URL</label>
        <div className={styles.urlInputRow}>
          <input
            id="beeperBaseUrl"
            type="url"
            value={baseUrl}
            onChange={(e) => {
              setBaseUrl(e.target.value);
              setWasComputerFound(false);
            }}
            placeholder="http://localhost:23373"
            className={wasComputerFound ? styles.discoveredInput : undefined}
            required
          />
          <button
            type="button"
            className={styles.findComputerButton}
            onClick={handleFindComputer}
            disabled={isFindingComputer}
          >
            {isFindingComputer ? "Finding..." : "Find computer"}
          </button>
        </div>
        <span className={styles.hint}>
          The ip and port where your Beeper Desktop app is running
        </span>
        {getDiscoveryStatusMessage(
          isFindingComputer,
          discoveryProgress,
          discoveryError,
        ) && (
          <span
            className={
              discoveryError ? styles.discoveryError : styles.discoveryStatus
            }
          >
            {getDiscoveryStatusMessage(
              isFindingComputer,
              discoveryProgress,
              discoveryError,
            )}
          </span>
        )}
      </div>

      <div className={styles.formGroup}>
        <label htmlFor="beeperToken">API Token</label>
        <div className={styles.tokenInputWrapper}>
          <input
            id="beeperToken"
            type={showToken ? "text" : "password"}
            value={token}
            onChange={(e) => setToken(e.target.value)}
            placeholder="Enter your API token"
            required
          />
          <button
            type="button"
            className={styles.toggleToken}
            onClick={() => setShowToken(!showToken)}
          >
            {showToken ? "Hide" : "Show"}
          </button>
        </div>
        <span className={styles.hint}>
          Paste an access token created in Beeper Desktop Settings → Integrations.
        </span>
      </div>

      <p className={styles.helpText}>
        Want to use Message Lens outside your home network?{" "}
        <a
          href={TAILSCALE_SETUP_URL}
          target="_blank"
          rel="noreferrer"
          className={styles.helpLink}
        >
          Open the Tailscale setup guide
        </a>
        .
      </p>

      <div className={styles.modalActions}>
        <button type="submit" className={styles.saveButton}>
          Save & Connect
        </button>
      </div>
    </form>
  );
}

function SpeechSettingsPane({
  onSave,
  speechConfig,
}: {
  onSave: (baseUrl: string, token: string, model: string) => void;
  speechConfig: SpeechApiConfig | null;
}) {
  const [baseUrl, setBaseUrl] = useState(speechConfig?.baseUrl || "");
  const [token, setToken] = useState(speechConfig?.token || "");
  const [selectedModel, setSelectedModel] = useState(speechConfig?.model || "");
  const [showToken, setShowToken] = useState(false);
  const [models, setModels] = useState<SpeechProviderModel[]>([]);
  const [isLoadingModels, setIsLoadingModels] = useState(false);
  const [modelsError, setModelsError] = useState<string | null>(null);

  const handleLoadModels = async () => {
    if (!baseUrl.trim() || !token.trim()) {
      setModelsError("Enter a base URL and token first.");
      return;
    }

    setIsLoadingModels(true);
    setModelsError(null);

    try {
      const nextModels = await listSpeechProviderModels({
        baseUrl: baseUrl.trim(),
        token: token.trim(),
      });
      setModels(nextModels);

      if (nextModels.length === 0) {
        setModelsError("No models were returned by this provider.");
      } else if (!nextModels.some((model) => model.id === selectedModel)) {
        setSelectedModel("");
      }
    } catch (error: any) {
      setModels([]);
      setModelsError(error?.message || "Failed to load models.");
    } finally {
      setIsLoadingModels(false);
    }
  };

  const handleModelSelect = (modelId: string) => {
    setSelectedModel(modelId);
    onSave(baseUrl.trim(), token.trim(), modelId);
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    onSave(baseUrl.trim(), token.trim(), selectedModel.trim());
  };

  return (
    <form onSubmit={handleSubmit} className={styles.modalBody}>
      <div className={styles.formGroup}>
        <label htmlFor="speechBaseUrl">Speech API Base URL</label>
        <input
          id="speechBaseUrl"
          type="url"
          value={baseUrl}
          onChange={(e) => setBaseUrl(e.target.value)}
          placeholder="Enter the provider endpoint"
          required
        />
        <span className={styles.hint}>
          OpenAI-compatible API root. Models are loaded from `/models`.
        </span>
      </div>

      <div className={styles.formGroup}>
        <label htmlFor="speechToken">Speech API Token</label>
        <div className={styles.tokenInputWrapper}>
          <input
            id="speechToken"
            type={showToken ? "text" : "password"}
            value={token}
            onChange={(e) => setToken(e.target.value)}
            placeholder="Enter provider token"
            required
          />
          <button
            type="button"
            className={styles.toggleToken}
            onClick={() => setShowToken(!showToken)}
          >
            {showToken ? "Hide" : "Show"}
          </button>
        </div>
        <span className={styles.hint}>
          Used to fetch available models and for later transcription requests.
        </span>
      </div>

      <div className={styles.modalActions}>
        <button type="submit" className={styles.saveButton}>
          Save Settings
        </button>
        <button
          type="button"
          className={styles.cancelButton}
          onClick={handleLoadModels}
          disabled={isLoadingModels}
        >
          {isLoadingModels ? "Loading Models..." : "Load Models"}
        </button>
      </div>

      <div className={styles.modelSection}>
        <div className={styles.modelSectionHeader}>
          <h3>Available Models</h3>
          {selectedModel && (
            <span className={styles.selectedModel}>Selected: {selectedModel}</span>
          )}
        </div>

        {modelsError && <p className={styles.inlineError}>{modelsError}</p>}

        {models.length === 0 && !modelsError && (
          <p className={styles.emptyState}>
            Load models to choose the speech-to-text model.
          </p>
        )}

        {models.length > 0 && (
          <div className={styles.modelList}>
            {models.map((model) => (
              <button
                key={model.id}
                type="button"
                className={`${styles.modelItem} ${
                  selectedModel === model.id ? styles.modelItemSelected : ""
                }`}
                onClick={() => handleModelSelect(model.id)}
              >
                <span className={styles.modelName}>{model.id}</span>
                <span className={styles.modelMeta}>
                  {model.owned_by || "provider model"}
                </span>
              </button>
            ))}
          </div>
        )}
      </div>
    </form>
  );
}

// Settings Modal Component (for modal overlay use)
function SettingsModal({
  onSave,
  onSaveSpeech,
  apiConfig,
  speechConfig,
  onClose,
}: {
  onSave: (baseUrl: string, token: string) => void;
  onSaveSpeech: (baseUrl: string, token: string, model: string) => void;
  apiConfig: { baseUrl: string; token: string } | null;
  speechConfig: SpeechApiConfig | null;
  onClose: () => void;
}) {
  const [activeTab, setActiveTab] = useState<SettingsTab>("beeper");

  return (
    <div className={styles.modalOverlay} onClick={onClose}>
      <div className={styles.modalWide} onClick={(e) => e.stopPropagation()}>
        <div className={styles.modalHeader}>
          <h2>Settings</h2>
          <button className={styles.modalClose} onClick={onClose}>
            &times;
          </button>
        </div>

        <div className={styles.settingsTabs}>
          <button
            type="button"
            className={`${styles.settingsTab} ${
              activeTab === "beeper" ? styles.settingsTabActive : ""
            }`}
            onClick={() => setActiveTab("beeper")}
          >
            Beeper
          </button>
          <button
            type="button"
            className={`${styles.settingsTab} ${
              activeTab === "speech" ? styles.settingsTabActive : ""
            }`}
            onClick={() => setActiveTab("speech")}
          >
            Speech
          </button>
        </div>

        {activeTab === "beeper" ? (
          <BeeperSettingsPane onSave={onSave} savedConfig={apiConfig} />
        ) : (
          <SpeechSettingsPane onSave={onSaveSpeech} speechConfig={speechConfig} />
        )}

        <div className={styles.modalFooterActions}>
          <button
            type="button"
            className={styles.cancelButton}
            onClick={onClose}
          >
            Close
          </button>
        </div>
      </div>
    </div>
  );
}

// Messages View Component
function MessagesView({
  chatId,
  chatTitle,
  chatAccountId,
  apiConfig,
  onBack,
  onSendMessage,
  scrollToBottomRef,
}: {
  chatId: string | null;
  chatTitle: string;
  chatAccountId?: string;
  apiConfig: { baseUrl: string; token: string } | null;
  onBack: () => void;
  onSendMessage: (content: string, replyToMessageID?: string) => void;
  scrollToBottomRef?: React.MutableRefObject<(() => void) | null>;
}) {
  const [messages, setMessages] = useState<any[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [hasNewMessages, setHasNewMessages] = useState(false);
  const messageListRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const prevMessagesLengthRef = useRef(0);
  const [replyTarget, setReplyTarget] = useState<{
    id: string;
    senderName: string;
  } | null>(null);

  // Auto-scroll to bottom when messages load
  const scrollToBottom = (smooth = false) => {
    if (messageListRef.current) {
      messageListRef.current.scrollTo({
        top: messageListRef.current.scrollHeight,
        behavior: smooth ? "smooth" : "auto",
      });
      setHasNewMessages(false);
    }
  };

  // Expose scroll function to parent via ref
  useEffect(() => {
    if (scrollToBottomRef) {
      scrollToBottomRef.current = () => scrollToBottom(true);
    }
    return () => {
      if (scrollToBottomRef) {
        scrollToBottomRef.current = null;
      }
    };
  }, [scrollToBottomRef]);

  // Load messages
  useEffect(() => {
    if (chatId) {
      loadMessages();
      prevMessagesLengthRef.current = 0;
      setHasNewMessages(false);
      setReplyTarget(null);
    }
  }, [chatId]);

  // Auto-scroll to bottom when messages change and we're at the bottom
  useEffect(() => {
    if (messages.length === 0) return;

    // Check if we were already at the bottom or if this is first load
    const isAtBottom =
      messageListRef.current &&
      messageListRef.current.scrollHeight -
        messageListRef.current.scrollTop -
        messageListRef.current.clientHeight <
        100;

    if (isAtBottom || prevMessagesLengthRef.current === 0) {
      // Scroll to bottom on initial load or if we were at bottom
      setTimeout(() => scrollToBottom(), 100);
    } else if (messages.length > prevMessagesLengthRef.current) {
      // New message arrived while scrolled up - show badge
      setHasNewMessages(true);
    }

    prevMessagesLengthRef.current = messages.length;
  }, [messages.length]);

  async function loadMessages() {
    if (!chatId) return;

    setIsLoading(true);
    setError(null);

    try {
      const config = apiConfig?.token ? apiConfig : await getApiConfig();
      if (!config?.token) {
        setError("Not authenticated");
        return;
      }

      const { BeeperClient } = await import("../services");
      const client = new BeeperClient(config);
      const result = await client.listMessages(chatId);
      setMessages(result.messages.reverse()); // Oldest first for display
    } catch (err) {
      console.error("Failed to load messages:", err);
      setError("Failed to load messages");
    } finally {
      setIsLoading(false);
    }
  }

  const handleSubmit = (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const input = e.currentTarget.elements.namedItem(
      "message",
    ) as HTMLInputElement;
    if (input.value.trim()) {
      onSendMessage(input.value.trim(), replyTarget?.id);
      input.value = "";
      setReplyTarget(null);
    }
  };

  const startReply = (msg: any) => {
    setReplyTarget({
      id: msg.id,
      senderName: msg.isSender ? "your message" : msg.senderName || "message",
    });
    inputRef.current?.focus();
  };

  const formatTime = (timestamp: string) => {
    return new Date(timestamp).toLocaleTimeString([], {
      hour: "2-digit",
      minute: "2-digit",
    });
  };

  // Get message preview text based on type
  const getMessageContent = (msg: any) => {
    const baseUrl = apiConfig?.baseUrl || "http://localhost:23373";

    // Text message
    if (msg.text && msg.text.trim()) {
      return formatMessageText(msg);
    }

    // Media message - show type indicator
    const attachment = msg.attachments?.[0];
    if (attachment) {
      switch (msg.type) {
        case "IMAGE":
        case "VIDEO":
          if (attachment.srcURL) {
            return `::image:${buildBeeperAssetUrl(baseUrl, attachment.srcURL)}`;
          }
          return "[Image]";
        case "VOICE":
        case "AUDIO":
          if (attachment.isVoiceNote) {
            return "[Voice note]";
          }
          return "[Audio]";
        case "FILE":
          return `[File: ${attachment.filename || "attachment"}]`;
        case "STICKER":
          return "[Sticker]";
        case "LOCATION":
          return "[Location]";
        default:
          return "[Media]";
      }
    }

    // Notice/system message
    if (msg.type === "NOTICE") {
      return formatMessageText(msg) || "[Notice]";
    }

    // Reaction
    if (msg.type === "REACTION") {
      return "[Reaction]";
    }

    return "[Media]";
  };

  return (
    <div className={styles.messages}>
      <div className={styles.threadHeader}>
        <button className={styles.threadBack} onClick={onBack}>
          <span aria-hidden="true">‹</span> Inbox
        </button>
        <span className={styles.threadTitle}>{chatTitle}</span>
        {chatAccountId && (
          <span className={styles.inboxTag}>
            {getPlatformTag(chatAccountId)}
          </span>
        )}
      </div>

      {isLoading ? (
        <div className={styles.loading}>Loading messages...</div>
      ) : error ? (
        <div className={styles.errorState}>{error}</div>
      ) : (
        <>
          {/* New messages badge */}
          {hasNewMessages && (
            <button
              className={styles.newMessagesBadge}
              onClick={() => scrollToBottom(true)}
            >
              New messages ▼
            </button>
          )}

          <div className={styles.messageList} ref={messageListRef}>
            {messages.length === 0 ? (
              <p className={styles.emptyState}>No messages yet</p>
            ) : (
              messages.map((msg) => {
                const content = getMessageContent(msg);
                const isImage = content.startsWith("::image:");
                // Outgoing bubbles are already right-aligned; naming them
                // costs a line and reads oddly, so only the clock is shown.
                const senderLabel = msg.isSender
                  ? null
                  : msg.senderName || "Unknown";

                return (
                  <div
                    key={msg.id}
                    className={`${styles.bubbleRow} ${
                      msg.isSender ? styles.bubbleRowOut : styles.bubbleRowIn
                    }`}
                  >
                    <div
                      className={`${styles.bubble} ${
                        msg.isSender ? styles.outgoing : styles.incoming
                      }`}
                    >
                      <span
                        className={`${styles.bubbleMeta} ${
                          senderLabel ? "" : styles.bubbleMetaTimeOnly
                        }`}
                      >
                        {senderLabel && (
                          <span className={styles.sender}>{senderLabel}</span>
                        )}
                        <span className={styles.time}>
                          {formatTime(msg.timestamp)}
                        </span>
                      </span>
                      {isImage ? (
                        <MessageMedia
                          assetUrl={content.replace("::image:", "")}
                          token={apiConfig?.token ?? undefined}
                          baseUrl={apiConfig?.baseUrl}
                        />
                      ) : (
                        <p className={styles.content}>{content}</p>
                      )}
                      <div className={styles.bubbleActions}>
                        {msg.reactions?.length ? (
                          <span className={styles.msgStatus}>+reactions</span>
                        ) : (
                          <span />
                        )}
                        <button
                          type="button"
                          className={styles.replyAction}
                          onClick={() => startReply(msg)}
                          aria-label={`Reply to ${senderLabel ?? "this message"}`}
                        >
                          Reply
                        </button>
                      </div>
                    </div>
                  </div>
                );
              })
            )}
          </div>

          <form className={styles.composer} onSubmit={handleSubmit}>
            {replyTarget && (
              <div className={styles.replyBanner}>
                <span>
                  Replying to <strong>{replyTarget.senderName}</strong>
                </span>
                <button
                  type="button"
                  className={styles.replyCancel}
                  onClick={() => setReplyTarget(null)}
                  aria-label="Cancel reply"
                >
                  ×
                </button>
              </div>
            )}
            <div className={styles.inputArea}>
              <input
                ref={inputRef}
                name="message"
                type="text"
                placeholder="Type a message..."
                className={styles.input}
              />
              <button type="submit" className={styles.sendButton}>
                Send
              </button>
            </div>
          </form>
        </>
      )}
    </div>
  );
}

// Format logs for clipboard copy
function formatLogsForClipboard(logs: LogEntry[]): string {
  return logs
    .map((log) => {
      const timestamp = formatTimestamp(log.timestamp);
      const icon = getLogIconStatic(log.type);
      let line = `${timestamp} ${icon} ${log.message}`;
      if (log.details) {
        line += `\n${log.details}`;
      }
      return line;
    })
    .join("\n");
}

function getLogIconStatic(type: LogEntry["type"]): string {
  switch (type) {
    case "api-request":
      return ">";
    case "api-response":
      return "<";
    case "api-error":
      return "!";
    case "cors":
      return "[X]";
    default:
      return "*";
  }
}

// Debug Logs Panel Component
function DebugLogsPanel({
  logs,
  onClose,
  getLogTypeClass,
  getLogIcon,
}: {
  logs: LogEntry[];
  onClose: () => void;
  getLogTypeClass: (type: LogEntry["type"]) => string;
  getLogIcon: (type: LogEntry["type"]) => string;
}) {
  const logsEndRef = useRef<HTMLDivElement>(null);
  const debugContentRef = useRef<HTMLDivElement>(null);
  const [autoScroll, setAutoScroll] = useState(true);
  const [copySuccess, setCopySuccess] = useState(false);

  const scrollToBottom = (smooth = false) => {
    logsEndRef.current?.scrollIntoView({
      behavior: smooth ? "smooth" : "auto",
    });
  };

  const handleScroll = () => {
    if (!debugContentRef.current) return;

    const { scrollTop, scrollHeight, clientHeight } = debugContentRef.current;
    const isAtBottom = scrollHeight - scrollTop - clientHeight < 50;

    setAutoScroll(isAtBottom);
  };

  const handleCopy = async () => {
    const text = formatLogsForClipboard(logs);
    try {
      await navigator.clipboard.writeText(text);
      setCopySuccess(true);
      setTimeout(() => setCopySuccess(false), 2000);
    } catch (err) {
      console.error("Failed to copy logs:", err);
    }
  };

  useEffect(() => {
    if (autoScroll) {
      scrollToBottom(true);
    }
  }, [logs.length, autoScroll]);

  return (
    <div className={styles.debugPanel}>
      <div className={styles.debugHeader}>
        <span className={styles.debugTitle}>Debug Console</span>
        <div className={styles.debugActions}>
          <button
            className={`${styles.debugCopy} ${copySuccess ? styles.debugCopySuccess : ""}`}
            onClick={handleCopy}
            title="Copy all logs to clipboard"
          >
            {copySuccess ? "✓ Copied" : "Copy all"}
          </button>
          {!autoScroll && (
            <button
              className={styles.debugScrollBtn}
              onClick={() => {
                setAutoScroll(true);
                scrollToBottom(true);
              }}
              title="Resume auto-scroll"
            >
              ↓ Auto
            </button>
          )}
          <button
            className={styles.debugClear}
            onClick={() => (globalLogs.length = 0)}
          >
            Clear
          </button>
          <button className={styles.debugClose} onClick={onClose}>
            Close
          </button>
        </div>
      </div>
      <div
        className={styles.debugContent}
        ref={debugContentRef}
        onScroll={handleScroll}
      >
        {logs.length === 0 ? (
          <div className={styles.debugEmpty}>No logs yet</div>
        ) : (
          logs.map((log) => (
            <div
              key={log.id}
              className={`${styles.debugEntry} ${getLogTypeClass(log.type)}`}
            >
              <span className={styles.logTime}>
                {formatTimestamp(log.timestamp)}
              </span>
              <span className={styles.logIcon}>{getLogIcon(log.type)}</span>
              <span className={styles.logMessage}>{log.message}</span>
              {log.details && (
                <pre className={styles.logDetails}>{log.details}</pre>
              )}
            </div>
          ))
        )}
        <div ref={logsEndRef} />
      </div>
      <div className={styles.debugFooter}>
        <span>{logs.length} log entries</span>
        <span>{autoScroll ? "Auto-scrolling" : "Scroll paused"}</span>
      </div>
    </div>
  );
}
