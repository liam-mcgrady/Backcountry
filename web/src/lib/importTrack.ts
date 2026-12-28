// Saves a .gpx / .fit / .zip track file as a tour in this browser's IndexedDB.
// Shared by the Tours → Import button and "Open in Backcountry" (Share sheet, Files app).
// Everything happens on the device: the file is parsed here and nothing is uploaded.

import { parseTrackFile } from './activity'
import { dbPut } from './db'
import { analyseTour, thin, type Tour } from './tour'

export const TRACK_FILE_RE = /\.(gpx|fit|zip)$/i

export async function importTrackFile(file: File, alpha: number, onStep?: (msg: string) => void): Promise<Tour> {
  onStep?.(`Reading ${file.name}…`)
  const track = await parseTrackFile(file)
  if (track.points.length < 10) throw new Error('no GPS points in this file')
  const points = thin(track.points, 5)
  onStep?.(`Analysing ${file.name} (${points.length.toLocaleString()} points)…`)
  const tour: Tour = {
    id: crypto.randomUUID(), name: track.name, source: track.source, sport: track.sport,
    importedAt: new Date().toISOString(), points, analysis: await analyseTour(points, alpha),
  }
  await dbPut('tours', tour)
  return tour
}
