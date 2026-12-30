// Turns a finished recording into a saved tour. The recording is the only copy of the track, so it
// is let go only once the tour has been read back from the phone's storage.

import { dbGet, dbPut } from './db'
import { finish, getRecording, pause, type Recording } from './recorder'
import { analyseTour, thin, type Tour } from './tour'

/** Saves the recording as a tour. If this throws, nothing was saved and the recording is still there, paused. */
export async function saveRecording(r: Recording, name: string, alpha: number): Promise<Tour> {
  pause() // no new points while saving
  const points = thin(r.points.map(({ t, lat, lng, ele, hr }) => ({ t, lat, lng, ele, hr })), 5)
  let tour: Tour = {
    id: r.id, name, source: 'live', sport: 'Backcountry ski (phone GPS)', importedAt: new Date().toISOString(), points,
  }
  // The track first: the analysis needs terrain data, and can fail or never finish.
  await dbPut('tours', tour)
  // A full phone can undo a write after reporting that it worked.
  if (!(await dbGet<Tour>('tours', tour.id))) throw new Error('The tour was not stored')
  try {
    const analysed = { ...tour, analysis: await analyseTour(points, alpha) }
    await dbPut('tours', analysed)
    tour = analysed
  } catch {
    // The Tours list analyses it when it's opened.
  }
  const now = getRecording()
  if (now?.id === r.id && now.status === 'paused') finish()
  return tour
}
