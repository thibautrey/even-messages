import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  clearDebugLogs,
  formatDebugLogLine,
  getDebugLogs,
  subscribeDebugLogs,
  type DebugEntry,
  type DebugScope,
} from "../utils/debugLog";
import styles from "./DebugConsole.module.css";

const SCOPES: { id: DebugScope; label: string }[] = [
  { id: "glasses", label: "Glasses app" },
  { id: "web", label: "Web UI" },
];

function timestamp(entry: DebugEntry): string {
  const date = new Date(entry.at);
  return (
    date.toLocaleTimeString("en-GB", { hour12: false }) +
    "." +
    String(date.getMilliseconds()).padStart(3, "0")
  );
}

export function DebugConsole({ onClose }: { onClose: () => void }) {
  const [scope, setScope] = useState<DebugScope>("glasses");
  const [logs, setLogs] = useState<Record<DebugScope, DebugEntry[]>>(() => ({
    glasses: getDebugLogs("glasses"),
    web: getDebugLogs("web"),
  }));
  const [onlyProblems, setOnlyProblems] = useState(false);
  const [autoScroll, setAutoScroll] = useState(true);
  const [copyState, setCopyState] = useState<"idle" | "copied" | "failed">(
    "idle",
  );
  const bodyRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const unsubscribe = subscribeDebugLogs(() => {
      setLogs({
        glasses: getDebugLogs("glasses"),
        web: getDebugLogs("web"),
      });
    });
    return unsubscribe;
  }, []);

  const visible = useMemo(() => {
    const entries = logs[scope];
    const filtered = onlyProblems
      ? entries.filter((entry) => entry.level === "warn" || entry.level === "error")
      : entries;
    // Newest last, like a terminal.
    return filtered.slice(-300);
  }, [logs, scope, onlyProblems]);

  useEffect(() => {
    if (!autoScroll) return;
    const node = bodyRef.current;
    if (node) node.scrollTop = node.scrollHeight;
  }, [visible.length, autoScroll, scope]);

  const handleScroll = () => {
    const node = bodyRef.current;
    if (!node) return;
    const atBottom =
      node.scrollHeight - node.scrollTop - node.clientHeight < 40;
    setAutoScroll(atBottom);
  };

  const handleCopy = useCallback(async () => {
    const text = visible.map(formatDebugLogLine).join("\n");
    try {
      await navigator.clipboard.writeText(text);
      setCopyState("copied");
    } catch {
      setCopyState("failed");
    }
    setTimeout(() => setCopyState("idle"), 2000);
  }, [visible]);

  const handleClear = () => {
    clearDebugLogs(scope);
    setLogs({
      glasses: getDebugLogs("glasses"),
      web: getDebugLogs("web"),
    });
  };

  return (
    <div className={styles.overlay} onClick={onClose}>
      <div
        className={styles.panel}
        role="dialog"
        aria-label="Message Lens debug console"
        onClick={(event) => event.stopPropagation()}
      >
        <div className={styles.header}>
          <span className={styles.title}>Debug console</span>
          <div className={styles.tabs} role="tablist">
            {SCOPES.map((item) => (
              <button
                key={item.id}
                type="button"
                role="tab"
                aria-selected={scope === item.id}
                className={`${styles.tab} ${scope === item.id ? styles.tabActive : ""}`}
                onClick={() => setScope(item.id)}
              >
                {item.label}
                <span className={styles.count}>({logs[item.id].length})</span>
              </button>
            ))}
          </div>
          <div className={styles.actions}>
            {scope === "glasses" && (
              <>
                <button
                  type="button"
                  className={styles.action}
                  onClick={() => {
                    window.dispatchEvent(
                      new Event("message-lens:retry-glasses"),
                    );
                  }}
                  title="Close the page, then recreate it and redraw the glasses"
                >
                  Relaunch glasses
                </button>
                <button
                  type="button"
                  className={styles.action}
                  onClick={() => {
                    window.dispatchEvent(
                      new Event("message-lens:device-status"),
                    );
                  }}
                  title="Log the current glasses connection state"
                >
                  Device info
                </button>
                <button
                  type="button"
                  className={styles.action}
                  onClick={() => {
                    window.dispatchEvent(
                      new Event("message-lens:probe-startup"),
                    );
                  }}
                  title="Try every known start-up page layout once"
                >
                  Probe layouts
                </button>
              </>
            )}
            <button
              type="button"
              className={`${styles.action} ${onlyProblems ? styles.actionOn : ""}`}
              onClick={() => setOnlyProblems((value) => !value)}
              title="Show warnings and errors only"
            >
              {onlyProblems ? "Problems" : "All"}
            </button>
            <button
              type="button"
              className={styles.action}
              onClick={handleCopy}
              title="Copy the visible tab to the clipboard"
            >
              {copyState === "copied"
                ? "Copied"
                : copyState === "failed"
                  ? "Copy failed"
                  : "Copy"}
            </button>
            <button
              type="button"
              className={styles.action}
              onClick={handleClear}
            >
              Clear
            </button>
            <button
              type="button"
              className={styles.action}
              onClick={onClose}
              aria-label="Close debug console"
            >
              Close
            </button>
          </div>
        </div>

        <div
          className={styles.body}
          ref={bodyRef}
          onScroll={handleScroll}
          data-testid="debug-console-body"
        >
          {visible.length === 0 ? (
            <div className={styles.empty}>
              {onlyProblems
                ? "No warnings or errors in this tab"
                : "No logs captured yet"}
            </div>
          ) : (
            visible.map((entry) => (
              <div key={entry.id} className={styles.entry}>
                <span className={styles.time}>{timestamp(entry)}</span>
                <span className={styles[`level${capitalize(entry.level)}`]}>
                  {entry.level.toUpperCase()}
                </span>
                <span className={styles.source}>[{entry.source}]</span>
                <span className={styles.message}>{entry.message}</span>
                {entry.details && (
                  <pre className={styles.details}>{entry.details}</pre>
                )}
              </div>
            ))
          )}
        </div>

        <div className={styles.footer}>
          <span>
            {visible.length} shown · glasses {logs.glasses.length} · web{" "}
            {logs.web.length}
          </span>
          <span>{autoScroll ? "Following output" : "Scroll paused"}</span>
        </div>
      </div>
    </div>
  );
}

function capitalize(value: string): string {
  return value.charAt(0).toUpperCase() + value.slice(1);
}
