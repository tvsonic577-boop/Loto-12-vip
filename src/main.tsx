import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App.tsx';
import './index.css';

// Guard console methods against circular structure serialization errors in embedded iframe loggers
function safeSerialize(value: unknown, seen = new WeakSet<object>()): unknown {
  if (value === null || typeof value !== 'object') {
    return value;
  }
  if (value instanceof Error) {
    return {
      name: value.name,
      message: value.message,
      code: (value as { code?: string }).code,
    };
  }
  if (seen.has(value)) {
    return '[Circular]';
  }
  seen.add(value);
  if (Array.isArray(value)) {
    return value.slice(0, 20).map((item) => safeSerialize(item, seen));
  }
  const out: Record<string, unknown> = {};
  const keys = Object.keys(value as Record<string, unknown>).slice(0, 30);
  for (const key of keys) {
    try {
      out[key] = safeSerialize((value as Record<string, unknown>)[key], seen);
    } catch {
      out[key] = '[Unreadable]';
    }
  }
  return out;
}

if (typeof window !== 'undefined') {
  (['log', 'info', 'warn', 'error'] as const).forEach((level) => {
    const original = console[level].bind(console);
    console[level] = (...args: unknown[]) => {
      try {
        original(...args.map((arg) => (typeof arg === 'object' && arg !== null ? safeSerialize(arg) : arg)));
      } catch {
        // Ignore logging transport errors
      }
    };
  });
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
