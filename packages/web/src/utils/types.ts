import type { BarChoice } from '@season-sprint/shared'

/** A score on a day (YYYY-MM-DD). */
export interface Point {
  date: string
  y: number
}

/** A score, and whether its bar is drawn in the points-per-day graph. */
export interface ScorePoint extends Point {
  bar?: BarChoice
}

/** Where a badge starts. */
export interface Threshold {
  badge: string
  points: number
}

/** A choice in a picker. */
export interface PickerOption {
  value: string
  label: string
  disabled?: boolean
}
