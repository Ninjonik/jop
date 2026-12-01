import { jsonErrorResponse, parseJsonRequest } from '@/lib/server/http';
import { passengerBoardRevision } from '@/lib/server/roblox/passenger-board-events';
import { assertRobloxRequestAuthorized } from '@/lib/server/roblox/roblox-auth';
import { stationService } from '@/lib/server/services/station-service';
import { withSessionActivity } from '@/lib/server/session-activity-http';
import { robloxSessionHeartbeatSchema, sessionIdSchema } from '@/lib/station/domain';

export const runtime = 'nodejs';

interface RobloxHeartbeatRouteProps {
  params: Promise<{ sessionId: string }>;
}

async function handlePOST(request: Request, { params }: RobloxHeartbeatRouteProps) {
  try {
    assertRobloxRequestAuthorized(request);
    const { sessionId } = await params;
    const parsedSessionId = sessionIdSchema.parse(sessionId);
    const body = await parseJsonRequest(request, robloxSessionHeartbeatSchema);
    const heartbeat = await stationService.heartbeatRobloxSession(parsedSessionId, body.serverId);
    return Response.json({
      ...heartbeat,
      boardRevision: await passengerBoardRevision(parsedSessionId),
    });
  } catch (error) {
    return jsonErrorResponse(error);
  }
}

export const POST = withSessionActivity('roblox', 'heartbeat', handlePOST);
