import { DisError, requireDisProfile } from '@/lib/server/dis/appwrite';
import { disResponse } from '@/lib/server/dis/http';
import {
  deleteTimetable,
  loadTimetables,
  retireTimetable,
  saveTimetable,
} from '@/lib/server/dis/timetables';
export async function GET(request: Request) {
  return disResponse(async () => {
    await requireDisProfile(request);
    return {
      timetables: await loadTimetables(
        new URL(request.url).searchParams.get('placeId') || '',
        new URL(request.url).searchParams.get('includeInactive') === 'true',
      ),
    };
  });
}
export async function DELETE(request: Request) {
  return disResponse(async () => {
    const profile = await requireDisProfile(request, ['dispatcher_manager']);
    if (profile.role === 'operations_dispatcher')
      throw new DisError(403, 'Mimoriadne vlaky v relácii');
    const body = await request.json();
    return body.permanent === true ? deleteTimetable(body) : retireTimetable(body);
  });
}
export async function POST(request: Request) {
  return disResponse(async () => {
    const profile = await requireDisProfile(request, ['dispatcher_manager']);
    if (profile.role === 'operations_dispatcher')
      throw new DisError(403, 'Mimoriadne vlaky v relácii');
    return saveTimetable(await request.json());
  });
}
