export interface Diagnostic {
  /** Stable SCREAMING_SNAKE code, e.g. DBF_HEADER_TRUNCATED. Public API. */
  code: string;
  /** Human-readable, dry. */
  message: string;
  /** Absolute byte offset into the original input where the problem starts. */
  offset: number;
  /** What the format requires. */
  expected: string;
  /** What the buffer contained. */
  found: string;
}

export type ParseResult<T> =
  | { ok: true; value: T; warnings: Diagnostic[] }
  | { ok: false; error: Diagnostic; warnings: Diagnostic[] };
