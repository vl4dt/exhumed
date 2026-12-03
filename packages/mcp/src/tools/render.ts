import { renderReportText } from '@exhumed/core';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import type { RenderInput } from '../schemas.js';

/**
 * Renders an already-validated report as text. Calls `renderReportText`
 * once and returns its value unmodified as the sole text block. Registered
 * wrapped in `withErrorBoundary`.
 */
export function handleRender(input: RenderInput): Promise<CallToolResult> {
  const text = renderReportText(input.report);
  return Promise.resolve({ content: [{ type: 'text', text }] });
}
