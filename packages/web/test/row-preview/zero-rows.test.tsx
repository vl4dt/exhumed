// Example test for requirement 11.7: a table with no rows still shows its caption and headers,
// plus the no-rows note.
import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { RowPreview } from '../../src/components/RowPreview.js';
import { sliceTablePreview } from '../../src/model/table-preview.js';
import { strings } from '../../src/strings.js';

afterEach(cleanup);

describe('RowPreview with a zero-row table', () => {
  it('shows the no-rows note and keeps the caption and column headers', () => {
    const preview = sliceTablePreview(
      { columns: [{ name: 'id' }, { name: 'name' }], rows: [] },
      null,
    );
    const { container } = render(<RowPreview preview={preview} />);

    expect(container.textContent).toContain(strings.preview.noRows);
    expect(container.querySelector('caption')?.textContent).toBe(strings.preview.caption(0, 0));
    const headers = Array.from(container.querySelectorAll('thead th')).map((th) => th.textContent);
    expect(headers).toEqual([strings.preview.deletedColumn, 'id', 'name']);
    expect(container.querySelectorAll('tbody tr')).toHaveLength(0);
  });
});
