import { disResponse } from '@/lib/server/dis/http';
import {
  studioLinkService,
  studioPluginCommandSchema,
} from '@/lib/server/services/studio-link-service';

export const runtime = 'nodejs';
export async function POST(request: Request) {
  return disResponse(async () =>
    studioLinkService.plugin(request, studioPluginCommandSchema.parse(await request.json())),
  );
}
