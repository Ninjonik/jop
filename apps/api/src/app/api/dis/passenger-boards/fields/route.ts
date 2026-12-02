import { requireDisProfile } from '@/lib/server/dis/appwrite';
import { disResponse } from '@/lib/server/dis/http';
import { changeBoardFields } from '@/lib/server/dis/passenger-board-control';
export async function POST(request: Request) {
  return disResponse(async () =>
    changeBoardFields(await request.json(), await requireDisProfile(request)),
  );
}
