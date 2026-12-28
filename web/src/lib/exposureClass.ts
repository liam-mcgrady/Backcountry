// Exposure classes, shared by the main thread and the exposure worker. (No MapLibre import
// here, so the worker and tests can use it cheaply.)

/** 0 clear, 1 below avalanche terrain (runout), 2 in avalanche terrain, 3 couldn't be checked. */
export type ExposureClass = 0 | 1 | 2 | 3

/** The elevation data needed to classify a spot didn't load. Never treat this as clear. */
export const EXPOSURE_UNKNOWN = 3

export const EXPOSURE_NAMES = [
  'clear of avalanche terrain', 'below avalanche terrain', 'in avalanche terrain', 'no avalanche data, not checked',
] as const

// Unknown ground could be avalanche terrain, so it outranks a runout but never hides known avalanche terrain.
const RANK = [0, 1, 3, 2]
export const worstExposure = (classes: number[]) => classes.reduce((a, b) => (RANK[b] > RANK[a] ? b : a), 0)
