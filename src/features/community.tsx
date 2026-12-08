"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import type { FormEvent } from "react";
import {
  CalendarDays,
  Check,
  ChevronUp,
  Copy,
  Download,
  MessageCircle,
  Plus,
  PanelsTopLeft,
  Radio,
  Users,
  Video,
} from "lucide-react";
import { useAcademy } from "@/components/academy-provider";
import { useRecord, useRecords } from "@/lib/hooks";
import { api } from "@/lib/api";
import { TRACKS, isPremium } from "@/lib/types";
import type {
  AcademyUser,
  CareerPathClassId,
  Discussion,
  Project,
  CommunityComment,
  LiveAttendanceRecord,
  LiveSession,
  LiveSessionAudienceType,
  PortfolioCritique,
} from "@/lib/types";
import {
  ActionMessage,
  Empty,
  ExternalLink,
  TrackSelect,
  dateLabel,
  trackName,
  useAction,
} from "./admin/shared";
import "./admin/admin.css";

export default function Community({
  section,
  id,
}: {
  section: string;
  id?: string;
}) {
  const { user } = useAcademy();
  if (!user)
    return (
      <Empty title="Your community is waiting">
        Sign in to join the conversation.
      </Empty>
    );
  const descriptions: Record<string, [string, string]> = {
    community: [
      "Better, together.",
      "Ask a question. Share a breakthrough. Find your people.",
    ],
    showcase: [
      "Built by our community.",
      "A home for the ideas, experiments, and projects you bring to life.",
    ],
    sessions: [
      "Learn in good company.",
      "Workshops, office hours, and conversations with people who do the work.",
    ],
  };
  const [title, description] = descriptions[section] ?? descriptions.community;
  return (
    <div className="community-workspace">
      <header className="page-header">
        <p className="eyebrow">THE COHORT LOUNGE</p>
        <h1>{title}</h1>
        <p className="muted">{description}</p>
      </header>
      <nav className="tabs" aria-label="Community sections">
        <Link
          href="/app/community"
          aria-current={section === "community" ? "page" : undefined}
        >
          Discussions
        </Link>
        <Link
          href="/app/showcase"
          aria-current={section === "showcase" ? "page" : undefined}
        >
          Project showcase
        </Link>
        <Link
          href="/app/sessions"
          aria-current={section === "sessions" ? "page" : undefined}
        >
          Live sessions
        </Link>
      </nav>
      {section === "showcase" ? (
        <Showcase user={user} />
      ) : section === "sessions" ? (
        <Sessions user={user} />
      ) : (
        <Discussions user={user} initialId={id} />
      )}
    </div>
  );
}

function Discussions({
  user,
  initialId,
}: {
  user: AcademyUser;
  initialId?: string;
}) {
  const premium = isPremium(user);
  const [track, setTrack] = useState<CareerPathClassId | "all">(
    premium ? "all" : user.enrolledClassId || "all",
  );
  // Free tier students are strictly filtered to their enrolled career path
  const filters: [string, "==" | "in" | "array-contains", unknown][] = !premium
    ? [["classId", "==", user.enrolledClassId]]
    : track === "all"
      ? []
      : [["classId", "==", track]];

  const records = useRecords<Discussion>("discussions", filters);
  const [query, setQuery] = useState("");
  const [compose, setCompose] = useState(false);
  const [expanded, setExpanded] = useState<string | null>(initialId ?? null);
  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const [postTrack, setPostTrack] = useState(user.enrolledClassId);
  const action = useAction();
  const items = records.data
    .filter((item) => {
      const matchesTrack = premium
        ? track === "all" || item.classId === track
        : item.classId === user.enrolledClassId;
      return (
        matchesTrack &&
        `${item.title} ${item.body} ${item.authorName}`
          .toLowerCase()
          .includes(query.toLowerCase())
      );
    })
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  async function submit(event: FormEvent) {
    event.preventDefault();
    await action.run(async () => {
      await api("discussion.create", {
        title,
        body,
        classId: premium ? postTrack : user.enrolledClassId,
      });
      setTitle("");
      setBody("");
      setCompose(false);
    }, "Your discussion is live.");
  }
  return (
    <>
      <div className="workspace-toolbar">
        <input
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          aria-label="Search discussions"
          placeholder="Search topics, questions, or people…"
        />
        {premium ? (
          <TrackSelect all value={track} onChange={setTrack} />
        ) : (
          <div
            style={{
              padding: "7px 14px",
              background: "#f1f5f9",
              border: "1px solid #cbd5e1",
              borderRadius: "6px",
              fontSize: "13px",
              fontWeight: 600,
              color: "#002751",
              whiteSpace: "nowrap",
            }}
          >
            Track: {trackName(user.enrolledClassId)}
          </div>
        )}
        <button
          className="btn btn-primary"
          onClick={() => setCompose(!compose)}
        >
          <Plus size={16} />
          Start a discussion
        </button>
      </div>
      <ActionMessage action={action} />
      {records.error && (
        <p role="alert" className="alert">
          {String(records.error)}
        </p>
      )}
      {compose && (
        <section className="card">
          <h2>Start a conversation</h2>
          <form className="workspace-form" onSubmit={submit}>
            {premium ? (
              <label>
                Track
                <TrackSelect
                  value={postTrack}
                  onChange={(value) => setPostTrack(value as CareerPathClassId)}
                />
              </label>
            ) : (
              <p
                style={{
                  margin: "0 0 16px",
                  fontSize: "14px",
                  color: "#334155",
                }}
              >
                Posting to your track:{" "}
                <strong style={{ color: "#002751" }}>
                  {trackName(user.enrolledClassId)}
                </strong>
              </p>
            )}
            <label>
              Title
              <input
                value={title}
                onChange={(event) => setTitle(event.target.value)}
                required
                maxLength={160}
                placeholder="What’s on your mind?"
              />
            </label>
            <label>
              Your question or idea
              <textarea
                value={body}
                onChange={(event) => setBody(event.target.value)}
                required
                maxLength={10000}
                rows={6}
                placeholder="Share some context so your cohort can help."
              />
            </label>
            <div className="workspace-inline">
              <button className="btn btn-primary" disabled={action.busy}>
                {action.busy ? "Posting…" : "Post discussion"}
              </button>
              <button
                className="btn btn-secondary"
                type="button"
                onClick={() => setCompose(false)}
              >
                Cancel
              </button>
            </div>
          </form>
        </section>
      )}
      <section className="workspace-stack">
        {items.map((item) => (
          <article key={item.id} className="card discussion-card">
            <div className="workspace-toolbar">
              <span className="badge">{trackName(item.classId)}</span>
              <span className="muted">{dateLabel(item.createdAt)}</span>
            </div>
            <h3>
              <button
                className="workspace-muted-button"
                style={{
                  color: "inherit",
                  font: "inherit",
                  textAlign: "left",
                  padding: 0,
                }}
                onClick={() =>
                  setExpanded(expanded === item.id ? null : item.id)
                }
                aria-expanded={expanded === item.id}
              >
                {item.title}
              </button>
            </h3>
            <p className="workspace-note">
              {expanded === item.id
                ? item.body
                : item.body.length > 260
                  ? `${item.body.slice(0, 260)}…`
                  : item.body}
            </p>
            <div className="workspace-toolbar">
              <div className="discussion-meta">
                <span className="discussion-avatar">
                  {item.authorName.slice(0, 1).toUpperCase()}
                </span>
                <strong>{item.authorName}</strong>
              </div>
              <div className="workspace-inline">
                <button
                  className="workspace-muted-button workspace-inline"
                  onClick={() =>
                    setExpanded(expanded === item.id ? null : item.id)
                  }
                >
                  <MessageCircle size={16} />
                  {expanded === item.id ? "Close replies" : "Join conversation"}
                </button>
                {(user.role === "Admin" || user.id === item.authorId) && (
                  <button
                    className="workspace-muted-button workspace-danger"
                    disabled={action.busy}
                    onClick={() => {
                      if (window.confirm("Delete this discussion?"))
                        void action.run(
                          () =>
                            api("community.delete", {
                              collection: "discussions",
                              id: item.id,
                            }),
                          "Discussion deleted.",
                        );
                    }}
                  >
                    Delete
                  </button>
                )}
              </div>
            </div>
            {expanded === item.id && (
              <Comments parentId={item.id} user={user} />
            )}
          </article>
        ))}
      </section>
      {!items.length && (
        <Empty
          title={
            records.loading
              ? "Loading conversations…"
              : query
                ? "No matching conversations"
                : "Be the first to say hello"
          }
        >
          {query
            ? "Try a different search or track."
            : "Introduce yourself, share what you’re learning, or ask your first question."}
        </Empty>
      )}
    </>
  );
}

function Comments({ parentId, user }: { parentId: string; user: AcademyUser }) {
  const records = useRecords<CommunityComment>("comments", [
    ["parentId", "==", parentId],
  ]);
  const [body, setBody] = useState("");
  const action = useAction();
  return (
    <section className="discussion-comments" aria-label="Replies">
      {records.error && (
        <p role="alert" className="alert">
          {String(records.error)}
        </p>
      )}
      {[...records.data]
        .sort((a, b) => a.createdAt.localeCompare(b.createdAt))
        .map((comment) => (
          <article className="discussion-comment" key={comment.id}>
            <div className="workspace-toolbar">
              <div className="discussion-meta">
                <strong>{comment.authorName}</strong>
                <span>{dateLabel(comment.createdAt)}</span>
              </div>
              {(user.role === "Admin" || user.id === comment.authorId) && (
                <button
                  className="workspace-muted-button workspace-danger"
                  disabled={action.busy}
                  onClick={() => {
                    if (window.confirm("Delete this reply?"))
                      void action.run(
                        () =>
                          api("community.delete", {
                            collection: "comments",
                            id: comment.id,
                          }),
                        "Reply deleted.",
                      );
                  }}
                >
                  Delete
                </button>
              )}
            </div>
            <p className="workspace-note">{comment.body}</p>
          </article>
        ))}
      {!records.data.length && (
        <p className="muted">
          {records.loading
            ? "Loading replies…"
            : "No replies yet. Add your perspective."}
        </p>
      )}
      <form
        className="workspace-form"
        onSubmit={(event) => {
          event.preventDefault();
          void action.run(async () => {
            await api("comment.create", { parentId, body });
            setBody("");
          }, "Reply posted.");
        }}
      >
        <label>
          Your reply
          <textarea
            value={body}
            onChange={(event) => setBody(event.target.value)}
            required
            maxLength={5000}
            placeholder="Keep it thoughtful and constructive…"
          />
        </label>
        <ActionMessage action={action} />
        <div>
          <button
            className="btn btn-secondary btn-small"
            disabled={action.busy}
          >
            {action.busy ? "Posting…" : "Post reply"}
          </button>
        </div>
      </form>
    </section>
  );
}

function Showcase({ user }: { user: AcademyUser }) {
  const records = useRecords<Project>("projects");
  const [track, setTrack] = useState<CareerPathClassId | "all">("all");
  const [sort, setSort] = useState("latest");
  const [query, setQuery] = useState("");
  const [compose, setCompose] = useState(false);
  const [expanded, setExpanded] = useState<string | null>(null);
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [url, setUrl] = useState("");
  const [projectTrack, setProjectTrack] = useState(user.enrolledClassId);
  const action = useAction();
  const items = records.data
    .filter(
      (item) =>
        (track === "all" || item.classId === track) &&
        `${item.title} ${item.description} ${item.authorName}`
          .toLowerCase()
          .includes(query.toLowerCase()),
    )
    .sort((a, b) =>
      sort === "popular"
        ? (b.votes ?? 0) - (a.votes ?? 0)
        : b.createdAt.localeCompare(a.createdAt),
    );
  return (
    <>
      <div className="workspace-toolbar">
        <input
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder="Find a project…"
          aria-label="Search projects"
        />
        <TrackSelect value={track} onChange={setTrack} all />
        <select
          value={sort}
          onChange={(event) => setSort(event.target.value)}
          aria-label="Sort projects"
        >
          <option value="latest">Latest projects</option>
          <option value="popular">Most appreciated</option>
        </select>
        <button
          className="btn btn-primary"
          onClick={() => setCompose(!compose)}
        >
          <Plus size={16} />
          Share your work
        </button>
      </div>
      <ActionMessage action={action} />
      {records.error && (
        <p className="alert" role="alert">
          {String(records.error)}
        </p>
      )}
      {compose && (
        <section className="card">
          <h2>Let your work speak</h2>
          <form
            className="workspace-form"
            onSubmit={(event) => {
              event.preventDefault();
              void action.run(async () => {
                await api("project.create", {
                  title,
                  description,
                  url,
                  classId: projectTrack,
                });
                setTitle("");
                setDescription("");
                setUrl("");
                setCompose(false);
              }, "Your project is in the showcase.");
            }}
          >
            <label>
              Project title
              <input
                value={title}
                onChange={(event) => setTitle(event.target.value)}
                required
                maxLength={160}
              />
            </label>
            <label>
              What did you build?
              <textarea
                value={description}
                onChange={(event) => setDescription(event.target.value)}
                required
                maxLength={5000}
                placeholder="Share the idea, your approach, and what you learned."
              />
            </label>
            <div className="grid-2">
              <label>
                Project or portfolio link
                <input
                  type="url"
                  required
                  value={url}
                  onChange={(event) => setUrl(event.target.value)}
                  placeholder="https://…"
                />
              </label>
              <label>
                Track
                <TrackSelect
                  value={projectTrack}
                  onChange={(value) =>
                    setProjectTrack(value as CareerPathClassId)
                  }
                />
              </label>
            </div>
            <div className="workspace-inline">
              <button className="btn btn-primary" disabled={action.busy}>
                {action.busy ? "Publishing…" : "Publish project"}
              </button>
              <button
                className="btn btn-secondary"
                type="button"
                onClick={() => setCompose(false)}
              >
                Cancel
              </button>
            </div>
          </form>
        </section>
      )}
      <section className="grid-3">
        {items.map((item) => (
          <article className="card project-card" key={item.id}>
            <div
              className="project-preview"
              style={{
                background: TRACKS.find((track) => track.id === item.classId)
                  ?.color,
              }}
            >
              <PanelsTopLeft size={32} aria-hidden="true" />
            </div>
            <span className="badge">{trackName(item.classId)}</span>
            <h3>{item.title}</h3>
            <p className="muted">{item.description}</p>
            <ExternalLink href={item.url}>View project</ExternalLink>
            <div className="discussion-meta">
              <span className="discussion-avatar">
                {item.authorName.slice(0, 1).toUpperCase()}
              </span>
              <strong>{item.authorName}</strong>
            </div>
            <div className="workspace-toolbar">
              <button
                className="vote-button"
                disabled={action.busy}
                aria-label={`Appreciate ${item.title}`}
                onClick={() =>
                  void action.run(
                    () => api("project.vote", { id: item.id }),
                    "Your appreciation has been updated.",
                  )
                }
              >
                <ChevronUp size={16} />
                <strong>{item.votes ?? 0}</strong>
              </button>
              <button
                className="workspace-muted-button workspace-inline"
                onClick={() =>
                  setExpanded(expanded === item.id ? null : item.id)
                }
              >
                <MessageCircle size={16} /> Comments
              </button>
              {(user.role === "Admin" || user.id === item.authorId) && (
                <button
                  className="workspace-muted-button workspace-danger"
                  disabled={action.busy}
                  onClick={() => {
                    if (
                      window.confirm("Remove this project from the showcase?")
                    )
                      void action.run(
                        () =>
                          api("community.delete", {
                            collection: "projects",
                            id: item.id,
                          }),
                        "Project removed.",
                      );
                  }}
                >
                  Delete
                </button>
              )}
            </div>
            {(user.id === item.authorId ||
              user.role === "Admin" ||
              (user.role === "Instructor" &&
                (user.instructorTrackIds ?? []).includes(item.classId))) && (
              <ProjectCritiquePanel project={item} user={user} />
            )}
            {expanded === item.id && (
              <Comments parentId={item.id} user={user} />
            )}
          </article>
        ))}
      </section>
      {!items.length && (
        <Empty
          title={
            records.loading ? "Loading projects…" : "Great work belongs here"
          }
        >
          Share your first project and inspire the next person in your cohort.
        </Empty>
      )}
    </>
  );
}

function ProjectCritiquePanel({
  project,
  user,
}: {
  project: Project;
  user: AcademyUser;
}) {
  const critique = useRecord<PortfolioCritique>(
    "projectCritiques",
    project.id,
  );
  const [feedback, setFeedback] = useState("");
  const action = useAction();
  const owns = user.id === project.authorId;
  const staff =
    user.role === "Admin" ||
    (user.role === "Instructor" &&
      (user.instructorTrackIds ?? []).includes(project.classId));
  return (
    <div className="workspace-stack">
      {owns && !critique.loading && !critique.data &&
        (isPremium(user) ? (
          <button
            className="btn btn-secondary btn-small"
            disabled={action.busy}
            onClick={() =>
              void action.run(
                () => api("project.critique.request", { id: project.id }),
                "Your portfolio critique has been requested.",
              )
            }
          >
            Request monthly portfolio critique
          </button>
        ) : (
          <Link className="text-link" href="/app/billing">
            Premium includes a monthly portfolio critique →
          </Link>
        ))}
      {critique.data?.status === "requested" && owns && (
        <p className="muted">Your critique is waiting for an instructor.</p>
      )}
      {critique.data?.status === "completed" && owns && (
        <div className="workspace-note">
          <strong>Instructor portfolio critique</strong>
          <p>{critique.data.feedback}</p>
        </div>
      )}
      {staff && critique.data?.status === "requested" && (
        <form
          className="workspace-form"
          onSubmit={(event) => {
            event.preventDefault();
            void action.run(
              () =>
                api("project.critique.respond", {
                  id: project.id,
                  feedback,
                }),
              "Portfolio critique sent to the student.",
            );
          }}
        >
          <label>
            Portfolio critique for {critique.data.studentName}
            <textarea
              required
              maxLength={30000}
              value={feedback}
              onChange={(event) => setFeedback(event.target.value)}
              placeholder="Highlight strengths, improvements, and the student's clearest next step."
            />
          </label>
          <button className="btn btn-primary btn-small" disabled={action.busy}>
            Send critique
          </button>
        </form>
      )}
      <ActionMessage action={action} />
      {critique.error && <p className="alert">{critique.error}</p>}
    </div>
  );
}

function sessionAudienceLabel(session: LiveSession): string {
  const type =
    session.audienceType ||
    (session.classId && session.classId !== "all" ? "track" : "all");
  if (type === "private") return "Private link (invite-only)";
  if (type === "premium") return "Premium subscribers";
  if (type === "free") return "Free students";
  if (type === "track" && session.classId !== "all") {
    return trackName(session.classId);
  }
  return "All students";
}

function Sessions({ user }: { user: AcademyUser }) {
  const router = useRouter();
  const records = useRecords<LiveSession>("sessions");
  const [track, setTrack] = useState<CareerPathClassId | "all">("all");
  const [view, setView] = useState("upcoming");
  const [editing, setEditing] = useState<LiveSession | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [attendanceView, setAttendanceView] = useState<{
    session: LiveSession;
    records: LiveAttendanceRecord[];
  } | null>(null);
  const action = useAction();
  const staff = user.role === "Admin" || user.role === "Instructor";
  const scopes =
    user.role === "Admin"
      ? TRACKS.map((track) => track.id)
      : (user.instructorTrackIds ?? []);
  const [now] = useState(() => Date.now());
  const items = records.data
    .filter((item) => {
      // Private invite-only links are hidden from the public student list
      if (item.audienceType === "private" && !staff) return false;
      const matchesTrack =
        track === "all" || item.classId === track || item.classId === "all";
      if (!matchesTrack) return false;
      if (item.status === "ended") return view === "past";
      // Scheduled and live links stay active in Upcoming & Live until the host ends them
      return view === "upcoming";
    })
    .sort((a, b) => {
      if (a.status === "live" && b.status !== "live") return -1;
      if (b.status === "live" && a.status !== "live") return 1;
      return view === "past"
        ? b.startsAt.localeCompare(a.startsAt)
        : a.startsAt.localeCompare(b.startsAt);
    });

  async function copySessionLink(id: string) {
    if (typeof window === "undefined") return;
    const link = `${window.location.origin}/app/live/${id}`;
    try {
      await navigator.clipboard.writeText(link);
      setCopiedId(id);
      setTimeout(() => setCopiedId((prev) => (prev === id ? null : prev)), 2000);
    } catch {
      // ignore clipboard error
    }
  }

  return (
    <>
      <div className="workspace-toolbar">
        <div className="workspace-inline">
          <TrackSelect value={track} onChange={setTrack} all />
          <select
            value={view}
            onChange={(event) => setView(event.target.value)}
            aria-label="Session period"
          >
            <option value="upcoming">Upcoming &amp; live</option>
            <option value="past">Past sessions</option>
          </select>
        </div>
        {staff && scopes.length > 0 && (
          <button
            className="btn btn-primary"
            onClick={() =>
              setEditing({
                id: "",
                title: "",
                description: "",
                classId: user.role === "Admin" ? "all" : scopes[0],
                audienceType: user.role === "Admin" ? "all" : "track",
                notifyPush: true,
                notifyWhatsapp: false,
                startsAt: "",
                endsAt: "",
                url: "",
                recordingUrl: "",
                host: user.name,
                status: "scheduled",
              })
            }
          >
            <Plus size={16} />
            Schedule live class
          </button>
        )}
      </div>
      <ActionMessage action={action} />
      {records.error && (
        <p role="alert" className="alert">
          {String(records.error)}
        </p>
      )}
      {editing && (
        <SessionEditor
          key={editing.id || "new"}
          initial={editing}
          user={user}
          close={() => setEditing(null)}
        />
      )}
      {attendanceView && (
        <section className="card">
          <div className="workspace-toolbar">
            <div>
              <h2 style={{ margin: 0 }}>
                Attendance — {attendanceView.session.title}
              </h2>
              <p className="muted" style={{ margin: "4px 0 0", fontSize: 13 }}>
                {attendanceView.records.length} attendee
                {attendanceView.records.length === 1 ? "" : "s"} logged
              </p>
            </div>
            <div className="workspace-inline">
              {attendanceView.records.length > 0 && (
                <button
                  type="button"
                  className="btn btn-secondary btn-small"
                  onClick={() =>
                    downloadAttendanceCsv(
                      attendanceView.session,
                      attendanceView.records,
                    )
                  }
                >
                  <Download size={14} />
                  Export CSV
                </button>
              )}
              <button
                type="button"
                className="btn btn-secondary btn-small"
                onClick={() => setAttendanceView(null)}
              >
                Close
              </button>
            </div>
          </div>
          {attendanceView.records.length === 0 ? (
            <p className="muted" style={{ marginTop: 12 }}>
              No attendance records logged for this session yet.
            </p>
          ) : (
            <div style={{ overflowX: "auto", marginTop: 12 }}>
              <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 13.5 }}>
                <thead>
                  <tr style={{ textAlign: "left", borderBottom: "1px solid #e2e8f0" }}>
                    <th style={{ padding: "8px 10px" }}>Name</th>
                    <th style={{ padding: "8px 10px" }}>Email</th>
                    <th style={{ padding: "8px 10px" }}>Role</th>
                    <th style={{ padding: "8px 10px" }}>Joined</th>
                    <th style={{ padding: "8px 10px" }}>Time in class</th>
                  </tr>
                </thead>
                <tbody>
                  {attendanceView.records.map((rec) => (
                    <tr key={rec.id} style={{ borderBottom: "1px solid #f1f5f9" }}>
                      <td style={{ padding: "8px 10px", fontWeight: 600 }}>
                        {rec.userName}
                      </td>
                      <td style={{ padding: "8px 10px" }}>
                        {rec.userEmail || "—"}
                      </td>
                      <td style={{ padding: "8px 10px" }}>{rec.role}</td>
                      <td style={{ padding: "8px 10px" }}>
                        {new Date(rec.joinedAt).toLocaleTimeString("en-NG", {
                          hour: "2-digit",
                          minute: "2-digit",
                        })}
                      </td>
                      <td style={{ padding: "8px 10px" }}>
                        {formatAttendanceDuration(rec.durationSeconds)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}
      <section className="workspace-stack">
        {items.map((item) => {
          const starts = new Date(item.startsAt);
          const isLive = item.status === "live";
          const isEnded = item.status === "ended";
          const canEdit =
            user.role === "Admin" ||
            (user.role === "Instructor" &&
              scopes.includes(item.classId as CareerPathClassId));
          return (
            <article className="card session-item" key={item.id}>
              <div className="session-date">
                <span>
                  {starts.toLocaleDateString("en-NG", { month: "short" })}
                </span>
                <strong>{starts.getDate()}</strong>
                <span>
                  {starts.toLocaleDateString("en-NG", { weekday: "short" })}
                </span>
              </div>
              <div className="session-content">
                <div className="workspace-toolbar">
                  <span className="badge">{sessionAudienceLabel(item)}</span>
                  {isLive && (
                    <span
                      className="workspace-status"
                      style={{
                        background: "#fee2e2",
                        color: "#b91c1c",
                        borderColor: "#fca5a5",
                        display: "inline-flex",
                        alignItems: "center",
                        gap: 6,
                      }}
                    >
                      <Radio size={13} />
                      Live now
                    </span>
                  )}
                </div>
                <h3>{item.title}</h3>
                <p className="muted">
                  Starts{" "}
                  {starts.toLocaleTimeString("en-NG", {
                    hour: "2-digit",
                    minute: "2-digit",
                  })}{" "}
                  ({Intl.DateTimeFormat().resolvedOptions().timeZone}) · Hosted
                  by {item.host} · Reusable live link
                </p>
                <p>{item.description}</p>
                <div className="workspace-inline">
                  {(canEdit || !isEnded) && (
                    <button
                      className="btn btn-primary btn-small"
                      disabled={action.busy}
                      onClick={() => router.push(`/app/live/${item.id}`)}
                    >
                      {canEdit ? <Radio size={15} /> : <Video size={15} />}
                      {canEdit
                        ? isLive
                          ? "Rejoin live studio"
                          : isEnded
                            ? "Reopen live studio"
                            : "Open live studio"
                        : isLive
                          ? "Join live class"
                          : "Open live room"}
                    </button>
                  )}
                  <button
                    className="btn btn-secondary btn-small"
                    onClick={() => void copySessionLink(item.id)}
                  >
                    {copiedId === item.id ? (
                      <Check size={15} />
                    ) : (
                      <Copy size={15} />
                    )}
                    {copiedId === item.id ? "Link copied" : "Copy class link"}
                  </button>
                  <button
                    className="btn btn-secondary btn-small"
                    onClick={() => downloadCalendar(item)}
                  >
                    <CalendarDays size={15} />
                    Add to calendar
                  </button>
                  {canEdit && (
                    <>
                      <button
                        className="btn btn-secondary btn-small"
                        disabled={action.busy}
                        onClick={() =>
                          void action.run(async () => {
                            const rows = await api<LiveAttendanceRecord[]>(
                              "live.attendance.list",
                              { id: item.id },
                            );
                            setAttendanceView({ session: item, records: rows });
                          }, "Attendance loaded.")
                        }
                      >
                        <Users size={15} />
                        Attendance
                      </button>
                      <button
                        className="btn btn-secondary btn-small"
                        disabled={action.busy}
                        onClick={() =>
                          void action.run(async () => {
                            const full = await api<LiveSession>("session.get", {
                              id: item.id,
                            });
                            setEditing(full);
                          }, "Session loaded.")
                        }
                      >
                        Edit
                      </button>
                      <button
                        className="workspace-muted-button workspace-danger"
                        disabled={action.busy}
                        onClick={() => {
                          if (window.confirm("Delete this scheduled session?"))
                            void action.run(
                              () => api("session.delete", { id: item.id }),
                              "Session deleted.",
                            );
                        }}
                      >
                        Delete
                      </button>
                    </>
                  )}
                </div>
              </div>
            </article>
          );
        })}
      </section>
      {!items.length && (
        <Empty
          title={
            records.loading
              ? "Loading sessions…"
              : view === "past"
                ? "No past sessions yet"
                : "The next conversation is on its way"
          }
        >
          {view === "past"
            ? "Completed sessions will be listed here."
            : "Upcoming workshops and office hours will appear here when scheduled."}
        </Empty>
      )}
    </>
  );
}

function SessionEditor({
  initial,
  user,
  close,
}: {
  initial: LiveSession;
  user: AcademyUser;
  close: () => void;
}) {
  const [session, setSession] = useState<LiveSession>({
    ...initial,
    audienceType:
      initial.audienceType ||
      (initial.classId && initial.classId !== "all" ? "track" : "all"),
    notifyPush: initial.notifyPush ?? true,
    notifyWhatsapp: initial.notifyWhatsapp ?? false,
  });
  const action = useAction();
  const allowed =
    user.role === "Admin"
      ? TRACKS.map((track) => track.id)
      : (user.instructorTrackIds ?? []);
  const audienceType: LiveSessionAudienceType =
    session.audienceType || "all";

  return (
    <section className="card">
      <div className="workspace-toolbar">
        <h2>{initial.id ? "Edit live class" : "Schedule a live class"}</h2>
        <button className="btn btn-secondary btn-small" onClick={close}>
          Close
        </button>
      </div>
      <form
        className="workspace-form"
        onSubmit={(event) => {
          event.preventDefault();
          void action.run(async () => {
            const starts = new Date(session.startsAt);
            if (Number.isNaN(starts.valueOf())) {
              throw new Error("Pick a valid start date and time.");
            }
            // No automatic stream cutoff — store a 2-hour default calendar duration
            const ends = new Date(starts.valueOf() + 2 * 60 * 60 * 1000);
            const resolvedClassId =
              audienceType === "track"
                ? session.classId === "all"
                  ? allowed[0] || "all"
                  : session.classId
                : "all";
            await api("session.save", {
              session: {
                ...session,
                classId: resolvedClassId,
                audienceType,
                notifyPush: session.notifyPush ?? true,
                notifyWhatsapp: session.notifyWhatsapp ?? false,
                url: "",
                recordingUrl: "",
                startsAt: starts.toISOString(),
                endsAt: ends.toISOString(),
              },
            });
            close();
          });
        }}
      >
        <label>
          Class title
          <input
            required
            value={session.title}
            onChange={(event) =>
              setSession({ ...session, title: event.target.value })
            }
            placeholder="e.g. Live Q&A and Portfolio Review"
          />
        </label>
        <label>
          Description
          <textarea
            required
            value={session.description}
            onChange={(event) =>
              setSession({ ...session, description: event.target.value })
            }
            placeholder="What will students learn in this live class?"
          />
        </label>
        <div className="grid-2">
          <label>
            Starts (your local time)
            <input
              required
              type="datetime-local"
              value={toLocalDate(session.startsAt)}
              onChange={(event) =>
                setSession({ ...session, startsAt: event.target.value })
              }
            />
            <small className="muted">
              No automatic cutoff — your link stays active for as long as you
              stream and can be reused anytime.
            </small>
          </label>
          <label>
            Email audience (notified when you go live)
            <select
              value={audienceType}
              onChange={(event) => {
                const next = event.target.value as LiveSessionAudienceType;
                setSession({
                  ...session,
                  audienceType: next,
                  classId:
                    next === "track"
                      ? session.classId === "all"
                        ? allowed[0] || "all"
                        : session.classId
                      : "all",
                });
              }}
            >
              {user.role === "Admin" && (
                <>
                  <option value="all">All registered students</option>
                  <option value="premium">Active Premium subscribers</option>
                  <option value="free">Free-tier students</option>
                </>
              )}
              <option value="track">Specific track</option>
              <option value="private">
                Private link (invite-only — no notifications)
              </option>
            </select>
          </label>
          {audienceType === "track" ? (
            <label>
              Track
              <TrackSelect
                all={false}
                allowed={allowed}
                value={session.classId === "all" ? allowed[0] || "all" : session.classId}
                onChange={(value) => setSession({ ...session, classId: value })}
              />
            </label>
          ) : (
            <label>
              Host
              <input
                required
                value={session.host}
                onChange={(event) =>
                  setSession({ ...session, host: event.target.value })
                }
              />
            </label>
          )}
        </div>
        {audienceType === "track" && (
          <label>
            Host
            <input
              required
              value={session.host}
              onChange={(event) =>
                setSession({ ...session, host: event.target.value })
              }
            />
          </label>
        )}
        {audienceType === "private" ? (
          <p
            className="muted"
            style={{
              margin: 0,
              fontSize: 13,
              padding: "10px 12px",
              borderRadius: "10px",
              background: "#f8fafc",
              border: "1px solid #e2e8f0",
            }}
          >
            <strong>Private invite-only link:</strong> This room is hidden from
            the student portal and sends <strong>zero notifications</strong>{" "}
            when you go live. Copy the link after saving and send it directly to
            whoever you want to invite — guests start in watch-only mode until
            you grant them mic or camera access.
          </p>
        ) : (
          <>
            <fieldset
              style={{
                border: "1px solid #e2e8f0",
                borderRadius: "10px",
                padding: "12px 14px",
                display: "flex",
                flexDirection: "column",
                gap: "8px",
              }}
            >
              <legend style={{ fontSize: 13, fontWeight: 600, padding: "0 6px" }}>
                Go-live notification channels
              </legend>
              <label
                style={{
                  display: "flex",
                  alignItems: "center",
                  gap: "8px",
                  fontSize: 13.5,
                  flexDirection: "row",
                }}
              >
                <input type="checkbox" checked disabled />
                <span>Email notification (always sent when you go live)</span>
              </label>
              <label
                style={{
                  display: "flex",
                  alignItems: "center",
                  gap: "8px",
                  fontSize: 13.5,
                  flexDirection: "row",
                }}
              >
                <input
                  type="checkbox"
                  checked={session.notifyPush ?? true}
                  onChange={(e) =>
                    setSession({ ...session, notifyPush: e.target.checked })
                  }
                />
                <span>Web Push + in-app notification</span>
              </label>
              <label
                style={{
                  display: "flex",
                  alignItems: "center",
                  gap: "8px",
                  fontSize: 13.5,
                  flexDirection: "row",
                }}
              >
                <input
                  type="checkbox"
                  checked={session.notifyWhatsapp ?? false}
                  onChange={(e) =>
                    setSession({ ...session, notifyWhatsapp: e.target.checked })
                  }
                />
                <span>WhatsApp broadcast alert (for opted-in students)</span>
              </label>
            </fieldset>
            <p className="muted" style={{ margin: 0, fontSize: 13 }}>
              A native live room link is created automatically on your platform (no
              Google Meet needed). When you open the studio and click{" "}
              <strong>Go Live &amp; Notify Students</strong>, everyone in the
              selected audience receives your chosen notifications with the direct
              class link.
            </p>
          </>
        )}
        <ActionMessage action={action} />
        <div>
          <button className="btn btn-primary" disabled={action.busy}>
            {action.busy ? "Saving…" : "Save & create live link"}
          </button>
        </div>
      </form>
    </section>
  );
}

function toLocalDate(value: string) {
  if (!value) return "";
  const date = new Date(value);
  if (Number.isNaN(date.valueOf())) return "";
  return new Date(date.valueOf() - date.getTimezoneOffset() * 60000)
    .toISOString()
    .slice(0, 16);
}
function downloadCalendar(session: LiveSession) {
  const escape = (value: string) =>
    value
      .replace(/\\/g, "\\\\")
      .replace(/\r?\n/g, "\\n")
      .replace(/;/g, "\\;")
      .replace(/,/g, "\\,");
  const stamp = (value: string) =>
    new Date(value)
      .toISOString()
      .replace(/[-:]/g, "")
      .replace(/\.\d{3}/, "");
  const calendar = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//EA Academy//Live Sessions//EN",
    "CALSCALE:GREGORIAN",
    "BEGIN:VEVENT",
    `UID:${session.id}@ea-academy`,
    `DTSTAMP:${stamp(new Date().toISOString())}`,
    `DTSTART:${stamp(session.startsAt)}`,
    `DTEND:${stamp(session.endsAt)}`,
    `SUMMARY:${escape(session.title)}`,
    `DESCRIPTION:${escape(`${session.description}\nHosted by ${session.host}\n${typeof window !== "undefined" ? window.location.origin : ""}/app/live/${session.id}`)}`,
    `URL:${window.location.origin}/app/live/${session.id}`,
    "END:VEVENT",
    "END:VCALENDAR",
  ].join("\r\n");
  const url = URL.createObjectURL(
    new Blob([calendar], { type: "text/calendar;charset=utf-8" }),
  );
  const link = document.createElement("a");
  link.href = url;
  link.download = `${session.title.replace(/[^a-z0-9]+/gi, "-").toLowerCase()}.ics`;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function formatAttendanceDuration(seconds: number): string {
  if (!seconds || seconds < 60) return "< 1 min";
  const mins = Math.round(seconds / 60);
  if (mins < 60) return `${mins} min`;
  const hrs = Math.floor(mins / 60);
  const rem = mins % 60;
  return rem ? `${hrs}h ${rem}m` : `${hrs}h`;
}

function downloadAttendanceCsv(
  session: LiveSession,
  records: LiveAttendanceRecord[],
) {
  const esc = (v: string) => `"${v.replaceAll('"', '""')}"`;
  const header = ["Name", "Email", "Role", "Joined At", "Left At", "Duration (minutes)"];
  const rows = records.map((r) => [
    esc(r.userName),
    esc(r.userEmail || ""),
    esc(r.role),
    esc(new Date(r.joinedAt).toISOString()),
    esc(r.leftAt ? new Date(r.leftAt).toISOString() : ""),
    String(Math.round((r.durationSeconds || 0) / 60)),
  ]);
  const csv = [header.join(","), ...rows.map((r) => r.join(","))].join("\r\n");
  const url = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = `attendance-${session.title.replace(/[^a-z0-9]+/gi, "-").toLowerCase()}.csv`;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
