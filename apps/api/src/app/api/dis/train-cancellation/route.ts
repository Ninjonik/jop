import { requireDisProfile } from '@/lib/server/dis/appwrite';
import { disResponse } from '@/lib/server/dis/http';
import { manageTrainCancellation } from '@/lib/server/dis/train-cancellation';
export async function POST(request: Request) {
  return disResponse(async () =>
    manageTrainCancellation(await request.json(), await requireDisProfile(request)),
  );
}
