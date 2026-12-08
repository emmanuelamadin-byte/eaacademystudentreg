import "server-only";
import { after } from "next/server";
import {
  AccessToken,
  RoomServiceClient,
  TrackSource,
} from "livekit-server-sdk";
import { ApiError } from "./policy";
import { adminClient } from "./supabase";
import {
  createBroadcast,
  processMessageQueue,
  type BroadcastAudience,
  type MessageChannel,
} from "./communications";
import type {
  AcademyUser,
  CareerPathClassId,
  LiveAttendanceRecord,
  LiveSession,
  LiveSessionAudienceType,
} from "@/lib/types";

export type ParticipantStageMode = "viewer" | "speaker" | "cohost";

function getLiveKitConfig() {
  const serverUrl =
    process.env.NEXT_PUBLIC_LIVEKIT_URL?.trim() ||
    process.env.LIVEKIT_URL?.trim() ||
    "";
  const apiKey = process.env.LIVEKIT_API_KEY?.trim() || "";
  const apiSecret = process.env.LIVEKIT_API_SECRET?.trim() || "";
  return {
    configured: Boolean(serverUrl && apiKey && apiSecret),
    serverUrl,
    apiKey,
    apiSecret,
  };
}

function requireLiveKitConfig() {
  const cfg = getLiveKitConfig();
  if (!cfg.configured) {
    console.error(
      "LiveKit configuration missing on server:",
      {
        hasUrl: Boolean(cfg.serverUrl),
        hasKey: Boolean(cfg.apiKey),
        hasSecret: Boolean(cfg.apiSecret),
      },
    );
    throw new ApiError(
      503,
      "The live classroom service is currently unavailable. Please try again in a moment.",
    );
  }
  return cfg;
}

function getRoomServiceClient() {
  const { serverUrl, apiKey, apiSecret } = requireLiveKitConfig();
  const httpUrl = serverUrl
    .replace(/^wss:\/\//i, "https://")
    .replace(/^ws:\/\//i, "http://");
  return new RoomServiceClient(httpUrl, apiKey, apiSecret);
}

export function resolveRoomName(session: Pick<LiveSession, "id" | "roomName">) {
  return session.roomName?.trim() || `ea-live-${session.id}`;
}

export function isSessionHost(
  user: AcademyUser,
  session: Pick<LiveSession, "classId">,
): boolean {
  if (user.role === "Admin") return true;
  if (user.role === "Instructor") {
    if (session.classId === "all") return false;
    return (user.instructorTrackIds ?? []).includes(
      session.classId as CareerPathClassId,
    );
  }
  return false;
}

export function getLiveKitStatus() {
  const { configured, serverUrl } = getLiveKitConfig();
  return { configured, hasUrl: Boolean(serverUrl) };
}

export async function issueLiveToken(session: LiveSession, user: AcademyUser) {
  const { serverUrl, apiKey, apiSecret } = requireLiveKitConfig();
  const isHost = isSessionHost(user, session);

  if (session.status === "ended" && !isHost) {
    throw new ApiError(410, "This live class has already ended.");
  }

  const isPrivate = session.audienceType === "private";
  const roomName = resolveRoomName(session);
  const at = new AccessToken(apiKey, apiSecret, {
    identity: user.id,
    name: user.name || user.email || "Student",
    ttl: "6h",
    metadata: JSON.stringify({
      role: isHost ? "host" : isPrivate ? "cohost" : "student",
      stageMode: isHost ? "host" : isPrivate ? "cohost" : "viewer",
      name: user.name || user.email || "Student",
      userId: user.id,
    }),
  });

  at.addGrant({
    roomJoin: true,
    room: roomName,
    canSubscribe: true,
    canPublishData: true,
    canPublish: isHost || isPrivate,
    roomAdmin: isHost,
    roomCreate: isHost,
  });

  const token = await at.toJwt();

  return {
    token,
    serverUrl,
    roomName,
    isHost,
    session,
  };
}

function getAppBaseUrl() {
  const raw =
    process.env.NEXT_PUBLIC_APP_URL?.trim() ||
    process.env.NEXT_PUBLIC_SITE_URL?.trim() ||
    "https://student.cleanbrandagency.com";
  return raw.replace(/\/+$/, "");
}

function resolveBroadcastAudience(session: LiveSession): {
  audience: BroadcastAudience;
  trackId?: CareerPathClassId;
} {
  const audienceType: LiveSessionAudienceType =
    session.audienceType ||
    (session.classId && session.classId !== "all" ? "track" : "all");

  if (audienceType === "track" && session.classId && session.classId !== "all") {
    return {
      audience: "track",
      trackId: session.classId as CareerPathClassId,
    };
  }
  if (audienceType === "premium") return { audience: "premium" };
  if (audienceType === "free") return { audience: "free" };
  return { audience: "all" };
}

export async function startLiveSession(
  session: LiveSession,
  user: AcademyUser,
  options?: { notifyPush?: boolean; notifyWhatsapp?: boolean },
) {
  if (!isSessionHost(user, session)) {
    throw new ApiError(403, "Only the host or an administrator can start this live stream.");
  }
  requireLiveKitConfig();

  const isPrivate = session.audienceType === "private";
  const roomName = resolveRoomName(session);
  const nowIso = new Date().toISOString();
  const usePush = isPrivate ? false : (options?.notifyPush ?? session.notifyPush ?? true);
  const useWhatsapp = isPrivate
    ? false
    : (options?.notifyWhatsapp ?? session.notifyWhatsapp ?? false);

  // Mark session live in DB
  const { error: updateError } = await adminClient()
    .from("live_sessions")
    .update({
      status: "live",
      room_name: roomName,
      notify_push: usePush,
      notify_whatsapp: useWhatsapp,
      live_started_at: session.liveStartedAt || nowIso,
      ended_at: null,
      updated_at: nowIso,
    })
    .eq("id", session.id);

  if (updateError) {
    console.error("Failed to mark live session active:", updateError.message);
    throw new ApiError(500, "Could not start the live session. Please try again.");
  }

  // Private 1-on-1 / invite-only links never send broadcast notifications
  if (isPrivate) {
    return {
      id: session.id,
      roomName,
      status: "live" as const,
      liveStartedAt: session.liveStartedAt || nowIso,
      notification: {
        triggered: false,
        recipients: 0,
        queued: 0,
        processed: 0,
        channels: [] as MessageChannel[],
      },
    };
  }

  // Atomically claim the one-time "I'm live!" notification slot
  const { data: claimedRows, error: claimError } = await adminClient()
    .from("live_sessions")
    .update({ live_notified_at: nowIso })
    .eq("id", session.id)
    .is("live_notified_at", null)
    .select("id");

  if (claimError) {
    console.warn("Live notification claim check warning:", claimError.message);
  }

  const shouldNotify = Boolean(claimedRows && claimedRows.length > 0);
  const channels: MessageChannel[] = ["email"];
  if (usePush) channels.push("in-app");
  if (useWhatsapp) channels.push("whatsapp");

  let notificationResult: {
    triggered: boolean;
    recipients: number;
    queued: number;
    processed: number;
    channels: MessageChannel[];
    warning?: string;
  } = {
    triggered: false,
    recipients: 0,
    queued: 0,
    processed: 0,
    channels,
  };

  if (shouldNotify) {
    try {
      const { audience, trackId } = resolveBroadcastAudience(session);
      const joinUrl = `${getAppBaseUrl()}/app/live/${session.id}`;
      const hostName = session.host || user.name || "Your instructor";
      const broadcast = await createBroadcast(user, {
        title: `🔴 LIVE NOW: ${session.title}`,
        message: `${hostName} is currently live streaming "${session.title}" on EA Academy.\n\nJoin the live class now:\n${joinUrl}\n\n${session.description ? `${session.description}\n\n` : ""}Log in to your EA Academy student account to enter the live room immediately.`,
        audience,
        trackId,
        channels,
        actionPath: `/app/live/${session.id}`,
      });

      // Drain queued email/WhatsApp deliveries in the background right after responding
      // so the host enters the live room immediately while all students are notified.
      const drainQueue = async () => {
        const deadline = Date.now() + 45_000;
        let batches = 0;
        while (Date.now() < deadline && batches < 20) {
          batches += 1;
          try {
            const res = await processMessageQueue(100);
            const processed =
              typeof res === "object" && res !== null && "processed" in res
                ? Number((res as { processed?: number }).processed || 0)
                : 0;
            if (processed < 100) break;
          } catch (queueErr) {
            console.warn("Background live notification batch warning:", queueErr);
            break;
          }
        }
      };

      try {
        after(drainQueue);
      } catch {
        // Fallback outside Next.js request scope (e.g. unit tests)
        void drainQueue();
      }

      notificationResult = {
        triggered: true,
        recipients: broadcast.recipients,
        queued: broadcast.queued,
        processed: 0,
        channels,
      };
    } catch (notifyErr) {
      const message =
        notifyErr instanceof Error
          ? notifyErr.message
          : "Could not send live notifications.";
      console.warn("Live stream notification warning:", message);
      notificationResult = {
        triggered: false,
        recipients: 0,
        queued: 0,
        processed: 0,
        channels,
        warning: message,
      };
    }
  }

  return {
    id: session.id,
    roomName,
    status: "live" as const,
    liveStartedAt: session.liveStartedAt || nowIso,
    notification: notificationResult,
  };
}

export async function endLiveSession(session: LiveSession, user: AcademyUser) {
  if (!isSessionHost(user, session)) {
    throw new ApiError(403, "Only the host or an administrator can end this live stream.");
  }

  const roomName = resolveRoomName(session);
  const nowIso = new Date().toISOString();

  const { error: updateError } = await adminClient()
    .from("live_sessions")
    .update({
      status: "ended",
      ended_at: nowIso,
      live_notified_at: null,
      updated_at: nowIso,
    })
    .eq("id", session.id);

  if (updateError) {
    console.error("Failed to end live session:", updateError.message);
    throw new ApiError(500, "Could not end the live session. Please try again.");
  }

  // Close the LiveKit room so all participants disconnect gracefully
  try {
    const cfg = getLiveKitConfig();
    if (cfg.configured) {
      const roomService = getRoomServiceClient();
      await roomService.deleteRoom(roomName);
    }
  } catch (err) {
    // Room may already be closed or never created; safe to ignore
    console.warn("LiveKit deleteRoom notice:", err);
  }

  return {
    id: session.id,
    status: "ended" as const,
    endedAt: nowIso,
  };
}

export async function setParticipantSpeakerPermission(
  session: LiveSession,
  user: AcademyUser,
  participantIdentity: string,
  mode: ParticipantStageMode,
) {
  if (!isSessionHost(user, session)) {
    throw new ApiError(403, "Only the host can manage speaker permissions.");
  }
  const roomService = getRoomServiceClient();
  const roomName = resolveRoomName(session);

  // Preserve existing participant name while updating stageMode/role in metadata
  let existingMeta: Record<string, unknown> = {};
  try {
    const info = await roomService.getParticipant(roomName, participantIdentity);
    if (info.metadata) {
      existingMeta = JSON.parse(info.metadata) as Record<string, unknown>;
    }
  } catch {
    // ignore if metadata cannot be fetched
  }

  const nextMetadata = JSON.stringify({
    ...existingMeta,
    role: mode === "cohost" ? "cohost" : "student",
    stageMode: mode,
  });

  const canPublish = mode !== "viewer";
  const canPublishSources: TrackSource[] =
    mode === "cohost"
      ? [
          TrackSource.MICROPHONE,
          TrackSource.CAMERA,
          TrackSource.SCREEN_SHARE,
          TrackSource.SCREEN_SHARE_AUDIO,
        ]
      : mode === "speaker"
        ? [TrackSource.MICROPHONE]
        : [];

  await roomService.updateParticipant(roomName, participantIdentity, {
    metadata: nextMetadata,
    permission: {
      canPublish,
      canPublishSources,
      canSubscribe: true,
      canPublishData: true,
    },
  });

  return {
    participantIdentity,
    mode,
    canPublish,
  };
}

export async function removeParticipantFromRoom(
  session: LiveSession,
  user: AcademyUser,
  participantIdentity: string,
) {
  if (!isSessionHost(user, session)) {
    throw new ApiError(403, "Only the host can remove participants.");
  }
  if (participantIdentity === user.id) {
    throw new ApiError(400, "You cannot remove yourself from the room.");
  }
  const roomService = getRoomServiceClient();
  const roomName = resolveRoomName(session);

  await roomService.removeParticipant(roomName, participantIdentity);

  return {
    participantIdentity,
    removed: true,
  };
}

export async function recordLiveAttendanceJoin(
  session: LiveSession,
  user: AcademyUser,
) {
  const nowIso = new Date().toISOString();
  const { data: existing, error: fetchError } = await adminClient()
    .from("live_session_attendance")
    .select("id,duration_seconds")
    .eq("session_id", session.id)
    .eq("user_id", user.id)
    .maybeSingle();

  if (fetchError) {
    console.warn("Live attendance join lookup warning:", fetchError.message);
    return { tracked: false };
  }

  if (existing?.id) {
    await adminClient()
      .from("live_session_attendance")
      .update({
        user_name: user.name || user.email || "Student",
        user_email: user.email || null,
        role: user.role,
        last_seen_at: nowIso,
        left_at: null,
      })
      .eq("id", existing.id);
    return { tracked: true, id: String(existing.id) };
  }

  const { data: inserted, error: insertError } = await adminClient()
    .from("live_session_attendance")
    .insert({
      session_id: session.id,
      user_id: user.id,
      user_name: user.name || user.email || "Student",
      user_email: user.email || null,
      role: user.role,
      joined_at: nowIso,
      last_seen_at: nowIso,
      duration_seconds: 0,
    })
    .select("id")
    .maybeSingle();

  if (insertError) {
    console.warn("Live attendance insert warning:", insertError.message);
    return { tracked: false };
  }
  return { tracked: true, id: inserted?.id ? String(inserted.id) : undefined };
}

export async function recordLiveAttendanceHeartbeat(
  session: LiveSession,
  user: AcademyUser,
  leaving = false,
) {
  const nowMs = Date.now();
  const nowIso = new Date(nowMs).toISOString();
  const { data: existing, error: fetchError } = await adminClient()
    .from("live_session_attendance")
    .select("id,last_seen_at,duration_seconds")
    .eq("session_id", session.id)
    .eq("user_id", user.id)
    .maybeSingle();

  if (fetchError || !existing?.id) {
    if (!leaving) {
      return recordLiveAttendanceJoin(session, user);
    }
    return { tracked: false };
  }

  const lastSeenMs = Date.parse(String(existing.last_seen_at || nowIso));
  const deltaSeconds = Number.isFinite(lastSeenMs)
    ? Math.max(0, Math.min(180, Math.round((nowMs - lastSeenMs) / 1000)))
    : 0;
  const nextDuration = Number(existing.duration_seconds || 0) + deltaSeconds;

  await adminClient()
    .from("live_session_attendance")
    .update({
      last_seen_at: nowIso,
      duration_seconds: nextDuration,
      ...(leaving ? { left_at: nowIso } : {}),
    })
    .eq("id", existing.id);

  return { tracked: true, durationSeconds: nextDuration };
}

export async function listLiveAttendance(
  session: LiveSession,
  user: AcademyUser,
): Promise<LiveAttendanceRecord[]> {
  if (!isSessionHost(user, session)) {
    throw new ApiError(403, "Only academy staff can view session attendance.");
  }
  const { data, error } = await adminClient()
    .from("live_session_attendance")
    .select(
      "id,session_id,user_id,user_name,user_email,role,joined_at,last_seen_at,left_at,duration_seconds",
    )
    .eq("session_id", session.id)
    .order("joined_at", { ascending: true });

  if (error) {
    console.error("Failed to load live attendance:", error.message);
    throw new ApiError(500, "Could not load session attendance right now.");
  }

  return (data || []).map((row) => ({
    id: String(row.id),
    sessionId: String(row.session_id),
    userId: String(row.user_id),
    userName: String(row.user_name || "Student"),
    userEmail: row.user_email ? String(row.user_email) : null,
    role: String(row.role || "Student"),
    joinedAt: String(row.joined_at),
    lastSeenAt: String(row.last_seen_at),
    leftAt: row.left_at ? String(row.left_at) : null,
    durationSeconds: Number(row.duration_seconds || 0),
  }));
}
