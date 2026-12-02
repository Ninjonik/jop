import { requireDisProfile } from '@/lib/server/dis/appwrite';
import { disResponse } from '@/lib/server/dis/http';
import { changeBoardControl, loadBoardControl } from '@/lib/server/dis/passenger-board-control';
export async function GET(request: Request) {
  return disResponse(async () =>
    loadBoardControl(
      Object.fromEntries(new URL(request.url).searchParams),
      await requireDisProfile(request),
      new URL(request.url).searchParams.get('inventory') === '1',
    ),
  );
}
export async function POST(request: Request) {
  return disResponse(async () =>
    changeBoardControl(await request.json(), await requireDisProfile(request)),
  );
}
