import { Component, type ReactNode } from 'react'
import { Sheet } from './Sheet'

/** A screen whose code can't be downloaded fails on its own, instead of taking SOS and the recording down with it. */
export class LoadGuard extends Component<{ title: string; onClose: () => void; children: ReactNode }, { failed: boolean }> {
  state = { failed: false }
  static getDerivedStateFromError() { return { failed: true } }
  render() {
    if (!this.state.failed) return this.props.children
    return (
      <Sheet title={this.props.title} onClose={this.props.onClose}>
        <p>This screen didn’t load. Check your signal, then reload the app. A recording in progress is kept.</p>
        <div className="row"><button className="primary" onClick={() => location.reload()}>Reload the app</button></div>
      </Sheet>
    )
  }
}
