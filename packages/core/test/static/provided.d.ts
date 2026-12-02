// Types for values supplied by vitest.global-setup.ts through provide/inject.
import 'vitest';

declare module 'vitest' {
  export interface ProvidedContext {
    /** Text of packages/core/package.json. */
    packageJsonText: string;
    /** Path relative to packages/core, forward slashes, to file text. */
    srcFiles: Record<string, string>;
    testFiles: Record<string, string>;
    /** Text of design.md section 8 (Diagnostic Code Inventory). */
    designSection8: string;
  }
}
