import { dispatchers, requireDisProfile } from '@/lib/server/dis/appwrite';
import { chatMessagesCollection } from '@/lib/server/dis/chat';
import { listStationClaims, requireStationClaim } from '@/lib/server/dis/claims';
import {
  createEdd,
  importTimetable,
  listEdd,
  recordEddEvent,
  scopeSchema,
} from '@/lib/server/dis/edd';
import {
  diaryContacts,
  editDiary,
  listDiaryMessages,
  projectJournalAnnouncements,
  receiveDiaryMessage,
  sendDiaryMessage,
} from '@/lib/server/dis/edd-diary';
import { editHandover, listHandovers } from '@/lib/server/dis/edd-handover';
import { disResponse } from '@/lib/server/dis/http';
import { z } from 'zod';
export async function GET(request: Request) {
  return disResponse(async () => {
    const profile = await requireDisProfile(request, dispatchers);
    const scope = scopeSchema.parse(Object.fromEntries(new URL(request.url).searchParams));
    await requireStationClaim(scope.sessionId, scope.stationId, profile);
    const [records, messages, contacts, claims, handovers] = await Promise.all([
      listEdd(scope),
      listDiaryMessages(scope.sessionId, scope.stationId),
      diaryContacts(scope.sessionId, scope.stationId),
      listStationClaims(scope.sessionId),
      listHandovers(scope.sessionId, scope.stationId),
    ]);
    const owner = claims.find((claim) => claim.stationId === scope.stationId);
    const combined = new URL(request.url).searchParams.get('workplace') === '1';
    const extra = combined
      ? await Promise.all(
          claims
            .filter((c) => c.userId === profile.userId && c.stationId !== scope.stationId)
            .map(async ({ stationId }) => {
              const [rows, history] = await Promise.all([
                listEdd({ ...scope, stationId }),
                listDiaryMessages(scope.sessionId, stationId),
              ]);
              return {
                records: await projectJournalAnnouncements(
                  rows,
                  history,
                  scope.sessionId,
                  stationId,
                ),
                messages: history,
              };
            }),
        )
      : [];
    const allMessages = [
      ...new Map([...messages, ...extra.flatMap((s) => s.messages)].map((m) => [m.id, m])).values(),
    ].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    return {
      records: [
        ...(await projectJournalAnnouncements(records, messages, scope.sessionId, scope.stationId)),
        ...extra.flatMap((s) => s.records),
      ],
      messages: allMessages,
      inbox: combined
        ? await (
            await chatMessagesCollection()
          )
            .find({
              sessionId: scope.sessionId,
              'recipient.kind': 'station',
              'recipient.id': {
                $in: claims.filter((c) => c.userId === profile.userId).map((c) => c.stationId),
              },
              senderUserId: { $ne: profile.userId },
              edd: { $exists: false },
              system: { $exists: false },
            })
            .sort({ createdAt: -1 })
            .limit(60)
            .project({ _id: 1, sender: 1, recipient: 1, createdAt: 1 })
            .toArray()
        : [],
      contacts,
      handovers,
      operator: owner?.userName || null,
      canWrite: owner?.userId === profile.userId,
    };
  });
}
export async function POST(request: Request) {
  return disResponse(async () => {
    const profile = await requireDisProfile(request, dispatchers);
    const body = await request.json();
    const { command } = z
      .object({
        command: z.enum(['create', 'import', 'record', 'edit', 'send', 'receive', 'handover']),
      })
      .parse(body);
    if (command === 'handover') {
      const scope = scopeSchema.parse(body);
      return editHandover(scope.sessionId, scope.stationId, body, profile);
    }
    if (command === 'create') return createEdd(body, profile);
    if (command === 'import') return importTimetable(body, profile);
    if (command === 'edit') return editDiary(body, profile);
    if (command === 'send') return sendDiaryMessage(body, profile);
    if (command === 'receive') return receiveDiaryMessage(body, profile);
    return recordEddEvent(body, profile);
  });
}
