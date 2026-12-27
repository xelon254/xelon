import type { LogFields, Logger } from "./types";

function write(
  level: "info" | "warn" | "error",
  base: LogFields,
  event: string,
  fields?: LogFields,
): void {
  const entry = {
    ts: new Date().toISOString(),
    level,
    event,
    ...base,
    ...fields,
  };
  const line = JSON.stringify(entry);
  if (level === "error") {
    console.error(line);
  } else if (level === "warn") {
    console.warn(line);
  } else {
    console.info(line);
  }
}

export function createLogger(base: LogFields = {}): Logger {
  return {
    info(event, fields) {
      write("info", base, event, fields);
    },
    warn(event, fields) {
      write("warn", base, event, fields);
    },
    error(event, fields) {
      write("error", base, event, fields);
    },
  };
}

export function silentLogger(): Logger {
  return {
    info() {},
    warn() {},
    error() {},
  };
}
