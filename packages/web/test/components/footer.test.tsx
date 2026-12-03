// Footer component (requirement 1.6).
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { App } from '../../src/components/App.js';
import { Footer } from '../../src/components/Footer.js';
import { strings } from '../../src/strings.js';
import type { createWorkerClient } from '../../src/worker/client.js';

afterEach(cleanup);

const EXACT = 'Files are processed in this browser and are not uploaded.';

describe('Footer', () => {
  it('renders the exact local-only text', () => {
    const { container } = render(<Footer />);
    expect(strings.footer.localOnly).toBe(EXACT);
    expect(container.querySelector('footer')?.textContent).toBe(EXACT);
  });

  it('is a contentinfo landmark', () => {
    render(<Footer />);
    expect(screen.getByRole('contentinfo').textContent).toBe(EXACT);
  });

  it('is shown by App in the idle phase', () => {
    const createClient: typeof createWorkerClient = () => ({
      run: vi.fn(),
      requestPreview: vi.fn(),
      cancel: vi.fn(),
    });
    const { container } = render(<App createClient={createClient} />);
    expect(screen.getByText(EXACT)).toBeTruthy();
    expect(container.querySelector('footer')?.textContent).toBe(EXACT);
  });
});
