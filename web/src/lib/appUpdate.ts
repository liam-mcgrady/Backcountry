/** May a new version reload the page right now? `busy`: recording a tour, or in the rescue guide. */
export const mayReload = (s: { hadWorker: boolean; fromLink: boolean; openMs: number; already: boolean; busy: boolean }) =>
  s.hadWorker && !s.fromLink && !s.already && !s.busy && s.openMs < 10_000
