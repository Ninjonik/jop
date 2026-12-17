import { jsonErrorResponse } from '@/lib/server/http';
import { refreshPhysicalTrainLabels } from '@/lib/server/roblox/physical-trains';
import { assertRobloxRequestAuthorized } from '@/lib/server/roblox/roblox-auth';
import { queueRobloxSessionMutation } from '@/lib/server/roblox/session-mutation-queue';
import { stationService } from '@/lib/server/services/station-service';
import { withSessionActivity } from '@/lib/server/session-activity-http';
import {
  robloxOccupationBatchSchema,
  robloxOccupationEventSchema,
  sessionIdSchema,
} from '@/lib/station/domain';

export const runtime = 'nodejs';

interface OccupationRouteProps {
  params: Promise<{ sessionId: string }>;
}

async function handlePOST(request: Request, { params }: OccupationRouteProps) {
  try {
    assertRobloxRequestAuthorized(request);
    const { sessionId } = await params;
    const parsedSessionId = sessionIdSchema.parse(sessionId);
    const rawBody = await request.json();

    return await queueRobloxSessionMutation(parsedSessionId, async () => {
      const batchParse = robloxOccupationBatchSchema.safeParse(rawBody);
      if (batchParse.success) {
        // Serialize both events within a batch and overlapping HTTP batches.
        // Each read-modify-write must observe all earlier sensor transitions or
        // a later crossover event can restore already-released reservations.
        let applied = false;
        try {
          for (const event of batchParse.data.events) {
            const result = await stationService.applyRobloxOccupation(parsedSessionId, event, true);
            if (result.applied) applied = true;
          }
        } finally {
          // Identity labels read the entire session. Rebuild once after the ordered detector edges.
          if (applied) await refreshPhysicalTrainLabels(parsedSessionId);
        }
        return Response.json({ applied });
      }

      const body = robloxOccupationEventSchema.parse(rawBody);
      const result = await stationService.applyRobloxOccupation(parsedSessionId, body);
      return Response.json({ applied: result.applied });
    });
  } catch (error) {
    return jsonErrorResponse(error);
  }
}

export const POST = withSessionActivity('roblox', 'occupation', handlePOST);
