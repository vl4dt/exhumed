// Feature: web-app, Property 31: Rendered data tables carry a caption and scoped header cells
// **Validates: Requirements 14.6**
import { cleanup, render } from '@testing-library/react';
import fc from 'fast-check';
import { afterEach, describe, it } from 'vitest';
import { RowPreview } from '../../src/components/RowPreview.js';
import { assertAccessibleTables } from '../report-view/table-a11y.js';
import { arbTablePreview } from './arbitraries.js';

afterEach(cleanup);

describe('RowPreview tables', () => {
  it('renders a caption, scoped column headers and matching row widths', () => {
    fc.assert(
      fc.property(arbTablePreview, fc.option(fc.string(), { nil: undefined }), (preview, name) => {
        try {
          const { container } =
            name === undefined
              ? render(<RowPreview preview={preview} />)
              : render(<RowPreview preview={preview} tableName={name} />);
          assertAccessibleTables(container);
        } finally {
          cleanup();
        }
      }),
      { numRuns: 100 },
    );
  });
});
