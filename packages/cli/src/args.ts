import { parseArgs } from 'node:util';

export interface CliOptions {
  outDir: string | undefined;
  force: boolean;
  help: boolean;
  version: boolean;
}

export type CliArgsResult =
  | { ok: true; targetFile: string; options: CliOptions }
  | { ok: true; options: CliOptions; mode: 'help' | 'version' }
  | { ok: false; reason: string };

/**
 * Parses the command line. Never throws: the one throw source, `parseArgs`,
 * is caught and reported as a plain-text reason.
 */
export function parseCliArgs(argv: readonly string[]): CliArgsResult {
  let parsed;
  try {
    parsed = parseArgs({
      args: [...argv],
      allowPositionals: true,
      strict: true,
      options: {
        'out-dir': { type: 'string' },
        force: { type: 'boolean' },
        help: { type: 'boolean' },
        version: { type: 'boolean' },
      },
    });
  } catch (error: unknown) {
    const detail = error instanceof Error ? error.message : String(error);
    return { ok: false, reason: `Arguments could not be read. ${detail}` };
  }

  const { values, positionals } = parsed;
  const options: CliOptions = {
    outDir: values['out-dir'],
    force: values.force === true,
    help: values.help === true,
    version: values.version === true,
  };

  if (options.help) return { ok: true, mode: 'help', options };
  if (options.version) return { ok: true, mode: 'version', options };

  const [targetFile] = positionals;
  if (positionals.length !== 1 || targetFile === undefined) {
    return {
      ok: false,
      reason: `Expected exactly one input file. Found ${positionals.length}.`,
    };
  }
  return { ok: true, targetFile, options };
}
