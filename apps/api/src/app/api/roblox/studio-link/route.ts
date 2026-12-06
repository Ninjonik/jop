import { requireDisProfile } from '@/lib/server/dis/appwrite';
import { disResponse } from '@/lib/server/dis/http';
import {
  studioBrowserCommandSchema,
  studioLinkService,
} from '@/lib/server/services/studio-link-service';

export const runtime = 'nodejs';
export async function POST(request: Request) {
  return disResponse(async () => {
    const profile = await requireDisProfile(request, ['dispatcher_manager']);
    const command = studioBrowserCommandSchema.parse(await request.json());
    return studioLinkService.browser(profile.userId, command);
  });
}
