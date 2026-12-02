import { reportBoardInventory } from '@/lib/server/dis/passenger-board-control';
import { jsonErrorResponse } from '@/lib/server/http';
import { loadPassengerBoards } from '@/lib/server/roblox/passenger-boards';
import { assertRobloxRequestAuthorized } from '@/lib/server/roblox/roblox-auth';
import { sessionIdSchema } from '@/lib/station/domain';

export const runtime = 'nodejs';
export async function POST(
  request: Request,
  { params }: { params: Promise<{ sessionId: string }> },
) {
  try {
    assertRobloxRequestAuthorized(request);
    return Response.json(
      await reportBoardInventory((await params).sessionId, await request.json()),
    );
  } catch (error) {
    return jsonErrorResponse(error);
  }
}
export async function GET(
  request: Request,
  { params }: { params: Promise<{ sessionId: string }> },
) {
  try {
    assertRobloxRequestAuthorized(request);
    const sessionId = sessionIdSchema.parse((await params).sessionId);
    const boards = await loadPassengerBoards(sessionId);
    return Response.json(
      {
        ...boards,
        stations:
          new URL(request.url).searchParams.get('revision') === boards.revision
            ? null
            : boards.stations,
      },
      { headers: { 'Cache-Control': 'no-store' } },
    );
  } catch (error) {
    return jsonErrorResponse(error);
  }
}
