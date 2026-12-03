import { renderAccessFileReportText, renderReportText } from '@exhumed/core';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import type { RenderInput } from '../schemas.js';

/**
 * Renders an already-validated report as text. Calls `renderReportText`
 * (DBF) or `renderAccessFileReportText` (schemaVersion 2) once and returns
 * its value unmodified as the sole text block. Registered
 * wrapped in `withErrorBoundary`.
 */
export function handleRender(input: RenderInput): Promise<CallToolResult> {
  const { report } = input;
  if (report.schemaVersion === 2) {
    return Promise.resolve({
      content: [{ type: 'text', text: renderAccessFileReportText(report) }],
    });
  }
  const text = renderReportText(report);
  return Promise.resolve({ content: [{ type: 'text', text }] });
}
