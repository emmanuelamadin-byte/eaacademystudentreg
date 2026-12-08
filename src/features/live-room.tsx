"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  ArrowLeft,
  BarChart3,
  Bell,
  BellOff,
  CalendarDays,
  Camera,
  Check,
  CheckCircle2,
  ChevronUp,
  Clock,
  Copy,
  ExternalLink,
  Hand,
  HelpCircle,
  Lock,
  Maximize2,
  MessageSquare,
  Mic,
  MicOff,
  Minimize2,
  MonitorUp,
  PhoneOff,
  Pin,
  Radio,
  Send,
  Smile,
  ThumbsUp,
  Unlock,
  UserMinus,
  Users,
  Video,
  VideoOff,
  X,
} from "lucide-react";
import {
  LiveKitRoom,
  RoomAudioRenderer,
  VideoTrack,
  isTrackReference,
  useDataChannel,
  useLocalParticipant,
  useParticipants,
  useRoomContext,
  useTracks,
} from "@livekit/components-react";
import { Track, type Participant } from "livekit-client";
import { useAcademy } from "@/components/academy-provider";
import { useRecord } from "@/lib/hooks";
import { api } from "@/lib/api";
import { TRACKS, type LiveSession } from "@/lib/types";
import "./live-room.css";

type TokenResponse = {
  token: string;
  serverUrl: string;
  roomName: string;
  isHost: boolean;
  session: LiveSession;
};

type StartResponse = {
  id: string;
  roomName: string;
  status: "live";
  liveStartedAt: string;
  notification: {
    triggered: boolean;
    recipients: number;
    queued: number;
    processed: number;
    channels?: string[];
    warning?: string;
  };
};

type StageMode = "viewer" | "speaker" | "cohost";

type ChatMessage = {
  id: string;
  senderId: string;
  senderName: string;
  isHost: boolean;
  isCoHost?: boolean;
  text: string;
  ts: number;
};

type FloatingReaction = {
  id: string;
  emoji: string;
  senderName: string;
  x: number;
};

type PinnedCard = {
  title: string;
  description?: string;
  ctaLabel: string;
  url: string;
};

type LivePoll = {
  id: string;
  question: string;
  options: { id: string; label: string }[];
  votes: Record<string, string>;
  closed: boolean;
};

type QaItem = {
  id: string;
  authorId: string;
  authorName: string;
  text: string;
  ts: number;
  upvotes: string[];
  answered: boolean;
};

const REACTION_EMOJIS = ["👏", "🔥", "❤️", "😂", "🎉", "👍"];

type DataPacket =
  | { type: "chat"; payload: ChatMessage }
  | { type: "hand"; identity: string; name: string; raised: boolean; ts: number }
  | { type: "chat_lock"; locked: boolean }
  | { type: "reaction"; payload: FloatingReaction }
  | { type: "pinned"; card: PinnedCard | null }
  | { type: "poll_state"; poll: LivePoll | null }
  | { type: "poll_vote"; pollId: string; optionId: string; voterId: string }
  | { type: "qa_add"; item: QaItem }
  | { type: "qa_upvote"; id: string; voterId: string }
  | { type: "qa_answered"; id: string; answered: boolean }
  | {
      type: "sync_state";
      chatLocked: boolean;
      pinnedCard: PinnedCard | null;
      poll: LivePoll | null;
      qaItems: QaItem[];
    };

function isSafeHttpUrl(raw: string): boolean {
  try {
    const parsed = new URL(raw);
    return parsed.protocol === "https:" || parsed.protocol === "http:";
  } catch {
    return false;
  }
}

function parseParticipantRole(p: Participant): "host" | "cohost" | "student" {
  try {
    if (p.metadata) {
      const parsed = JSON.parse(p.metadata) as { role?: string; stageMode?: string };
      if (parsed.role === "host") return "host";
      if (parsed.role === "cohost" || parsed.stageMode === "cohost") return "cohost";
    }
  } catch {
    // ignore malformed metadata
  }
  return "student";
}

function playGentleChime() {
  if (typeof window === "undefined") return;
  try {
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext })
        .webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const now = ctx.currentTime;
    const notes = [659.25, 880]; // E5 -> A5 gentle two-note chime
    notes.forEach((freq, idx) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = "sine";
      osc.frequency.setValueAtTime(freq, now + idx * 0.11);
      gain.gain.setValueAtTime(0.001, now + idx * 0.11);
      gain.gain.exponentialRampToValueAtTime(0.12, now + idx * 0.11 + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + idx * 0.11 + 0.32);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now + idx * 0.11);
      osc.stop(now + idx * 0.11 + 0.35);
    });
    setTimeout(() => void ctx.close().catch(() => {}), 700);
  } catch {
    // ignore audio autoplay restrictions
  }
}

function audienceSummary(session: LiveSession): string {
  const type = session.audienceType || (session.classId !== "all" ? "track" : "all");
  if (type === "private") return "Private link (invite-only)";
  if (type === "premium") return "Active Premium subscribers";
  if (type === "free") return "Free-tier students";
  if (type === "track" && session.classId !== "all") {
    const found = TRACKS.find((t) => t.id === session.classId);
    return found ? `${found.name} track students` : "Track students";
  }
  return "All registered students";
}

export default function LiveRoomPage({ sessionId }: { sessionId?: string }) {
  const { user } = useAcademy();
  const router = useRouter();
  const sessionRecord = useRecord<LiveSession>(
    "sessions",
    sessionId || "",
    Boolean(sessionId && user),
  );

  const [tokenData, setTokenData] = useState<TokenResponse | null>(null);
  const [joined, setJoined] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [copied, setCopied] = useState(false);
  const [emailToast, setEmailToast] = useState("");
  const [notifyPush, setNotifyPush] = useState(true);
  const [notifyWhatsapp, setNotifyWhatsapp] = useState(false);
  const channelsSyncedRef = useRef(false);

  // Host pre-join device state (OBS Virtual Camera + Microphone)
  const [videoDevices, setVideoDevices] = useState<MediaDeviceInfo[]>([]);
  const [audioDevices, setAudioDevices] = useState<MediaDeviceInfo[]>([]);
  const [selectedVideoId, setSelectedVideoId] = useState("");
  const [selectedAudioId, setSelectedAudioId] = useState("");
  const [camEnabled, setCamEnabled] = useState(true);
  const [micEnabled, setMicEnabled] = useState(true);
  const [micLevel, setMicLevel] = useState(0);
  const [deviceError, setDeviceError] = useState("");

  const previewVideoRef = useRef<HTMLVideoElement | null>(null);
  const previewStreamRef = useRef<MediaStream | null>(null);

  const session = sessionRecord.data;

  useEffect(() => {
    if (session && !channelsSyncedRef.current) {
      channelsSyncedRef.current = true;
      setNotifyPush(session.notifyPush ?? true);
      setNotifyWhatsapp(session.notifyWhatsapp ?? false);
    }
  }, [session]);
  const isHost = useMemo(() => {
    if (!user || !session) return false;
    if (user.role === "Admin") return true;
    if (user.role === "Instructor" && session.classId !== "all") {
      return (user.instructorTrackIds ?? []).includes(session.classId);
    }
    return false;
  }, [user, session]);

  const stopPreviewStream = useCallback(() => {
    if (previewStreamRef.current) {
      previewStreamRef.current.getTracks().forEach((t) => t.stop());
      previewStreamRef.current = null;
    }
    if (previewVideoRef.current) {
      previewVideoRef.current.srcObject = null;
    }
  }, []);

  // Enumerate cameras (including OBS Virtual Camera) & microphones for host lobby
  useEffect(() => {
    if (!isHost || joined) {
      stopPreviewStream();
      return;
    }
    let cancelled = false;
    let audioCtx: AudioContext | null = null;
    let rafId = 0;

    async function initPreview() {
      if (typeof navigator === "undefined" || !navigator.mediaDevices) {
        setDeviceError("Camera and microphone access requires a modern browser on HTTPS.");
        return;
      }
      setDeviceError("");
      stopPreviewStream();

      try {
        const constraints: MediaStreamConstraints = {
          video: camEnabled
            ? selectedVideoId
              ? { deviceId: { exact: selectedVideoId }, width: { ideal: 1280 }, height: { ideal: 720 } }
              : { width: { ideal: 1280 }, height: { ideal: 720 } }
            : false,
          audio: micEnabled
            ? selectedAudioId
              ? { deviceId: { exact: selectedAudioId } }
              : true
            : false,
        };

        if (constraints.video || constraints.audio) {
          const stream = await navigator.mediaDevices.getUserMedia(constraints);
          if (cancelled) {
            stream.getTracks().forEach((t) => t.stop());
            return;
          }
          previewStreamRef.current = stream;
          if (previewVideoRef.current && constraints.video) {
            previewVideoRef.current.srcObject = stream;
          }

          // Live mic volume meter
          if (constraints.audio && stream.getAudioTracks().length > 0) {
            try {
              audioCtx = new AudioContext();
              const source = audioCtx.createMediaStreamSource(stream);
              const analyser = audioCtx.createAnalyser();
              analyser.fftSize = 256;
              source.connect(analyser);
              const data = new Uint8Array(analyser.frequencyBinCount);
              const tick = () => {
                if (cancelled) return;
                analyser.getByteFrequencyData(data);
                const avg = data.reduce((sum, v) => sum + v, 0) / data.length;
                setMicLevel(Math.min(100, Math.round((avg / 90) * 100)));
                rafId = requestAnimationFrame(tick);
              };
              tick();
            } catch {
              // AudioContext may be suspended before user gesture
            }
          } else {
            setMicLevel(0);
          }
        } else {
          setMicLevel(0);
        }

        const devices = await navigator.mediaDevices.enumerateDevices();
        if (cancelled) return;
        const cams = devices.filter((d) => d.kind === "videoinput");
        const mics = devices.filter((d) => d.kind === "audioinput");
        setVideoDevices(cams);
        setAudioDevices(mics);

        if (!selectedVideoId && cams.length > 0) {
          // Prefer OBS Virtual Camera automatically if detected
          const obsCam = cams.find((d) => /obs/i.test(d.label));
          setSelectedVideoId((obsCam ?? cams[0]).deviceId);
        }
        if (!selectedAudioId && mics.length > 0) {
          setSelectedAudioId(mics[0].deviceId);
        }
      } catch (err) {
        if (!cancelled) {
          setDeviceError(
            err instanceof Error
              ? err.message
              : "Could not access camera or microphone. Check browser permissions.",
          );
        }
      }
    }

    void initPreview();

    return () => {
      cancelled = true;
      if (rafId) cancelAnimationFrame(rafId);
      if (audioCtx) void audioCtx.close().catch(() => {});
      stopPreviewStream();
    };
  }, [isHost, joined, camEnabled, micEnabled, selectedVideoId, selectedAudioId, stopPreviewStream]);

  async function copyShareLink() {
    if (!sessionId || typeof window === "undefined") return;
    const link = `${window.location.origin}/app/live/${sessionId}`;
    try {
      await navigator.clipboard.writeText(link);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // ignore clipboard errors
    }
  }

  async function handleEnterRoom() {
    if (!sessionId) return;
    setBusy(true);
    setError("");
    try {
      // Release lobby preview camera/mic before LiveKit acquires them
      stopPreviewStream();

      if (isHost) {
        const started = await api<StartResponse>("live.start", {
          id: sessionId,
          notifyPush,
          notifyWhatsapp,
        });
        if (started.notification.triggered) {
          const channelLabels = [
            "email",
            ...(notifyPush ? ["push"] : []),
            ...(notifyWhatsapp ? ["WhatsApp"] : []),
          ].join(" + ");
          setEmailToast(
            `You are LIVE! Notifying ${started.notification.recipients} student${started.notification.recipients === 1 ? "" : "s"} via ${channelLabels}.`,
          );
        } else if (started.notification.warning) {
          setEmailToast(`You are LIVE! (Notification notice: ${started.notification.warning})`);
        }
      }

      const tok = await api<TokenResponse>("live.token", { id: sessionId });
      setTokenData(tok);
      setJoined(true);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Could not connect to the live room.",
      );
    } finally {
      setBusy(false);
    }
  }

  if (!user) {
    return (
      <div className="meet-root">
        <div className="meet-lobby-header">
          <Link href="/login" className="meet-back-btn">
            <ArrowLeft size={16} />
            Sign in to join
          </Link>
        </div>
        <div style={{ margin: "auto", textAlign: "center", padding: 24 }}>
          <h2>Sign in to join this live class</h2>
          <p style={{ color: "#9aa0a6" }}>
            Use your EA Academy student account to enter the live classroom.
          </p>
        </div>
      </div>
    );
  }

  if (!sessionId || (!sessionRecord.loading && !session)) {
    return (
      <div className="meet-root">
        <div className="meet-lobby-header">
          <Link href="/app/sessions" className="meet-back-btn">
            <ArrowLeft size={16} />
            Back to Live sessions
          </Link>
        </div>
        <div style={{ margin: "auto", textAlign: "center", padding: 24 }}>
          <h2>Live class not found</h2>
          <p style={{ color: "#9aa0a6" }}>
            This live link may have been removed or rescheduled.
          </p>
        </div>
      </div>
    );
  }

  if (sessionRecord.loading || !session) {
    return (
      <div className="meet-root">
        <div style={{ margin: "auto", color: "#9aa0a6" }}>
          Loading live classroom…
        </div>
      </div>
    );
  }

  if (joined && tokenData) {
    return (
      <div className="meet-root">
        <LiveKitRoom
          serverUrl={tokenData.serverUrl}
          token={tokenData.token}
          connect={true}
          video={
            tokenData.isHost && camEnabled
              ? selectedVideoId
                ? { deviceId: selectedVideoId }
                : true
              : false
          }
          audio={
            tokenData.isHost && micEnabled
              ? selectedAudioId
                ? { deviceId: selectedAudioId }
                : true
              : false
          }
          onDisconnected={() => {
            setJoined(false);
            setTokenData(null);
          }}
          style={{ height: "100%", display: "flex", flexDirection: "column" }}
        >
          <RoomAudioRenderer />
          <MeetStage
            session={session}
            isHost={tokenData.isHost}
            initialVideoId={selectedVideoId}
            initialAudioId={selectedAudioId}
            initialBanner={emailToast}
            onCopyLink={copyShareLink}
            copied={copied}
            onExit={() => {
              setJoined(false);
              setTokenData(null);
              router.push("/app/sessions");
            }}
          />
        </LiveKitRoom>
      </div>
    );
  }

  const status = session.status || "scheduled";
  const isPrivate = session.audienceType === "private";
  const isLive = status === "live";
  const isEnded = status === "ended";
  const startsDate = new Date(session.startsAt);

  return (
    <div className="meet-root">
      <div className="meet-lobby">
        <header className="meet-lobby-header">
          <div className="meet-lobby-brand">
            <Link href="/app/sessions" className="meet-back-btn">
              <ArrowLeft size={15} />
              Live sessions
            </Link>
            <span style={{ fontWeight: 600, fontSize: 15 }}>
              EA Academy Live Studio
            </span>
          </div>
          <button
            type="button"
            className="meet-secondary-btn"
            onClick={() => void copyShareLink()}
          >
            {copied ? <Check size={15} /> : <Copy size={15} />}
            {copied ? "Link copied" : "Copy class link"}
          </button>
        </header>

        <div className="meet-lobby-grid">
          {/* Left: Video Preview + OBS Virtual Camera & Mic Pickers */}
          <div className="meet-preview-col">
            <div className="meet-preview-frame">
              {isHost ? (
                <>
                  {camEnabled ? (
                    <video
                      ref={previewVideoRef}
                      autoPlay
                      playsInline
                      muted
                      className="meet-preview-video"
                    />
                  ) : (
                    <div className="meet-preview-placeholder">
                      <div className="meet-avatar-circle">
                        {user.name.slice(0, 1).toUpperCase()}
                      </div>
                      <span>Camera is off</span>
                    </div>
                  )}

                  {micEnabled && (
                    <div className="meet-mic-meter" aria-label="Microphone level">
                      {[10, 16, 22].map((maxH, idx) => (
                        <span
                          key={idx}
                          className="meet-mic-bar"
                          style={{
                            height: `${Math.max(4, Math.round((micLevel / 100) * maxH))}px`,
                          }}
                        />
                      ))}
                    </div>
                  )}

                  <div className="meet-preview-overlay-controls">
                    <button
                      type="button"
                      className={`meet-circle-btn ${micEnabled ? "" : "is-off"}`}
                      onClick={() => setMicEnabled((v) => !v)}
                      title={micEnabled ? "Mute microphone" : "Unmute microphone"}
                    >
                      {micEnabled ? <Mic size={20} /> : <MicOff size={20} />}
                    </button>
                    <button
                      type="button"
                      className={`meet-circle-btn ${camEnabled ? "" : "is-off"}`}
                      onClick={() => setCamEnabled((v) => !v)}
                      title={camEnabled ? "Turn off camera" : "Turn on camera"}
                    >
                      {camEnabled ? <Video size={20} /> : <VideoOff size={20} />}
                    </button>
                  </div>
                </>
              ) : (
                <div className="meet-preview-placeholder">
                  <div className="meet-avatar-circle">
                    {(session.host || "H").slice(0, 1).toUpperCase()}
                  </div>
                  <strong style={{ color: "#fff", fontSize: 18 }}>
                    {isLive
                      ? `${session.host} is live now`
                      : isEnded
                        ? "This live class has ended"
                        : `Waiting for ${session.host} to go live`}
                  </strong>
                  <span style={{ maxWidth: 360, fontSize: 13 }}>
                    {isPrivate ? (
                      <>
                        This is a <strong style={{ color: "#e8eaed" }}>private invite-only session</strong>.
                        You will join in watch-only mode — use{" "}
                        <strong style={{ color: "#e8eaed" }}>Raise Hand</strong> or
                        wait for the host to enable your mic or camera.
                      </>
                    ) : (
                      <>
                        You will join in watch-only mode with live chat. Use{" "}
                        <strong style={{ color: "#e8eaed" }}>Raise Hand</strong> inside
                        the room whenever you want to speak.
                      </>
                    )}
                  </span>
                </div>
              )}
            </div>

            {isHost && (
              <>
                <div className="meet-device-row">
                  <div className="meet-device-picker">
                    <label htmlFor="live-cam-select">
                      <Camera size={14} /> Camera / OBS Virtual Camera
                    </label>
                    <select
                      id="live-cam-select"
                      value={selectedVideoId}
                      onChange={(e) => setSelectedVideoId(e.target.value)}
                    >
                      {videoDevices.length === 0 ? (
                        <option value="">Default camera</option>
                      ) : (
                        videoDevices.map((d, i) => (
                          <option key={d.deviceId || i} value={d.deviceId}>
                            {d.label || `Camera ${i + 1}`}
                          </option>
                        ))
                      )}
                    </select>
                  </div>
                  <div className="meet-device-picker">
                    <label htmlFor="live-mic-select">
                      <Mic size={14} /> Microphone
                    </label>
                    <select
                      id="live-mic-select"
                      value={selectedAudioId}
                      onChange={(e) => setSelectedAudioId(e.target.value)}
                    >
                      {audioDevices.length === 0 ? (
                        <option value="">Default microphone</option>
                      ) : (
                        audioDevices.map((d, i) => (
                          <option key={d.deviceId || i} value={d.deviceId}>
                            {d.label || `Microphone ${i + 1}`}
                          </option>
                        ))
                      )}
                    </select>
                  </div>
                </div>
                {deviceError && <div className="meet-alert">{deviceError}</div>}
              </>
            )}
          </div>

          {/* Right: Google Meet Ready-to-Join Panel */}
          <aside className="meet-lobby-card">
            <span
              className={`meet-live-pill ${
                isLive ? "is-live" : isEnded ? "is-ended" : "is-scheduled"
              }`}
            >
              {isLive && <span className="meet-pulse-dot" />}
              {isLive ? "Live now" : isEnded ? "Ended" : "Scheduled"}
            </span>

            <h1>{session.title}</h1>
            {session.description && (
              <p style={{ margin: 0, fontSize: 14, color: "#bdc1c6", lineHeight: 1.5 }}>
                {session.description}
              </p>
            )}

            <div className="meet-lobby-meta">
              <div className="meet-lobby-meta-row">
                <Users size={15} />
                <span>Hosted by {session.host}</span>
              </div>
              <div className="meet-lobby-meta-row">
                <CalendarDays size={15} />
                <span>
                  {startsDate.toLocaleDateString("en-NG", {
                    weekday: "short",
                    month: "short",
                    day: "numeric",
                    year: "numeric",
                  })}
                </span>
              </div>
              <div className="meet-lobby-meta-row">
                <Clock size={15} />
                <span>
                  Starts{" "}
                  {startsDate.toLocaleTimeString("en-NG", {
                    hour: "2-digit",
                    minute: "2-digit",
                  })}{" "}
                  · Link stays active anytime
                </span>
              </div>
            </div>

            {isHost && (
              <div className="meet-audience-note">
                {isPrivate ? (
                  <>
                    <strong>Private invite-only room</strong> — no students will
                    be notified and this session will stay hidden from the
                    student portal. Use <strong>Copy class link</strong> to
                    invite your student directly.
                  </>
                ) : session.liveNotifiedAt ? (
                  <>
                    <strong>Live alert already sent</strong> to{" "}
                    <strong>{audienceSummary(session)}</strong>. Rejoining will
                    not send duplicate notifications.
                  </>
                ) : (
                  <>
                    When you click <strong>Go Live &amp; Notify Students</strong>,
                    an automatic alert with this class link will be sent to{" "}
                    <strong>{audienceSummary(session)}</strong>.
                    <div className="meet-lobby-channels">
                      <label className="meet-lobby-channel-opt">
                        <input type="checkbox" checked disabled />
                        <span>Email (always on)</span>
                      </label>
                      <label className="meet-lobby-channel-opt">
                        <input
                          type="checkbox"
                          checked={notifyPush}
                          onChange={(e) => setNotifyPush(e.target.checked)}
                        />
                        <span>Web Push + in-app alert</span>
                      </label>
                      <label className="meet-lobby-channel-opt">
                        <input
                          type="checkbox"
                          checked={notifyWhatsapp}
                          onChange={(e) => setNotifyWhatsapp(e.target.checked)}
                        />
                        <span>WhatsApp alert (opted-in students)</span>
                      </label>
                    </div>
                  </>
                )}
              </div>
            )}

            {error && <div className="meet-alert">{error}</div>}

            {isHost ? (
              <button
                type="button"
                className="meet-primary-btn is-golive"
                disabled={busy}
                onClick={() => void handleEnterRoom()}
              >
                <Radio size={18} />
                {busy
                  ? "Starting live room…"
                  : isPrivate
                    ? isLive
                      ? "Rejoin private room"
                      : "Start private room"
                    : isLive
                      ? "Rejoin live room"
                      : "Go Live & Notify Students"}
              </button>
            ) : (
              <button
                type="button"
                className="meet-primary-btn"
                disabled={busy || isEnded}
                onClick={() => void handleEnterRoom()}
              >
                <Video size={18} />
                {busy
                  ? "Joining live class…"
                  : isEnded
                    ? "Class has ended"
                    : isLive
                      ? "Join live class now"
                      : "Enter waiting room"}
              </button>
            )}
          </aside>
        </div>
      </div>
    </div>
  );
}

function MeetStage({
  session,
  isHost,
  initialVideoId,
  initialAudioId,
  initialBanner,
  onCopyLink,
  copied,
  onExit,
}: {
  session: LiveSession;
  isHost: boolean;
  initialVideoId: string;
  initialAudioId: string;
  initialBanner: string;
  onCopyLink: () => Promise<void>;
  copied: boolean;
  onExit: () => void;
}) {
  const room = useRoomContext();
  const { localParticipant, isMicrophoneEnabled, isCameraEnabled, isScreenShareEnabled } =
    useLocalParticipant();
  const participants = useParticipants();

  const videoTracks = useTracks(
    [
      { source: Track.Source.ScreenShare, withPlaceholder: false },
      { source: Track.Source.Camera, withPlaceholder: false },
    ],
    { onlySubscribed: false },
  );

  const [drawer, setDrawer] = useState<"none" | "chat" | "qa" | "polls" | "people">("none");
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [unreadChat, setUnreadChat] = useState(0);
  const [chatText, setChatText] = useState("");
  const [chatLocked, setChatLocked] = useState(false);
  const [chimeEnabled, setChimeEnabled] = useState(true);
  const [raisedHands, setRaisedHands] = useState<
    Record<string, { name: string; ts: number }>
  >({});
  const [handRaised, setHandRaised] = useState(false);

  // Engagement tools state: Reactions, Pinned Card, Q&A, Live Polls
  const [reactions, setReactions] = useState<FloatingReaction[]>([]);
  const [reactionMenuOpen, setReactionMenuOpen] = useState(false);
  const [pinnedCard, setPinnedCard] = useState<PinnedCard | null>(null);
  const [pinnedDismissed, setPinnedDismissed] = useState(false);
  const [pinModalOpen, setPinModalOpen] = useState(false);
  const [pinDraft, setPinDraft] = useState<PinnedCard>({
    title: "",
    description: "",
    ctaLabel: "Open link",
    url: "",
  });
  const [pinError, setPinError] = useState("");

  const [qaItems, setQaItems] = useState<QaItem[]>([]);
  const [qaInput, setQaInput] = useState("");

  const [activePoll, setActivePoll] = useState<LivePoll | null>(null);
  const [pollQuestion, setPollQuestion] = useState("");
  const [pollOptions, setPollOptions] = useState<string[]>(["", "", ""]);

  const [toast, setToast] = useState(initialBanner);
  const [deviceMenu, setDeviceMenu] = useState<"none" | "audio" | "video">("none");
  const [videoDevices, setVideoDevices] = useState<MediaDeviceInfo[]>([]);
  const [audioDevices, setAudioDevices] = useState<MediaDeviceInfo[]>([]);
  const [activeVideoId, setActiveVideoId] = useState(initialVideoId);
  const [activeAudioId, setActiveAudioId] = useState(initialAudioId);
  const [ending, setEnding] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const shellRef = useRef<HTMLDivElement | null>(null);
  const [clock, setClock] = useState(() =>
    new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }),
  );
  const [actionBusyId, setActionBusyId] = useState<string | null>(null);

  const localRole = isHost ? "host" : parseParticipantRole(localParticipant);
  const isCoHost = localRole === "cohost";
  const canPublishVideo = isHost || isCoHost;
  const canSpeak = isHost || Boolean(localParticipant.permissions?.canPublish);

  const prevCanPublish = useRef<boolean>(Boolean(localParticipant.permissions?.canPublish));
  const prevRole = useRef<string>(localRole);
  const chimeEnabledRef = useRef<boolean>(chimeEnabled);
  const chatEndRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    chimeEnabledRef.current = chimeEnabled;
  }, [chimeEnabled]);

  // Auto-hide toast after 6s
  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(""), 6000);
    return () => clearTimeout(t);
  }, [toast]);

  // Automatic attendance logging (join + 60s heartbeat + leave)
  useEffect(() => {
    void api("live.attendance.join", { id: session.id }).catch(() => {});
    const heartbeat = setInterval(() => {
      void api("live.attendance.ping", { id: session.id }).catch(() => {});
    }, 60000);
    return () => {
      clearInterval(heartbeat);
      void api("live.attendance.leave", { id: session.id }).catch(() => {});
    };
  }, [session.id]);

  // Track browser fullscreen state
  useEffect(() => {
    if (typeof document === "undefined") return;
    const onFsChange = () => setIsFullscreen(Boolean(document.fullscreenElement));
    document.addEventListener("fullscreenchange", onFsChange);
    return () => document.removeEventListener("fullscreenchange", onFsChange);
  }, []);

  async function toggleFullscreen() {
    if (typeof document === "undefined") return;
    try {
      if (document.fullscreenElement) {
        await document.exitFullscreen();
      } else if (shellRef.current?.requestFullscreen) {
        await shellRef.current.requestFullscreen();
      } else {
        // iOS Safari fallback: trigger native fullscreen on the active video element
        const videoEl = shellRef.current?.querySelector("video") as
          | (HTMLVideoElement & { webkitEnterFullscreen?: () => void })
          | null;
        if (videoEl?.webkitEnterFullscreen) {
          videoEl.webkitEnterFullscreen();
        }
      }
    } catch {
      // ignore fullscreen errors
    }
  }

  // Live clock in bottom-left like Google Meet
  useEffect(() => {
    const interval = setInterval(() => {
      setClock(
        new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }),
      );
    }, 15000);
    return () => clearInterval(interval);
  }, []);

  // Notify student when host grants/revokes mic or invites them on stage as Co-Host
  useEffect(() => {
    const currentCanPublish = Boolean(localParticipant.permissions?.canPublish);
    if (!isHost) {
      if (localRole === "cohost" && prevRole.current !== "cohost") {
        setToast(
          "You've been invited on stage as a Co-Host! You can now turn on your mic, camera, or screen share.",
        );
      } else if (currentCanPublish !== prevCanPublish.current) {
        if (currentCanPublish) {
          setToast(
            "The host approved you to speak! Click the microphone button to unmute.",
          );
        } else {
          void localParticipant.setMicrophoneEnabled(false).catch(() => {});
          void localParticipant.setCameraEnabled(false).catch(() => {});
          void localParticipant.setScreenShareEnabled(false).catch(() => {});
          setHandRaised(false);
          setToast("You have been returned to watch-only mode by the host.");
        }
      }
    }
    prevCanPublish.current = currentCanPublish;
    prevRole.current = localRole;
  }, [isHost, localRole, localParticipant, localParticipant.permissions?.canPublish]);

  // Refresh devices for host in-call switcher
  useEffect(() => {
    if (!isHost || typeof navigator === "undefined" || !navigator.mediaDevices) return;
    const load = async () => {
      try {
        const list = await navigator.mediaDevices.enumerateDevices();
        setVideoDevices(list.filter((d) => d.kind === "videoinput"));
        setAudioDevices(list.filter((d) => d.kind === "audioinput"));
      } catch {
        // ignore
      }
    };
    void load();
    navigator.mediaDevices.addEventListener("devicechange", load);
    return () => navigator.mediaDevices.removeEventListener("devicechange", load);
  }, [isHost]);

  const spawnFloatingReaction = useCallback((reaction: FloatingReaction) => {
    setReactions((prev) => [...prev.slice(-24), reaction]);
    setTimeout(() => {
      setReactions((prev) => prev.filter((item) => item.id !== reaction.id));
    }, 2900);
  }, []);

  // LiveKit DataChannel for chat, raise hand + chime, chat lock, reactions, pinned cards, Q&A, polls
  const { send } = useDataChannel("ea-live-events", (msg) => {
    try {
      const decoded = new TextDecoder().decode(msg.payload);
      const packet = JSON.parse(decoded) as DataPacket;
      if (packet.type === "chat") {
        setMessages((prev) => [...prev.slice(-199), packet.payload]);
        if (drawer !== "chat") {
          setUnreadChat((c) => c + 1);
        }
      } else if (packet.type === "hand") {
        setRaisedHands((prev) => {
          const next = { ...prev };
          if (packet.raised) {
            next[packet.identity] = { name: packet.name, ts: packet.ts };
          } else {
            delete next[packet.identity];
          }
          return next;
        });
        if (isHost && packet.raised) {
          setToast(`${packet.name} raised their hand.`);
          if (chimeEnabledRef.current) {
            playGentleChime();
          }
        }
      } else if (packet.type === "chat_lock") {
        setChatLocked(packet.locked);
        if (!isHost) {
          setToast(
            packet.locked
              ? "The host paused student chat."
              : "Student chat is open again.",
          );
        }
      } else if (packet.type === "reaction") {
        spawnFloatingReaction(packet.payload);
      } else if (packet.type === "pinned") {
        setPinnedCard(packet.card);
        setPinnedDismissed(false);
        if (packet.card && !isHost) {
          setToast(`Host pinned: ${packet.card.title}`);
        }
      } else if (packet.type === "poll_state") {
        setActivePoll(packet.poll);
        if (packet.poll && !packet.poll.closed && !isHost) {
          setToast(`Live poll: ${packet.poll.question}`);
        }
      } else if (packet.type === "poll_vote") {
        setActivePoll((prev) => {
          if (!prev || prev.id !== packet.pollId || prev.closed) return prev;
          return {
            ...prev,
            votes: { ...prev.votes, [packet.voterId]: packet.optionId },
          };
        });
      } else if (packet.type === "qa_add") {
        setQaItems((prev) => {
          if (prev.some((q) => q.id === packet.item.id)) return prev;
          return [...prev.slice(-99), packet.item];
        });
      } else if (packet.type === "qa_upvote") {
        setQaItems((prev) =>
          prev.map((q) => {
            if (q.id !== packet.id) return q;
            const has = q.upvotes.includes(packet.voterId);
            return {
              ...q,
              upvotes: has
                ? q.upvotes.filter((v) => v !== packet.voterId)
                : [...q.upvotes, packet.voterId],
            };
          }),
        );
      } else if (packet.type === "qa_answered") {
        setQaItems((prev) =>
          prev.map((q) =>
            q.id === packet.id ? { ...q, answered: packet.answered } : q,
          ),
        );
      } else if (packet.type === "sync_state") {
        if (!isHost) {
          setChatLocked(packet.chatLocked);
          setPinnedCard(packet.pinnedCard);
          setActivePoll(packet.poll);
          setQaItems((prev) => (prev.length ? prev : packet.qaItems));
        }
      }
    } catch {
      // ignore malformed packets
    }
  });

  useEffect(() => {
    if (drawer === "chat") {
      setUnreadChat(0);
      chatEndRef.current?.scrollIntoView({ behavior: "smooth" });
    }
  }, [drawer, messages.length]);

  const sendPacket = useCallback(
    async (packet: DataPacket) => {
      const bytes = new TextEncoder().encode(JSON.stringify(packet));
      await send(bytes, { reliable: true });
    },
    [send],
  );

  // Keep late joiners in sync with chat lock, pinned card, active poll, and Q&A
  useEffect(() => {
    if (!isHost) return;
    if (!chatLocked && !pinnedCard && !activePoll && qaItems.length === 0) return;
    void sendPacket({
      type: "sync_state",
      chatLocked,
      pinnedCard,
      poll: activePoll,
      qaItems,
    }).catch(() => {});
  }, [isHost, chatLocked, pinnedCard, activePoll, qaItems, participants.length, sendPacket]);

  async function handleSendReaction(emoji: string) {
    setReactionMenuOpen(false);
    const payload: FloatingReaction = {
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      emoji,
      senderName: (localParticipant.name || "Student").split(/\s+/)[0],
      x: 12 + Math.round(Math.random() * 76),
    };
    spawnFloatingReaction(payload);
    await sendPacket({ type: "reaction", payload });
  }

  async function handleSavePinnedCard(e: React.FormEvent) {
    e.preventDefault();
    const title = pinDraft.title.trim();
    const url = pinDraft.url.trim();
    const ctaLabel = pinDraft.ctaLabel.trim() || "Open link";
    if (!title) {
      setPinError("Enter a title for the pinned card.");
      return;
    }
    if (!isSafeHttpUrl(url)) {
      setPinError("Enter a valid https:// or http:// link.");
      return;
    }
    const card: PinnedCard = {
      title,
      description: pinDraft.description?.trim() || "",
      ctaLabel,
      url,
    };
    setPinError("");
    setPinnedCard(card);
    setPinnedDismissed(false);
    setPinModalOpen(false);
    await sendPacket({ type: "pinned", card });
    setToast("Pinned link is now live for all students.");
  }

  async function handleUnpinCard() {
    setPinnedCard(null);
    setPinModalOpen(false);
    await sendPacket({ type: "pinned", card: null });
    setToast("Pinned link removed.");
  }

  async function handleSubmitQa(e: React.FormEvent) {
    e.preventDefault();
    const text = qaInput.trim();
    if (!text) return;
    const item: QaItem = {
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      authorId: localParticipant.identity,
      authorName: localParticipant.name || (isHost ? session.host : "Student"),
      text,
      ts: Date.now(),
      upvotes: [localParticipant.identity],
      answered: false,
    };
    setQaInput("");
    setQaItems((prev) => [...prev.slice(-99), item]);
    await sendPacket({ type: "qa_add", item });
  }

  async function handleUpvoteQa(id: string) {
    const voterId = localParticipant.identity;
    setQaItems((prev) =>
      prev.map((q) => {
        if (q.id !== id) return q;
        const has = q.upvotes.includes(voterId);
        return {
          ...q,
          upvotes: has
            ? q.upvotes.filter((v) => v !== voterId)
            : [...q.upvotes, voterId],
        };
      }),
    );
    await sendPacket({ type: "qa_upvote", id, voterId });
  }

  async function handleToggleQaAnswered(id: string, next: boolean) {
    setQaItems((prev) =>
      prev.map((q) => (q.id === id ? { ...q, answered: next } : q)),
    );
    await sendPacket({ type: "qa_answered", id, answered: next });
  }

  async function handleLaunchPoll(e: React.FormEvent) {
    e.preventDefault();
    const question = pollQuestion.trim();
    const cleaned = pollOptions.map((o) => o.trim()).filter(Boolean);
    if (!question || cleaned.length < 2) {
      setToast("Add a poll question and at least 2 options.");
      return;
    }
    const poll: LivePoll = {
      id: `poll-${Date.now()}`,
      question,
      options: cleaned.map((label, idx) => ({ id: `opt-${idx}`, label })),
      votes: {},
      closed: false,
    };
    setActivePoll(poll);
    setPollQuestion("");
    setPollOptions(["", "", ""]);
    await sendPacket({ type: "poll_state", poll });
    setToast("Live poll launched to all students!");
  }

  async function handleVotePoll(optionId: string) {
    if (!activePoll || activePoll.closed) return;
    const voterId = localParticipant.identity;
    setActivePoll((prev) =>
      prev ? { ...prev, votes: { ...prev.votes, [voterId]: optionId } } : prev,
    );
    await sendPacket({
      type: "poll_vote",
      pollId: activePoll.id,
      optionId,
      voterId,
    });
  }

  async function handleClosePoll() {
    if (!activePoll) return;
    const closed = { ...activePoll, closed: true };
    setActivePoll(closed);
    await sendPacket({ type: "poll_state", poll: closed });
  }

  async function handleClearPoll() {
    setActivePoll(null);
    await sendPacket({ type: "poll_state", poll: null });
  }

  async function toggleChatLock() {
    if (!isHost) return;
    const next = !chatLocked;
    setChatLocked(next);
    await sendPacket({ type: "chat_lock", locked: next });
    setToast(
      next
        ? "Chat muted for students (host & co-hosts can still post)."
        : "Chat unmuted for everyone.",
    );
  }

  async function handleSendChat(e: React.FormEvent) {
    e.preventDefault();
    if (chatLocked && !isHost && !isCoHost) return;
    const trimmed = chatText.trim();
    if (!trimmed) return;
    const payload: ChatMessage = {
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      senderId: localParticipant.identity,
      senderName: localParticipant.name || (isHost ? session.host : "Student"),
      isHost,
      isCoHost,
      text: trimmed,
      ts: Date.now(),
    };
    setChatText("");
    setMessages((prev) => [...prev.slice(-199), payload]);
    await sendPacket({ type: "chat", payload });
  }

  async function toggleRaiseHand() {
    const next = !handRaised;
    setHandRaised(next);
    const identity = localParticipant.identity;
    const name = localParticipant.name || "Student";
    setRaisedHands((prev) => {
      const copy = { ...prev };
      if (next) copy[identity] = { name, ts: Date.now() };
      else delete copy[identity];
      return copy;
    });
    await sendPacket({
      type: "hand",
      identity,
      name,
      raised: next,
      ts: Date.now(),
    });
  }

  async function handleSpeakerPermission(
    participantIdentity: string,
    mode: StageMode,
  ) {
    setActionBusyId(participantIdentity);
    try {
      await api("live.speaker", {
        id: session.id,
        participantIdentity,
        mode,
      });
      if (mode === "viewer") {
        setRaisedHands((prev) => {
          const copy = { ...prev };
          delete copy[participantIdentity];
          return copy;
        });
      }
      setToast(
        mode === "cohost"
          ? "Co-Host invited on stage (mic, camera & screen share unlocked)."
          : mode === "speaker"
            ? "Speaker mic permission granted."
            : "Returned participant to watch-only mode.",
      );
    } catch (err) {
      setToast(
        err instanceof Error ? err.message : "Could not update speaker permission.",
      );
    } finally {
      setActionBusyId(null);
    }
  }

  async function handleRemoveParticipant(participantIdentity: string, name: string) {
    if (!window.confirm(`Remove ${name} from this live class?`)) return;
    setActionBusyId(participantIdentity);
    try {
      await api("live.remove", {
        id: session.id,
        participantIdentity,
      });
      setToast(`${name} was removed from the room.`);
    } catch (err) {
      setToast(err instanceof Error ? err.message : "Could not remove participant.");
    } finally {
      setActionBusyId(null);
    }
  }

  async function switchCamera(deviceId: string) {
    setActiveVideoId(deviceId);
    setDeviceMenu("none");
    await room.switchActiveDevice("videoinput", deviceId);
  }

  async function switchMicrophone(deviceId: string) {
    setActiveAudioId(deviceId);
    setDeviceMenu("none");
    await room.switchActiveDevice("audioinput", deviceId);
  }

  async function handleLeaveOrEnd() {
    if (isHost) {
      const endForAll = window.confirm(
        "End this live stream for everyone?\n\nStudents will be disconnected, and you can reuse this exact link anytime you want to go live again.",
      );
      if (!endForAll) return;
      setEnding(true);
      try {
        await api("live.end", { id: session.id });
      } catch {
        // still disconnect cleanly
      }
      await room.disconnect();
      onExit();
    } else {
      await room.disconnect();
      onExit();
    }
  }

  // Pick stage tracks: ScreenShare first, or side-by-side Host + Co-Host cameras when multiple cameras are live
  const publishedVideoTracks = videoTracks.filter(isTrackReference);
  const screenTrack = publishedVideoTracks.find(
    (t) => t.source === Track.Source.ScreenShare,
  );
  const cameraTracks = publishedVideoTracks
    .filter((t) => t.source === Track.Source.Camera)
    .sort((a, b) => {
      const aHost = parseParticipantRole(a.participant) === "host" ? 0 : 1;
      const bHost = parseParticipantRole(b.participant) === "host" ? 0 : 1;
      return aHost - bHost;
    });
  const hostCameraTrack = cameraTracks[0];

  const showMultiCamGrid = !screenTrack && cameraTracks.length >= 2;
  const mainTrack = screenTrack || hostCameraTrack;
  const pipTrack = screenTrack && hostCameraTrack ? hostCameraTrack : null;

  const speakingStudents = participants.filter(
    (p) =>
      parseParticipantRole(p) !== "host" &&
      Boolean(p.permissions?.canPublish) &&
      p.isMicrophoneEnabled,
  );

  const raisedHandList = Object.entries(raisedHands)
    .filter(([id]) => participants.some((p) => p.identity === id))
    .sort((a, b) => a[1].ts - b[1].ts);

  const sortedQa = useMemo(() => {
    return [...qaItems].sort((a, b) => {
      if (a.answered !== b.answered) return a.answered ? 1 : -1;
      if (b.upvotes.length !== a.upvotes.length) {
        return b.upvotes.length - a.upvotes.length;
      }
      return a.ts - b.ts;
    });
  }, [qaItems]);

  const openQaCount = qaItems.filter((q) => !q.answered).length;
  const totalPollVotes = activePoll ? Object.keys(activePoll.votes).length : 0;
  const myPollVote = activePoll
    ? activePoll.votes[localParticipant.identity]
    : undefined;

  return (
    <div ref={shellRef} className="meet-room-shell">
      {/* Compact Mobile Top Header (shown on phones & tablets) */}
      <div className="meet-mobile-topbar">
        <div className="meet-mobile-topbar-left">
          <span className="meet-live-pill is-live" style={{ padding: "3px 8px", fontSize: 10.5 }}>
            <span className="meet-pulse-dot" />
            Live
          </span>
          <span className="meet-mobile-topbar-title">{session.title}</span>
        </div>
        <div style={{ display: "flex", alignItems: "center", gap: 6, flexShrink: 0 }}>
          <button
            type="button"
            className="meet-secondary-btn"
            style={{ padding: "5px 9px", fontSize: 11.5 }}
            onClick={() => void onCopyLink()}
          >
            {copied ? <Check size={13} /> : <Copy size={13} />}
            <span>{copied ? "Copied" : "Link"}</span>
          </button>
          <button
            type="button"
            className="meet-secondary-btn"
            style={{ padding: "5px 8px" }}
            onClick={() => void toggleFullscreen()}
            aria-label={isFullscreen ? "Exit fullscreen" : "Enter fullscreen"}
          >
            {isFullscreen ? <Minimize2 size={14} /> : <Maximize2 size={14} />}
          </button>
        </div>
      </div>

      <div className="meet-room-body">
        {toast && (
          <div className="meet-toast" role="status">
            <span>{toast}</span>
            <button
              type="button"
              onClick={() => setToast("")}
              style={{
                background: "transparent",
                border: "none",
                color: "#9aa0a6",
                cursor: "pointer",
                padding: 2,
              }}
              aria-label="Dismiss notification"
            >
              <X size={16} />
            </button>
          </div>
        )}

        {/* Main Video Stage */}
        <div className="meet-stage-area">
          <div className="meet-main-tile">
            {showMultiCamGrid ? (
              <div className="meet-stage-grid">
                {cameraTracks.slice(0, 4).map((camTrack) => {
                  const role = parseParticipantRole(camTrack.participant);
                  return (
                    <div
                      key={camTrack.participant.identity}
                      className="meet-stage-grid-cell"
                    >
                      <VideoTrack trackRef={camTrack} />
                      <div className="meet-tile-label">
                        <Radio
                          size={13}
                          color={role === "host" ? "#ea4335" : "#34a853"}
                        />
                        <span>
                          {camTrack.participant.name || session.host}
                          {role === "cohost" ? " (Co-Host)" : ""}
                        </span>
                      </div>
                    </div>
                  );
                })}
              </div>
            ) : mainTrack ? (
              <>
                <VideoTrack trackRef={mainTrack} />
                <div className="meet-tile-label">
                  <Radio size={14} color="#ea4335" />
                  <span>
                    {mainTrack.source === Track.Source.ScreenShare
                      ? `${mainTrack.participant.name || session.host} is presenting`
                      : mainTrack.participant.name || session.host}
                  </span>
                </div>
              </>
            ) : (
              <div className="meet-preview-placeholder">
                <div className="meet-avatar-circle">
                  {(session.host || "H").slice(0, 1).toUpperCase()}
                </div>
                <strong style={{ color: "#fff", fontSize: 18 }}>
                  {isHost
                    ? "Your camera is turned off"
                    : `Waiting for ${session.host}'s video…`}
                </strong>
                <span style={{ fontSize: 13 }}>
                  {isHost
                    ? "Turn on your camera or OBS Virtual Camera from the bottom bar."
                    : "Audio and chat are active."}
                </span>
              </div>
            )}

            {pipTrack && (
              <div className="meet-pip-tile">
                <VideoTrack trackRef={pipTrack} />
              </div>
            )}

            {/* Floating Emoji Reactions */}
            {reactions.length > 0 && (
              <div className="meet-reactions-layer" aria-hidden="true">
                {reactions.map((r) => (
                  <div
                    key={r.id}
                    className="meet-reaction-bubble"
                    style={{ left: `${r.x}%` }}
                  >
                    <span className="meet-reaction-emoji">{r.emoji}</span>
                    <span className="meet-reaction-name">{r.senderName}</span>
                  </div>
                ))}
              </div>
            )}

            {/* Pinned Link / Live Offer Card */}
            {pinnedCard && !pinnedDismissed && isSafeHttpUrl(pinnedCard.url) && (
              <div className="meet-pinned-card">
                <div className="meet-pinned-head">
                  <span className="meet-pinned-badge">
                    <Pin size={12} /> Pinned by host
                  </span>
                  <div style={{ display: "flex", gap: 4 }}>
                    {isHost && (
                      <button
                        type="button"
                        onClick={() => void handleUnpinCard()}
                        style={{
                          background: "transparent",
                          border: "none",
                          color: "#f8b4b0",
                          fontSize: 11,
                          fontWeight: 600,
                          cursor: "pointer",
                        }}
                      >
                        Unpin
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => setPinnedDismissed(true)}
                      style={{
                        background: "transparent",
                        border: "none",
                        color: "#9aa0a6",
                        cursor: "pointer",
                        padding: 2,
                      }}
                      aria-label="Hide pinned card"
                    >
                      <X size={14} />
                    </button>
                  </div>
                </div>
                <strong style={{ fontSize: 14.5, lineHeight: 1.3 }}>
                  {pinnedCard.title}
                </strong>
                {pinnedCard.description && (
                  <p style={{ margin: 0, fontSize: 12.5, color: "#bdc1c6", lineHeight: 1.4 }}>
                    {pinnedCard.description}
                  </p>
                )}
                <a
                  href={pinnedCard.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="meet-pinned-cta"
                >
                  <span>{pinnedCard.ctaLabel}</span>
                  <ExternalLink size={13} />
                </a>
              </div>
            )}
          </div>

          {speakingStudents.length > 0 && (
            <div className="meet-speakers-strip">
              {speakingStudents.map((p) => (
                <div key={p.identity} className="meet-speaker-chip">
                  <Mic size={14} color="#34a853" />
                  <span>{p.name || "Student"} is speaking</span>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Collapsible Side Drawer (Chat, Q&A, Polls, or People) */}
        {drawer !== "none" && (
          <aside
            className="meet-drawer"
            aria-label={
              drawer === "chat"
                ? "In-call messages"
                : drawer === "qa"
                  ? "Questions and answers"
                  : drawer === "polls"
                    ? "Live polls"
                    : "People"
            }
          >
            <div className="meet-drawer-header">
              <h2>
                {drawer === "chat"
                  ? "In-call messages"
                  : drawer === "qa"
                    ? `Q&A (${openQaCount} open)`
                    : drawer === "polls"
                      ? "Live poll"
                      : `People (${participants.length})`}
              </h2>
              <div className="meet-drawer-tools">
                {isHost && drawer === "chat" && (
                  <button
                    type="button"
                    className={`meet-drawer-pill-btn ${chatLocked ? "is-locked" : ""}`}
                    onClick={() => void toggleChatLock()}
                    title={
                      chatLocked
                        ? "Unmute chat for students"
                        : "Mute chat for students (host-only)"
                    }
                  >
                    {chatLocked ? <Lock size={12} /> : <Unlock size={12} />}
                    {chatLocked ? "Chat muted" : "Mute chat"}
                  </button>
                )}
                {isHost && drawer === "people" && (
                  <button
                    type="button"
                    className="meet-drawer-pill-btn"
                    onClick={() => setChimeEnabled((v) => !v)}
                    title={
                      chimeEnabled
                        ? "Mute hand-raise chime"
                        : "Enable hand-raise chime"
                    }
                  >
                    {chimeEnabled ? <Bell size={12} /> : <BellOff size={12} />}
                    {chimeEnabled ? "Chime on" : "Chime off"}
                  </button>
                )}
                <button
                  type="button"
                  className="meet-drawer-close"
                  onClick={() => setDrawer("none")}
                  aria-label="Close panel"
                >
                  <X size={18} />
                </button>
              </div>
            </div>

            {drawer === "chat" ? (
              <>
                <div className="meet-drawer-body">
                  {messages.length === 0 ? (
                    <p style={{ color: "#5f6368", fontSize: 13, textAlign: "center", marginTop: 24 }}>
                      Messages are visible to everyone in this live class.
                    </p>
                  ) : (
                    messages.map((m) => (
                      <div key={m.id} className="meet-chat-msg">
                        <div className="meet-chat-meta">
                          <strong>{m.senderName}</strong>
                          {m.isHost && <span className="meet-host-tag">Host</span>}
                          {!m.isHost && m.isCoHost && (
                            <span className="meet-cohost-tag">Co-Host</span>
                          )}
                          <span>
                            {new Date(m.ts).toLocaleTimeString([], {
                              hour: "2-digit",
                              minute: "2-digit",
                            })}
                          </span>
                        </div>
                        <div className="meet-chat-bubble">{m.text}</div>
                      </div>
                    ))
                  )}
                  <div ref={chatEndRef} />
                </div>
                {chatLocked && !isHost && !isCoHost ? (
                  <div className="meet-chat-locked-notice">
                    <Lock size={14} />
                    <span>Chat is currently paused by the host</span>
                  </div>
                ) : (
                  <form className="meet-chat-form" onSubmit={(e) => void handleSendChat(e)}>
                    <input
                      value={chatText}
                      onChange={(e) => setChatText(e.target.value)}
                      placeholder={
                        chatLocked
                          ? "Chat muted for students — post as host"
                          : "Send a message to everyone"
                      }
                      maxLength={800}
                    />
                    <button
                      type="submit"
                      className="meet-chat-send"
                      disabled={!chatText.trim()}
                      aria-label="Send message"
                    >
                      <Send size={16} />
                    </button>
                  </form>
                )}
              </>
            ) : drawer === "qa" ? (
              <>
                <div className="meet-drawer-body">
                  {sortedQa.length === 0 ? (
                    <p style={{ color: "#5f6368", fontSize: 13, textAlign: "center", marginTop: 24 }}>
                      No questions yet. Students can ask questions here and upvote
                      the ones they want answered first.
                    </p>
                  ) : (
                    sortedQa.map((q) => {
                      const voted = q.upvotes.includes(localParticipant.identity);
                      return (
                        <div
                          key={q.id}
                          className={`meet-qa-card ${q.answered ? "is-answered" : ""}`}
                        >
                          <div style={{ fontSize: 13.5, color: "#202124", lineHeight: 1.45 }}>
                            {q.text}
                          </div>
                          <div className="meet-qa-footer">
                            <span>
                              {q.authorName}
                              {q.answered ? " · Answered" : ""}
                            </span>
                            <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                              <button
                                type="button"
                                className={`meet-upvote-btn ${voted ? "is-voted" : ""}`}
                                onClick={() => void handleUpvoteQa(q.id)}
                                title="Upvote question"
                              >
                                <ThumbsUp size={12} />
                                {q.upvotes.length}
                              </button>
                              {isHost && (
                                <button
                                  type="button"
                                  className="meet-mini-btn"
                                  onClick={() =>
                                    void handleToggleQaAnswered(q.id, !q.answered)
                                  }
                                >
                                  <CheckCircle2
                                    size={12}
                                    style={{ verticalAlign: "middle", marginRight: 4 }}
                                  />
                                  {q.answered ? "Reopen" : "Answered"}
                                </button>
                              )}
                            </div>
                          </div>
                        </div>
                      );
                    })
                  )}
                </div>
                <form className="meet-chat-form" onSubmit={(e) => void handleSubmitQa(e)}>
                  <input
                    value={qaInput}
                    onChange={(e) => setQaInput(e.target.value)}
                    placeholder="Ask a question for the host…"
                    maxLength={500}
                  />
                  <button
                    type="submit"
                    className="meet-chat-send"
                    disabled={!qaInput.trim()}
                    aria-label="Submit question"
                  >
                    <Send size={16} />
                  </button>
                </form>
              </>
            ) : drawer === "polls" ? (
              <div className="meet-drawer-body">
                {activePoll ? (
                  <div className="meet-poll-box">
                    <div
                      style={{
                        display: "flex",
                        justifyContent: "space-between",
                        alignItems: "center",
                        gap: 8,
                      }}
                    >
                      <strong style={{ fontSize: 14.5, color: "#202124" }}>
                        {activePoll.question}
                      </strong>
                      <span style={{ fontSize: 11.5, color: "#5f6368", whiteSpace: "nowrap" }}>
                        {totalPollVotes} vote{totalPollVotes === 1 ? "" : "s"}
                      </span>
                    </div>
                    {activePoll.options.map((opt) => {
                      const count = Object.values(activePoll.votes).filter(
                        (v) => v === opt.id,
                      ).length;
                      const pct =
                        totalPollVotes > 0
                          ? Math.round((count / totalPollVotes) * 100)
                          : 0;
                      const picked = myPollVote === opt.id;
                      return (
                        <button
                          key={opt.id}
                          type="button"
                          className={`meet-poll-option ${picked ? "is-picked" : ""}`}
                          disabled={activePoll.closed}
                          onClick={() => void handleVotePoll(opt.id)}
                        >
                          <div
                            className="meet-poll-bar"
                            style={{ width: `${pct}%` }}
                          />
                          <span>
                            {opt.label}
                            {picked ? " ✓" : ""}
                          </span>
                          <span style={{ fontWeight: 700, fontSize: 12 }}>
                            {pct}% ({count})
                          </span>
                        </button>
                      );
                    })}
                    {activePoll.closed && (
                      <span style={{ fontSize: 12, color: "#5f6368" }}>
                        Poll closed by host.
                      </span>
                    )}
                    {isHost && (
                      <div style={{ display: "flex", gap: 8, marginTop: 4 }}>
                        {!activePoll.closed && (
                          <button
                            type="button"
                            className="meet-mini-btn"
                            onClick={() => void handleClosePoll()}
                          >
                            Close voting
                          </button>
                        )}
                        <button
                          type="button"
                          className="meet-mini-btn is-danger"
                          onClick={() => void handleClearPoll()}
                        >
                          End &amp; clear poll
                        </button>
                      </div>
                    )}
                  </div>
                ) : !isHost ? (
                  <p style={{ color: "#5f6368", fontSize: 13, textAlign: "center", marginTop: 24 }}>
                    No active poll right now. When your instructor launches a poll,
                    it will appear here immediately.
                  </p>
                ) : null}

                {isHost && !activePoll && (
                  <form
                    className="meet-poll-form"
                    onSubmit={(e) => void handleLaunchPoll(e)}
                  >
                    <strong style={{ fontSize: 14, color: "#202124" }}>
                      Launch a live poll
                    </strong>
                    <input
                      value={pollQuestion}
                      onChange={(e) => setPollQuestion(e.target.value)}
                      placeholder="Ask your class a question…"
                      required
                      maxLength={220}
                    />
                    {pollOptions.map((opt, idx) => (
                      <input
                        key={idx}
                        value={opt}
                        onChange={(e) =>
                          setPollOptions((prev) =>
                            prev.map((v, i) => (i === idx ? e.target.value : v)),
                          )
                        }
                        placeholder={`Option ${idx + 1}${idx < 2 ? " (required)" : " (optional)"}`}
                        required={idx < 2}
                        maxLength={120}
                      />
                    ))}
                    {pollOptions.length < 4 && (
                      <button
                        type="button"
                        className="meet-mini-btn"
                        style={{ width: "fit-content" }}
                        onClick={() => setPollOptions((prev) => [...prev, ""])}
                      >
                        + Add option
                      </button>
                    )}
                    <button
                      type="submit"
                      className="meet-primary-btn"
                      style={{ padding: "10px 16px", fontSize: 13.5 }}
                    >
                      Launch live poll
                    </button>
                  </form>
                )}
              </div>
            ) : (
              <div className="meet-drawer-body">
                {raisedHandList.length > 0 && (
                  <>
                    <div className="meet-people-section-title">
                      Raised hands ({raisedHandList.length})
                    </div>
                    {raisedHandList.map(([identity, info]) => {
                      const p = participants.find((item) => item.identity === identity);
                      const role = p ? parseParticipantRole(p) : "student";
                      const allowed = Boolean(p?.permissions?.canPublish);
                      return (
                        <div key={identity} className="meet-person-row is-hand">
                          <div className="meet-person-info">
                            <span className="meet-person-avatar">
                              {info.name.slice(0, 1).toUpperCase()}
                            </span>
                            <span className="meet-person-name">{info.name}</span>
                          </div>
                          {isHost && (
                            <div className="meet-person-actions">
                              {allowed ? (
                                <button
                                  type="button"
                                  className="meet-mini-btn is-danger"
                                  disabled={actionBusyId === identity}
                                  onClick={() =>
                                    void handleSpeakerPermission(identity, "viewer")
                                  }
                                >
                                  Revoke
                                </button>
                              ) : (
                                <>
                                  <button
                                    type="button"
                                    className="meet-mini-btn is-approve"
                                    disabled={actionBusyId === identity}
                                    onClick={() =>
                                      void handleSpeakerPermission(identity, "speaker")
                                    }
                                  >
                                    Mic
                                  </button>
                                  {role !== "cohost" && (
                                    <button
                                      type="button"
                                      className="meet-mini-btn"
                                      disabled={actionBusyId === identity}
                                      onClick={() =>
                                        void handleSpeakerPermission(identity, "cohost")
                                      }
                                      title="Invite on stage with camera & mic"
                                    >
                                      Co-Host
                                    </button>
                                  )}
                                </>
                              )}
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </>
                )}

                <div className="meet-people-section-title">
                  In this live class ({participants.length})
                </div>
                {participants.map((p) => {
                  const role = parseParticipantRole(p);
                  const allowed = Boolean(p.permissions?.canPublish);
                  const displayName = p.name || "Participant";
                  return (
                    <div key={p.identity} className="meet-person-row">
                      <div className="meet-person-info">
                        <span className="meet-person-avatar">
                          {displayName.slice(0, 1).toUpperCase()}
                        </span>
                        <div style={{ minWidth: 0 }}>
                          <div className="meet-person-name">
                            {displayName}
                            {p.identity === localParticipant.identity ? " (You)" : ""}
                          </div>
                          {role === "host" ? (
                            <span className="meet-host-tag">Host</span>
                          ) : role === "cohost" ? (
                            <span className="meet-cohost-tag">Co-Host</span>
                          ) : allowed ? (
                            <span style={{ fontSize: 11, color: "#137333", fontWeight: 600 }}>
                              Mic enabled
                            </span>
                          ) : null}
                        </div>
                      </div>
                      {isHost && role !== "host" && (
                        <div className="meet-person-actions">
                          {allowed ? (
                            <button
                              type="button"
                              className="meet-mini-btn is-danger"
                              disabled={actionBusyId === p.identity}
                              onClick={() =>
                                void handleSpeakerPermission(p.identity, "viewer")
                              }
                            >
                              Revoke
                            </button>
                          ) : (
                            <>
                              <button
                                type="button"
                                className="meet-mini-btn"
                                disabled={actionBusyId === p.identity}
                                onClick={() =>
                                  void handleSpeakerPermission(p.identity, "speaker")
                                }
                              >
                                Mic
                              </button>
                              <button
                                type="button"
                                className="meet-mini-btn is-approve"
                                disabled={actionBusyId === p.identity}
                                onClick={() =>
                                  void handleSpeakerPermission(p.identity, "cohost")
                                }
                                title="Invite on stage with camera & mic"
                              >
                                Co-Host
                              </button>
                            </>
                          )}
                          <button
                            type="button"
                            className="meet-mini-btn is-danger"
                            disabled={actionBusyId === p.identity}
                            onClick={() =>
                              void handleRemoveParticipant(p.identity, displayName)
                            }
                            title="Remove from class"
                          >
                            <UserMinus size={13} />
                          </button>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </aside>
        )}
      </div>

      {/* Google Meet Bottom Control Bar */}
      <footer className="meet-controls-bar">
        <div className="meet-controls-left">
          <span className="meet-live-pill is-live">
            <span className="meet-pulse-dot" />
            Live
          </span>
          <span style={{ fontSize: 13, color: "#bdc1c6" }}>{clock}</span>
          <span className="meet-room-title">| {session.title}</span>
          <button
            type="button"
            className="meet-secondary-btn"
            style={{ padding: "6px 10px", fontSize: 12 }}
            onClick={() => void onCopyLink()}
            title="Copy live class link"
          >
            {copied ? <Check size={14} /> : <Copy size={14} />}
            <span>{copied ? "Copied" : "Link"}</span>
          </button>
        </div>

        <div className="meet-controls-center">
          {/* Microphone + Host Mic Device Picker */}
          <div className="meet-ctrl-group">
            <button
              type="button"
              className={`meet-circle-btn ${isMicrophoneEnabled ? "" : "is-off"}`}
              disabled={!canSpeak}
              onClick={() =>
                void localParticipant.setMicrophoneEnabled(!isMicrophoneEnabled)
              }
              title={
                !canSpeak
                  ? "Raise your hand to ask the host for microphone access"
                  : isMicrophoneEnabled
                    ? "Mute microphone"
                    : "Unmute microphone"
              }
            >
              {isMicrophoneEnabled ? <Mic size={20} /> : <MicOff size={20} />}
            </button>
            {isHost && (
              <>
                <button
                  type="button"
                  className="meet-split-caret"
                  onClick={() =>
                    setDeviceMenu((m) => (m === "audio" ? "none" : "audio"))
                  }
                  aria-label="Choose microphone"
                >
                  <ChevronUp size={15} />
                </button>
                {deviceMenu === "audio" && (
                  <div className="meet-device-popover">
                    <div className="meet-device-popover-title">Microphone</div>
                    {audioDevices.map((d, i) => (
                      <button
                        key={d.deviceId || i}
                        type="button"
                        className={`meet-device-option ${
                          activeAudioId === d.deviceId ? "is-selected" : ""
                        }`}
                        onClick={() => void switchMicrophone(d.deviceId)}
                      >
                        <span>{d.label || `Microphone ${i + 1}`}</span>
                        {activeAudioId === d.deviceId && <Check size={14} />}
                      </button>
                    ))}
                  </div>
                )}
              </>
            )}
          </div>

          {/* Host & Co-Host Camera (OBS Virtual Camera) + Switcher */}
          {canPublishVideo && (
            <div className="meet-ctrl-group">
              <button
                type="button"
                className={`meet-circle-btn ${isCameraEnabled ? "" : "is-off"}`}
                onClick={() =>
                  void localParticipant.setCameraEnabled(!isCameraEnabled)
                }
                title={isCameraEnabled ? "Turn off camera" : "Turn on camera"}
              >
                {isCameraEnabled ? <Video size={20} /> : <VideoOff size={20} />}
              </button>
              {isHost && (
                <>
                  <button
                    type="button"
                    className="meet-split-caret"
                    onClick={() =>
                      setDeviceMenu((m) => (m === "video" ? "none" : "video"))
                    }
                    aria-label="Choose camera or OBS Virtual Camera"
                  >
                    <ChevronUp size={15} />
                  </button>
                  {deviceMenu === "video" && (
                    <div className="meet-device-popover">
                      <div className="meet-device-popover-title">
                        Camera / OBS Virtual Camera
                      </div>
                      {videoDevices.map((d, i) => (
                        <button
                          key={d.deviceId || i}
                          type="button"
                          className={`meet-device-option ${
                            activeVideoId === d.deviceId ? "is-selected" : ""
                          }`}
                          onClick={() => void switchCamera(d.deviceId)}
                        >
                          <span>{d.label || `Camera ${i + 1}`}</span>
                          {activeVideoId === d.deviceId && <Check size={14} />}
                        </button>
                      ))}
                    </div>
                  )}
                </>
              )}
            </div>
          )}

          {/* Host & Co-Host Screen Share */}
          {canPublishVideo && (
            <button
              type="button"
              className={`meet-circle-btn ${isScreenShareEnabled ? "is-active" : ""}`}
              onClick={() =>
                void localParticipant.setScreenShareEnabled(!isScreenShareEnabled)
              }
              title={isScreenShareEnabled ? "Stop presenting" : "Present screen"}
            >
              <MonitorUp size={20} />
            </button>
          )}

          {/* Floating Emoji Reactions */}
          <div className="meet-ctrl-group">
            <button
              type="button"
              className={`meet-circle-btn ${reactionMenuOpen ? "is-active" : ""}`}
              onClick={() => setReactionMenuOpen((v) => !v)}
              title="Send a live reaction"
            >
              <Smile size={20} />
            </button>
            {reactionMenuOpen && (
              <div className="meet-reaction-popover">
                {REACTION_EMOJIS.map((emoji) => (
                  <button
                    key={emoji}
                    type="button"
                    className="meet-reaction-pick"
                    onClick={() => void handleSendReaction(emoji)}
                    aria-label={`React with ${emoji}`}
                  >
                    {emoji}
                  </button>
                ))}
              </div>
            )}
          </div>

          {/* Host Pin Link / Offer Card */}
          {isHost && (
            <button
              type="button"
              className={`meet-circle-btn ${pinnedCard ? "is-active" : ""}`}
              onClick={() => {
                setPinDraft(
                  pinnedCard ?? {
                    title: "",
                    description: "",
                    ctaLabel: "Open link",
                    url: "",
                  },
                );
                setPinError("");
                setPinModalOpen(true);
              }}
              title={pinnedCard ? "Edit or unpin live link" : "Pin a link or offer card"}
            >
              <Pin size={19} />
            </button>
          )}

          {/* Student Raise Hand */}
          {!isHost && (
            <button
              type="button"
              className={`meet-circle-btn ${handRaised ? "is-hand-up" : ""}`}
              onClick={() => void toggleRaiseHand()}
              title={handRaised ? "Lower hand" : "Raise hand to speak"}
            >
              <Hand size={20} />
            </button>
          )}

          {/* Hang up / End Live Stream */}
          <button
            type="button"
            className="meet-circle-btn is-hangup"
            disabled={ending}
            onClick={() => void handleLeaveOrEnd()}
            title={isHost ? "End live stream for everyone" : "Leave live class"}
          >
            <PhoneOff size={20} />
          </button>
        </div>

        <div className="meet-controls-right">
          <button
            type="button"
            className={`meet-circle-btn ${drawer === "chat" ? "is-active" : ""}`}
            onClick={() => setDrawer((d) => (d === "chat" ? "none" : "chat"))}
            title="In-call messages"
          >
            <MessageSquare size={19} />
            {unreadChat > 0 && (
              <span className="meet-badge-count">{unreadChat}</span>
            )}
          </button>

          <button
            type="button"
            className={`meet-circle-btn ${drawer === "qa" ? "is-active" : ""}`}
            onClick={() => setDrawer((d) => (d === "qa" ? "none" : "qa"))}
            title="Q&A"
          >
            <HelpCircle size={19} />
            {openQaCount > 0 && (
              <span className="meet-badge-count">{openQaCount}</span>
            )}
          </button>

          <button
            type="button"
            className={`meet-circle-btn ${drawer === "polls" ? "is-active" : ""}`}
            onClick={() => setDrawer((d) => (d === "polls" ? "none" : "polls"))}
            title="Live poll"
          >
            <BarChart3 size={19} />
            {activePoll && !activePoll.closed && (
              <span className="meet-badge-count is-alert">1</span>
            )}
          </button>

          <button
            type="button"
            className={`meet-circle-btn ${drawer === "people" ? "is-active" : ""}`}
            onClick={() => setDrawer((d) => (d === "people" ? "none" : "people"))}
            title="Participants and raised hands"
          >
            <Users size={19} />
            <span
              className={`meet-badge-count ${
                raisedHandList.length > 0 ? "is-alert" : ""
              }`}
            >
              {raisedHandList.length > 0
                ? raisedHandList.length
                : participants.length}
            </span>
          </button>

          <button
            type="button"
            className="meet-circle-btn"
            onClick={() => void toggleFullscreen()}
            title={isFullscreen ? "Exit fullscreen" : "Fullscreen"}
            aria-label={isFullscreen ? "Exit fullscreen" : "Fullscreen"}
          >
            {isFullscreen ? <Minimize2 size={18} /> : <Maximize2 size={18} />}
          </button>
        </div>
      </footer>

      {/* Host Pin Link / Offer Card Modal */}
      {isHost && pinModalOpen && (
        <div
          className="meet-modal-backdrop"
          onClick={() => setPinModalOpen(false)}
        >
          <form
            className="meet-modal-card"
            onClick={(e) => e.stopPropagation()}
            onSubmit={(e) => void handleSavePinnedCard(e)}
          >
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
              <h3>Pin a link or offer card</h3>
              <button
                type="button"
                className="meet-drawer-close"
                style={{ color: "#9aa0a6" }}
                onClick={() => setPinModalOpen(false)}
              >
                <X size={18} />
              </button>
            </div>
            <label className="meet-modal-field">
              Card title
              <input
                required
                value={pinDraft.title}
                onChange={(e) =>
                  setPinDraft({ ...pinDraft, title: e.target.value })
                }
                placeholder="e.g. Download today's workbook"
                maxLength={100}
              />
            </label>
            <label className="meet-modal-field">
              Short note (optional)
              <input
                value={pinDraft.description || ""}
                onChange={(e) =>
                  setPinDraft({ ...pinDraft, description: e.target.value })
                }
                placeholder="e.g. Grab the template we are building live"
                maxLength={180}
              />
            </label>
            <label className="meet-modal-field">
              Button text
              <input
                value={pinDraft.ctaLabel}
                onChange={(e) =>
                  setPinDraft({ ...pinDraft, ctaLabel: e.target.value })
                }
                placeholder="e.g. Open resource"
                maxLength={40}
              />
            </label>
            <label className="meet-modal-field">
              Destination URL
              <input
                type="url"
                required
                value={pinDraft.url}
                onChange={(e) =>
                  setPinDraft({ ...pinDraft, url: e.target.value })
                }
                placeholder="https://student.cleanbrandagency.com/shop/..."
              />
            </label>
            {pinError && <div className="meet-alert">{pinError}</div>}
            <div style={{ display: "flex", justifyContent: "space-between", gap: 8 }}>
              {pinnedCard ? (
                <button
                  type="button"
                  className="meet-secondary-btn"
                  style={{ borderColor: "rgba(234,67,53,0.5)", color: "#f8b4b0" }}
                  onClick={() => void handleUnpinCard()}
                >
                  Unpin card
                </button>
              ) : (
                <span />
              )}
              <div style={{ display: "flex", gap: 8 }}>
                <button
                  type="button"
                  className="meet-secondary-btn"
                  onClick={() => setPinModalOpen(false)}
                >
                  Cancel
                </button>
                <button type="submit" className="meet-primary-btn" style={{ padding: "10px 18px", fontSize: 13.5 }}>
                  Pin to room
                </button>
              </div>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
