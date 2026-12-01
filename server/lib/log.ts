// Tiny structured logger. Never pass secrets in `meta`; redact() scrubs known token shapes anyway.
const SECRET_RE = /(l7_[a-f0-9]{16,}|Bearer\s+[A-Za-z0-9._-]+)/g;
export const redact = (s: string) => s.replace(SECRET_RE, '[redacted]');

function out(level: string, msg: string, meta?: Record<string, unknown>) {
  const line = JSON.stringify({ t: new Date().toISOString(), level, msg, ...(meta ?? {}) });
  (level === 'error' ? console.error : console.log)(redact(line));
}

export const log = {
  info: (msg: string, meta?: Record<string, unknown>) => out('info', msg, meta),
  warn: (msg: string, meta?: Record<string, unknown>) => out('warn', msg, meta),
  error: (msg: string, meta?: Record<string, unknown>) => out('error', msg, meta),
};
