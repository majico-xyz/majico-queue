/**
 * Optional file logging for the worker. When enabled, worker stdout/stderr are
 * also written to a log file with human-readable timestamps for debugging.
 */
import fs from "node:fs";
import path from "node:path";
const LOG_DIR = "logs";
const LOG_FILE = "worker.log";
/** Format as local time YYYY-MM-DD HH:mm:ss for readability. */
function timestamp() {
    const d = new Date();
    const y = d.getFullYear();
    const mo = String(d.getMonth() + 1).padStart(2, "0");
    const day = String(d.getDate()).padStart(2, "0");
    const h = String(d.getHours()).padStart(2, "0");
    const min = String(d.getMinutes()).padStart(2, "0");
    const s = String(d.getSeconds()).padStart(2, "0");
    return `${y}-${mo}-${day} ${h}:${min}:${s}`;
}
let logStream = null;
/**
 * Start writing worker logs to logs/worker.log with a timestamp prefix on each line.
 * Call once when the worker starts (e.g. in startWorker()). Logs continue to go to stdout/stderr.
 */
export function setupWorkerLogging() {
    if (logStream)
        return;
    const root = process.cwd();
    const dir = path.join(root, LOG_DIR);
    const filePath = path.join(dir, LOG_FILE);
    try {
        if (!fs.existsSync(dir)) {
            fs.mkdirSync(dir, { recursive: true });
        }
        logStream = fs.createWriteStream(filePath, { flags: "a" });
    }
    catch (err) {
        console.warn("[worker-log] file logging disabled:", err);
        return;
    }
    const prefix = () => `[${timestamp()}] `;
    const originalLog = console.log;
    const originalWarn = console.warn;
    const originalError = console.error;
    console.log = (...args) => {
        const line = prefix() +
            args
                .map((a) => (typeof a === "string" ? a : JSON.stringify(a)))
                .join(" ") +
            "\n";
        logStream?.write(line);
        originalLog.apply(console, args);
    };
    console.warn = (...args) => {
        const line = prefix() +
            args
                .map((a) => (typeof a === "string" ? a : JSON.stringify(a)))
                .join(" ") +
            "\n";
        logStream?.write(line);
        originalWarn.apply(console, args);
    };
    console.error = (...args) => {
        const line = prefix() +
            args
                .map((a) => (typeof a === "string" ? a : JSON.stringify(a)))
                .join(" ") +
            "\n";
        logStream?.write(line);
        originalError.apply(console, args);
    };
}
