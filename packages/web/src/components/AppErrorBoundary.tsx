// Top-level error boundary (requirement 17.7). A render failure shows a fixed message, a
// recovery button, and the raw exception text only inside the closed technical-detail control.
import { Component, Fragment } from 'react';
import type { ReactNode } from 'react';
import { describeThrown } from '../model/describe-thrown.js';
import { strings } from '../strings.js';
import { ErrorDetail } from './ErrorDetail.js';
import { Footer } from './Footer.js';

interface Props {
  children?: ReactNode;
}

interface State {
  failed: boolean;
  /** The thrown value, kept as given; it is described only when rendering the fallback. */
  thrown: unknown;
  /** Bumped on recovery so the wrapped tree remounts with fresh state. */
  generation: number;
}

export class AppErrorBoundary extends Component<Props, State> {
  override state: State = { failed: false, thrown: undefined, generation: 0 };

  static getDerivedStateFromError(thrown: unknown): Partial<State> {
    return { failed: true, thrown };
  }

  override componentDidCatch(thrown: unknown): void {
    // The state already holds the value. Nothing is logged or sent anywhere.
    this.setState({ thrown });
  }

  private readonly startOver = (): void => {
    this.setState((prev) => ({
      failed: false,
      thrown: undefined,
      generation: prev.generation + 1,
    }));
  };

  override render(): ReactNode {
    const { failed, thrown, generation } = this.state;
    if (!failed) return <Fragment key={generation}>{this.props.children}</Fragment>;
    return (
      <div className="app-shell">
        <header className="app-header">
          <h1 className="app-header__title">{strings.app.title}</h1>
        </header>
        <main className="app-main">
          <div role="alert">
            <p>{strings.errors.unexpected}</p>
          </div>
          <ErrorDetail detail={describeThrown(thrown)} />
          <button type="button" onClick={this.startOver}>
            {strings.intake.startOverButton}
          </button>
        </main>
        <Footer />
      </div>
    );
  }
}
