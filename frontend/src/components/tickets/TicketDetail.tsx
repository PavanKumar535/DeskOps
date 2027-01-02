import React, { useState, useEffect, useCallback, useRef } from "react";
import type { User, Ticket, TicketEvent } from "../../api";
import { apiRequest, getErrorMessage } from "../../api";
import type { TicketEventListener } from "../Dashboard";
import { TicketTimeline } from "./TicketTimeline";
import { AssignModal } from "./AssignModal";
import { TicketAttachments } from "./TicketAttachments";

type CommentVisibility = "PUBLIC" | "INTERNAL";

interface TicketComment {
  id: string;
  message: string;
  visibility: CommentVisibility;
  createdAt: string;
  author: {
    id: string;
    name: string;
    email: string;
    role: string;
  };
}

interface TicketDetailProps {
  ticketId: string;
  user: User;
  token: string;
  subscribeTicketEvents?: (listener: TicketEventListener) => () => void;
  onBack: () => void;
  onTicketUpdated?: () => void;
}

export const TicketDetail: React.FC<TicketDetailProps> = ({
  ticketId,
  user,
  token,
  subscribeTicketEvents,
  onBack,
  onTicketUpdated,
}) => {
  const [ticket, setTicket] = useState<Ticket | null>(null);
  const [slaElapsedMs, setSlaElapsedMs] = useState(0);
  const [events, setEvents] = useState<TicketEvent[]>([]);
  const [loading, setLoading] = useState(true);
  const [actionLoading, setActionLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);

  // Modal states
  const [showAssignModal, setShowAssignModal] = useState(false);
  const [showTriageModal, setShowTriageModal] = useState(false);
  const [triagePriority, setTriagePriority] = useState("HIGH");
  const [triageCategory, setTriageCategory] = useState("");

  const [showResolveModal, setShowResolveModal] = useState(false);
  const [issuedSurveyToken, setIssuedSurveyToken] = useState<string | null>(null);
  const [surveyStatus, setSurveyStatus] = useState<{
    exists: boolean;
    submitted: boolean;
    rating?: number | null;
    comment?: string | null;
  } | null>(null);
  const [resolutionNotes, setResolutionNotes] = useState("");

  const [showReopenModal, setShowReopenModal] = useState(false);
  const [reopenReason, setReopenReason] = useState("");

  // CR-1 Merge states
  const [showMergeModal, setShowMergeModal] = useState(false);
  const [duplicateTicketId, setDuplicateTicketId] = useState("");

  // Ticket comments
  const [comments, setComments] = useState<TicketComment[]>([]);
  const [commentsLoading, setCommentsLoading] = useState(false);
  const [commentMessage, setCommentMessage] = useState("");
  const [commentVisibility, setCommentVisibility] =
    useState<CommentVisibility>("PUBLIC");
  const [commentSubmitting, setCommentSubmitting] = useState(false);
  const [commentsError, setCommentsError] = useState<string | null>(null);

  const detailRequestSeqRef = useRef(0);
  const commentsRequestSeqRef = useRef(0);
  const slaSnapshotReceivedAtRef = useRef<number | null>(null);

  const applyTicketSnapshot = useCallback((nextTicket: Ticket) => {
    // Use a monotonic local baseline. Comparing Date.now() with the backend's
    // clock can clamp a valid remaining time to zero when Docker/host clocks
    // differ, even though both timestamps are valid UTC dates.
    slaSnapshotReceivedAtRef.current = performance.now();
    setSlaElapsedMs(0);
    setTicket(nextTicket);
  }, []);

  const canCreateInternal = user.role !== "RESIDENT";
  const slaStatus = ticket?.slaStatus;

  useEffect(() => {
    if (slaStatus !== "RUNNING") return;
    const timer = window.setInterval(() => {
      const receivedAt = slaSnapshotReceivedAtRef.current;
      setSlaElapsedMs(receivedAt === null ? 0 : performance.now() - receivedAt);
    }, 1000);
    return () => window.clearInterval(timer);
  }, [slaStatus]);

  const slaRemainingMs = ticket?.slaRemainingMs == null
    ? null
    : Math.max(0, ticket.slaRemainingMs - (ticket.slaStatus === "RUNNING"
      ? slaElapsedMs
      : 0));
  const formatSlaRemaining = (milliseconds: number) => {
    const totalSeconds = Math.ceil(milliseconds / 1000);
    const days = Math.floor(totalSeconds / 86400);
    const hours = Math.floor((totalSeconds % 86400) / 3600);
    const minutes = Math.floor((totalSeconds % 3600) / 60);
    const seconds = totalSeconds % 60;
    return days > 0 ? `${days}d ${hours}h ${minutes}m` : `${String(hours).padStart(2, "0")}:${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")}`;
  };

  const refreshTicketInBackground = useCallback(async () => {
    const requestSeq = ++detailRequestSeqRef.current;
    const commentsRequestSeq = ++commentsRequestSeqRef.current;

    try {
      const [ticketRes, eventsRes, commentsRes] = await Promise.all([
        apiRequest<{ ticket: Ticket }>(
          `/api/v1/tickets/${ticketId}`,
          {},
          token
        ),
        apiRequest<{ events: TicketEvent[] }>(
          `/api/v1/tickets/${ticketId}/events`,
          {},
          token
        ),
        apiRequest<{ comments: TicketComment[] }>(
          `/api/v1/tickets/${ticketId}/comments`,
          {},
          token
        ),
      ]);

      if (
        requestSeq !== detailRequestSeqRef.current ||
        commentsRequestSeq !== commentsRequestSeqRef.current
      ) {
        return;
      }

      if (
        !ticketRes.success ||
        !ticketRes.data?.ticket ||
        !eventsRes.success ||
        !eventsRes.data?.events ||
        !commentsRes.success ||
        !commentsRes.data?.comments
      ) {
        return;
      }

      applyTicketSnapshot(ticketRes.data.ticket);
      setEvents(eventsRes.data.events);
      setComments(commentsRes.data.comments);
      setError(null);
      setCommentsError(null);
      setLoading(false);
    } catch {
      // Preserve current view state on transient background refresh failures.
    }
  }, [ticketId, token, applyTicketSnapshot]);

  const fetchComments = useCallback(
    async (showLoader = false) => {
      const requestSeq = ++commentsRequestSeqRef.current;

      if (showLoader) {
        setCommentsLoading(true);
        setCommentsError(null);
      }

      try {
        const res = await apiRequest<{ comments: TicketComment[] }>(
          `/api/v1/tickets/${ticketId}/comments`,
          {},
          token
        );

        if (requestSeq !== commentsRequestSeqRef.current) return;

        if (res.success && res.data?.comments) {
          setComments(res.data.comments);
          setCommentsError(null);
        } else if (showLoader) {
          setCommentsError(res.error || "Failed to load comments");
        }
      } catch (err: unknown) {
        if (requestSeq === commentsRequestSeqRef.current && showLoader) {
          setCommentsError(
            getErrorMessage(err, "Failed to load comments")
          );
        }
      } finally {
        if (showLoader && requestSeq === commentsRequestSeqRef.current) {
          setCommentsLoading(false);
        }
      }
    },
    [ticketId, token]
  );

  // Initial load
  useEffect(() => {
    let cancelled = false;
    const requestSeq = ++detailRequestSeqRef.current;

    const loadInitial = async () => {
      try {
        const [ticketRes, eventsRes, commentsRes] = await Promise.all([
          apiRequest<{ ticket: Ticket }>(
            `/api/v1/tickets/${ticketId}`,
            {},
            token
          ),
          apiRequest<{ events: TicketEvent[] }>(
            `/api/v1/tickets/${ticketId}/events`,
            {},
            token
          ),
          apiRequest<{ comments: TicketComment[] }>(
            `/api/v1/tickets/${ticketId}/comments`,
            {},
            token
          ),
        ]);

        if (cancelled || requestSeq !== detailRequestSeqRef.current) {
          return;
        }

        if (ticketRes.success && ticketRes.data?.ticket) {
          applyTicketSnapshot(ticketRes.data.ticket);

          if (ticketRes.data.ticket.events) {
            setEvents(ticketRes.data.ticket.events);
          }

          setError(null);
        } else {
          setError(ticketRes.error || "Failed to load ticket details");
        }

        if (eventsRes.success && eventsRes.data?.events) {
          setEvents(eventsRes.data.events);
        }

        if (commentsRes.success && commentsRes.data?.comments) {
          setComments(commentsRes.data.comments);
          setCommentsError(null);
        } else if (!commentsRes.success) {
          setCommentsError(
            commentsRes.error || "Failed to load comments"
          );
        }
      } catch (err: unknown) {
        if (!cancelled && requestSeq === detailRequestSeqRef.current) {
          setError(getErrorMessage(err, "Failed to fetch ticket"));
        }
      } finally {
        if (!cancelled && requestSeq === detailRequestSeqRef.current) {
          setLoading(false);
        }
      }
    };

    void loadInitial();

    return () => {
      cancelled = true;
    };
  }, [ticketId, token, applyTicketSnapshot]);

  // Silent background refresh using Dashboard's shared real-time event listener
  useEffect(() => {
    if (!subscribeTicketEvents) return;

    return subscribeTicketEvents((event) => {
      if (event.ticketId === ticketId || event.ticketId === "*") {
        void refreshTicketInBackground();
      }
    });
  }, [subscribeTicketEvents, ticketId, refreshTicketInBackground]);

  const handleRefresh = useCallback(async () => {
    await refreshTicketInBackground();

    if (onTicketUpdated) {
      onTicketUpdated();
    }
  }, [refreshTicketInBackground, onTicketUpdated]);

  // Submit a comment
  const handleCommentSubmit = async (e: React.FormEvent) => {
    e.preventDefault();

    const message = commentMessage.trim();

    if (!message) {
      setCommentsError("Please enter a comment.");
      return;
    }

    setCommentSubmitting(true);
    setCommentsError(null);

    try {
      const res = await apiRequest<{ comment: TicketComment }>(
        `/api/v1/tickets/${ticketId}/comments`,
        {
          method: "POST",
          body: JSON.stringify({
            message,
            visibility: canCreateInternal ? commentVisibility : "PUBLIC",
          }),
        },
        token
      );

      if (res.success && res.data?.comment) {
        setCommentMessage("");
        setCommentVisibility("PUBLIC");
        await fetchComments(false);
      } else {
        setCommentsError(res.error || "Failed to post comment");
      }
    } catch (err: unknown) {
      setCommentsError(getErrorMessage(err, "Failed to post comment"));
    } finally {
      setCommentSubmitting(false);
    }
  };

  // 1. Triage action
  const handleTriageSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setActionLoading(true);
    setError(null);
    setSuccessMessage(null);

    try {
      const res = await apiRequest<{ ticket: Ticket }>(
        `/api/v1/tickets/${ticketId}/triage`,
        {
          method: "POST",
          body: JSON.stringify({
            priority: triagePriority,
            category: triageCategory || ticket?.category || "General",
          }),
        },
        token
      );

      if (res.success && res.data?.ticket) {
        setSuccessMessage("Ticket triaged successfully!");
        setShowTriageModal(false);
        await handleRefresh();
      } else {
        setError(res.error || "Failed to triage ticket");
      }
    } catch (err: unknown) {
      setError(
        getErrorMessage(err, "Network error while triaging ticket")
      );
    } finally {
      setActionLoading(false);
    }
  };

  // 2. Generic status transition
  const handleStatusChange = async (newStatus: string) => {
    setActionLoading(true);
    setError(null);
    setSuccessMessage(null);

    try {
      const res = await apiRequest<{ ticket: Ticket }>(
        `/api/v1/tickets/${ticketId}/status`,
        {
          method: "PATCH",
          body: JSON.stringify({ status: newStatus }),
        },
        token
      );

      if (res.success && res.data?.ticket) {
        applyTicketSnapshot(res.data.ticket);
        setSuccessMessage(`Ticket transitioned to ${newStatus}`);
        await handleRefresh();
      } else {
        setError(res.error || `Failed to update status to ${newStatus}`);
      }
    } catch (err: unknown) {
      setError(
        getErrorMessage(err, "Network error while updating status")
      );
    } finally {
      setActionLoading(false);
    }
  };

  // 3. Resolve action
  const handleResolveSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setActionLoading(true);
    setError(null);
    setSuccessMessage(null);

    try {
      const res = await apiRequest<{ ticket: Ticket }>(
        `/api/v1/tickets/${ticketId}/resolve`,
        {
          method: "POST",
          body: JSON.stringify({ resolutionNotes }),
        },
        token
      );

      if (res.success && res.data?.ticket) {
        const resolvedTicket = res.data.ticket as Ticket & { surveyToken?: string };
        if (resolvedTicket.surveyToken) {
          setIssuedSurveyToken(resolvedTicket.surveyToken);
        }
        setSuccessMessage("Ticket resolved successfully!");
        setShowResolveModal(false);
        setResolutionNotes("");
        await handleRefresh();
      } else {
        setError(res.error || "Failed to resolve ticket");
      }
    } catch (err: unknown) {
      setError(
        getErrorMessage(err, "Network error while resolving ticket")
      );
    } finally {
      setActionLoading(false);
    }
  };

  // 4. Close action
  const handleCloseTicket = async () => {
    if (
      !window.confirm("Are you sure you want to mark this ticket as CLOSED?")
    ) {
      return;
    }

    setActionLoading(true);
    setError(null);
    setSuccessMessage(null);

    try {
      const res = await apiRequest<{ ticket: Ticket }>(
        `/api/v1/tickets/${ticketId}/close`,
        { method: "POST" },
        token
      );

      if (res.success && res.data?.ticket) {
        setSuccessMessage("Ticket officially closed!");
        await handleRefresh();
      } else {
        setError(res.error || "Failed to close ticket");
      }
    } catch (err: unknown) {
      setError(
        getErrorMessage(err, "Network error while closing ticket")
      );
    } finally {
      setActionLoading(false);
    }
  };

  // 5. Reopen action
  const handleReopenSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setActionLoading(true);
    setError(null);
    setSuccessMessage(null);

    try {
      const res = await apiRequest<{ ticket: Ticket }>(
        `/api/v1/tickets/${ticketId}/reopen`,
        {
          method: "POST",
          body: JSON.stringify({ reason: reopenReason }),
        },
        token
      );

      if (res.success && res.data?.ticket) {
        setSuccessMessage("Ticket reopened successfully!");
        setShowReopenModal(false);
        setReopenReason("");
        await handleRefresh();
      } else {
        setError(res.error || "Failed to reopen ticket");
      }
    } catch (err: unknown) {
      setError(
        getErrorMessage(err, "Network error while reopening ticket")
      );
    } finally {
      setActionLoading(false);
    }
  };

  // 6. Merge duplicate ticket into current original ticket
  const handleMergeSubmit = async (e: React.FormEvent) => {
    e.preventDefault();

    const duplicateId = duplicateTicketId.trim();

    if (!duplicateId) {
      setError("Please enter the duplicate ticket ID.");
      return;
    }

    if (duplicateId === ticketId) {
      setError("A ticket cannot be merged into itself.");
      return;
    }

    const confirmed = window.confirm(
      "Are you sure you want to merge this duplicate ticket? " +
        "The duplicate will be closed and its comments and watchers " +
        "will be moved to the current ticket."
    );

    if (!confirmed) {
      return;
    }

    setActionLoading(true);
    setError(null);
    setSuccessMessage(null);

    try {
      const res = await apiRequest<{ ticket: Ticket }>(
        `/api/v1/tickets/${ticketId}/merge`,
        {
          method: "POST",
          body: JSON.stringify({
            duplicateTicketId: duplicateId,
          }),
        },
        token
      );

      if (res.success) {
        setSuccessMessage(
          "Tickets merged successfully! The duplicate ticket has been closed."
        );

        setShowMergeModal(false);
        setDuplicateTicketId("");

        await handleRefresh();
      } else {
        setError(res.error || "Failed to merge tickets.");
      }
    } catch (err: unknown) {
      setError(
        getErrorMessage(err, "Network error while merging tickets.")
      );
    } finally {
      setActionLoading(false);
    }
  };

  useEffect(() => {
    if (!ticket || (ticket.status !== "RESOLVED" && ticket.status !== "CLOSED")) {
      return;
    }
    let active = true;
    void apiRequest<{ survey: { exists: boolean; submitted: boolean; rating?: number | null; comment?: string | null } }>(
      `/api/v1/tickets/${ticketId}/survey`,
      {},
      token
    ).then((res) => {
      if (active && res.success && res.data?.survey) {
        setSurveyStatus(res.data.survey);
      }
    });
    return () => {
      active = false;
    };
  }, [ticket, ticketId, token]);

  if (loading) {
    return (
      <div className="card">
        <div className="loading-state">
          <div className="spinner" />
          <p>Loading ticket details...</p>
        </div>
      </div>
    );
  }

  if (!ticket) {
    return (
      <div className="card">
        <div className="alert alert-error">
          {error || "Ticket not found."}
        </div>

        <button className="btn-secondary" onClick={onBack}>
          &larr; Back to Tickets List
        </button>
      </div>
    );
  }

  // Check reopen window
  const isReopenActive = ticket.reopenUntil
    ? new Date().getTime() <= new Date(ticket.reopenUntil).getTime()
    : false;

  // Role-based UI visibility aligned with DeskOps permission matrix & backend enforcement
  const isAdminOrStaff =
    user.role === "ORG_ADMIN" || user.role === "STAFF";

  const canTriage = isAdminOrStaff;
  const canAssign = isAdminOrStaff;

  const canWorkTicket =
    isAdminOrStaff ||
    (user.role === "TECHNICIAN" && ticket.assignedTo?.id === user.id);

  const canClose = isAdminOrStaff;
  const canMerge = isAdminOrStaff;

  const canReopen =
    isAdminOrStaff ||
    (user.role === "RESIDENT" && ticket.creator?.id === user.id);

  const showTriageButton =
    (ticket.status === "NEW" || ticket.status === "REOPENED") && canTriage;

  const showAssignButton =
    canAssign &&
    (ticket.status === "TRIAGED" ||
      (Boolean(ticket.assignedTo) &&
        ["ASSIGNED", "IN_PROGRESS", "ON_HOLD"].includes(ticket.status)));

  const showStartOrResumeButton =
    (ticket.status === "ASSIGNED" || ticket.status === "ON_HOLD") &&
    canWorkTicket;

  const showHoldButton =
    ticket.status === "IN_PROGRESS" && canWorkTicket;

  const showResolveButton =
    ticket.status === "IN_PROGRESS" && canWorkTicket;

  const showCloseButton =
    ticket.status === "RESOLVED" && canClose;

  const showReopenButton =
    ticket.status === "CLOSED" && canReopen;

  const showMergeButton = canMerge;

  const hasAnyVisibleAction =
    showTriageButton ||
    showAssignButton ||
    showStartOrResumeButton ||
    showHoldButton ||
    showResolveButton ||
    showCloseButton ||
    showReopenButton ||
    showMergeButton;

  return (
    <div className="ticket-detail-view">
      {/* Top Navigation Bar */}
      <div className="detail-top-nav">
        <button className="btn-back" onClick={onBack}>
          &larr; Back to Tickets
        </button>

        <div className="top-nav-right">
          <button
            className="btn-refresh"
            onClick={() => void handleRefresh()}
            disabled={actionLoading}
          >
            Refresh
          </button>
        </div>
      </div>

      {error && <div className="alert alert-error">{error}</div>}

      {successMessage && (
        <div className="alert alert-success">{successMessage}</div>
      )}

      {/* Main Ticket Card */}
      <div className="card ticket-main-card">
        <div className="ticket-main-header">
          <div>
            <div className="ticket-id-tag">
              TICKET #{ticket.id.substring(0, 8)}
            </div>

            <h2 className="ticket-title">{ticket.title}</h2>
          </div>

          <div className="ticket-header-badges">
            <span
              className={`priority-tag priority-${ticket.priority.toLowerCase()}`}
            >
              {ticket.priority}
            </span>

            <span
              className={`status-tag status-${ticket.status.toLowerCase()}`}
            >
              {ticket.status}
            </span>
          </div>
        </div>

        <div className="ticket-description-box">
          <h4>Problem Description</h4>
          <p>{ticket.description}</p>
        </div>

        {ticket.slaStatus && ticket.slaStatus !== "STOPPED" && slaRemainingMs !== null && (
          <section className="ticket-sla-clock" aria-label="Service level agreement clock">
            <div className="ticket-sla-clock-heading">
              <strong>SLA</strong>
              <span className={`sla-state-badge sla-state-${ticket.slaStatus.toLowerCase()}`} role="status">
                {ticket.slaStatus === "PAUSED" ? "⏸ PAUSED" : "RUNNING"}
              </span>
            </div>
            <p className="ticket-sla-remaining" aria-live="off">{formatSlaRemaining(slaRemainingMs)} remaining</p>
            {ticket.slaStatus === "PAUSED" && <p className="ticket-sla-paused-message">SLA clock paused while ticket is on hold.</p>}
            {ticket.slaDeadline && <small>Deadline: {new Date(ticket.slaDeadline).toLocaleString()}</small>}
          </section>
        )}

        {/* Metadata Grid */}
        <div className="ticket-meta-grid">
          <div className="meta-block">
            <span className="meta-title">Property / Store</span>
            <strong>{ticket.property?.name || "N/A"}</strong>
            <small>{ticket.property?.address}</small>
          </div>

          <div className="meta-block">
            <span className="meta-title">Unit Number</span>
            <strong>Unit {ticket.unit?.unitNumber || "N/A"}</strong>
          </div>

          <div className="meta-block">
            <span className="meta-title">Category</span>
            <strong>{ticket.category || "General"}</strong>
          </div>

          <div className="meta-block">
            <span className="meta-title">Raised By</span>
            <strong>{ticket.creator?.name || "Tenant Resident"}</strong>
            <small>
              {ticket.creator?.email} ({ticket.creator?.role})
            </small>
          </div>

          <div className="meta-block">
            <span className="meta-title">Assigned Technician</span>

            {ticket.assignedTo ? (
              <>
                <strong className="text-tech-name">
                  {ticket.assignedTo.name}
                </strong>
                <small>{ticket.assignedTo.email}</small>
              </>
            ) : (
              <span className="unassigned-notice">Unassigned</span>
            )}
          </div>

          <div className="meta-block">
            <span className="meta-title">Created At</span>
            <span>{new Date(ticket.createdAt).toLocaleString()}</span>
          </div>
        </div>

        {/* Timestamps and Reopen Notice */}
        {(ticket.resolvedAt || ticket.closedAt || ticket.reopenUntil) && (
          <div className="reopen-window-box">
            {ticket.resolvedAt && (
              <div>
                Resolved:{" "}
                <strong>{new Date(ticket.resolvedAt).toLocaleString()}</strong>
              </div>
            )}

            {ticket.closedAt && (
              <div>
                Closed:{" "}
                <strong>{new Date(ticket.closedAt).toLocaleString()}</strong>
              </div>
            )}

            {(ticket.status === "RESOLVED" || ticket.status === "CLOSED") && surveyStatus?.exists && (
              <div>
                Satisfaction Survey:{" "}
                {surveyStatus.submitted ? (
                  <strong>
                    {surveyStatus.rating}/5 ★
                    {surveyStatus.comment ? ` — "${surveyStatus.comment}"` : ""}
                  </strong>
                ) : (
                  <span>
                    Pending feedback
                    {issuedSurveyToken && (
                      <>
                        {" · "}
                        <a href={`#survey?token=${encodeURIComponent(issuedSurveyToken)}`}>
                          Open survey link →
                        </a>
                      </>
                    )}
                  </span>
                )}
              </div>
            )}

            {ticket.reopenUntil && (
              <div
                className={`window-status ${
                  isReopenActive ? "window-active" : "window-expired"
                }`}
              >
                Reopening Window:{" "}
                {isReopenActive ? "ACTIVE until " : "EXPIRED on "}
                <strong>
                  {new Date(ticket.reopenUntil).toLocaleString()}
                </strong>
              </div>
            )}
          </div>
        )}

        {/* Lifecycle Actions */}
        <div className="ticket-actions-toolbar">
          <span className="toolbar-label">Lifecycle Actions:</span>

          {!hasAnyVisibleAction && (
            <span className="unassigned-muted">
              No actions available for your role in {ticket.status} status.
            </span>
          )}

          {showTriageButton && (
            <button
              className="btn-action btn-triage"
              onClick={() => {
                setTriagePriority(ticket.priority);
                setTriageCategory(ticket.category || "General");
                setShowTriageModal(true);
              }}
              disabled={actionLoading}
            >
              {ticket.status === "REOPENED"
                ? "Re-Triage Ticket"
                : "Triage Ticket"}
            </button>
          )}

          {showAssignButton && (
            <button
              className="btn-action btn-assign"
              onClick={() => setShowAssignModal(true)}
              disabled={actionLoading}
            >
              {ticket.assignedTo
                ? "Reassign Technician"
                : "Assign Technician"}
            </button>
          )}

          {showStartOrResumeButton && (
            <button
              className="btn-action btn-progress"
              onClick={() => void handleStatusChange("IN_PROGRESS")}
              disabled={actionLoading}
            >
              {ticket.status === "ON_HOLD"
                ? "Resume Work"
                : "Start Work (In Progress)"}
            </button>
          )}

          {showHoldButton && (
            <button
              className="btn-action btn-hold"
              onClick={() => void handleStatusChange("ON_HOLD")}
              disabled={actionLoading}
            >
              Put on Hold
            </button>
          )}

          {showResolveButton && (
            <button
              className="btn-action btn-resolve"
              onClick={() => setShowResolveModal(true)}
              disabled={actionLoading}
            >
              Mark as Resolved
            </button>
          )}

          {showCloseButton && (
            <button
              className="btn-action btn-close"
              onClick={() => void handleCloseTicket()}
              disabled={actionLoading}
            >
              Close Ticket
            </button>
          )}

          {showReopenButton && (
            <button
              className={`btn-action btn-reopen ${
                !isReopenActive ? "btn-disabled" : ""
              }`}
              onClick={() => {
                if (!isReopenActive) {
                  alert(
                    "The permitted reopening window has expired. Ticket cannot be reopened."
                  );
                  return;
                }

                setShowReopenModal(true);
              }}
              disabled={actionLoading || !isReopenActive}
            >
              Reopen Ticket
            </button>
          )}

          {showMergeButton && (
            <button
              className="btn-action"
              onClick={() => {
                setError(null);
                setShowMergeModal(true);
              }}
              disabled={actionLoading}
            >
              Merge Duplicate Ticket
            </button>
          )}
        </div>
      </div>

      {/* Ticket Attachments */}
      <div className="card">
        <TicketAttachments
          ticketId={ticketId}
          token={token}
          attachments={ticket.attachments || []}
          onUploaded={() => void handleRefresh()}
        />
      </div>

      {/* Ticket Comments */}
      <div className="card ticket-comments-card">
        <div className="modal-header">
          <h3>Ticket Comments ({comments.length})</h3>

          <button
            className="btn-refresh"
            onClick={() => void fetchComments(true)}
            disabled={commentsLoading}
          >
            {commentsLoading ? "Loading..." : "Refresh"}
          </button>
        </div>

        {commentsError && (
          <div className="alert alert-error">{commentsError}</div>
        )}

        <div className="ticket-comments-list">
          {commentsLoading && comments.length === 0 ? (
            <p>Loading comments...</p>
          ) : comments.length === 0 ? (
            <p>No comments yet. Start the conversation.</p>
          ) : (
            comments.map((comment) => (
              <div
                key={comment.id}
                className="ticket-comment-item"
                style={{
                  border: "1px solid #e5e7eb",
                  borderRadius: "8px",
                  padding: "12px",
                  marginBottom: "12px",
                }}
              >
                <div
                  style={{
                    display: "flex",
                    justifyContent: "space-between",
                    gap: "12px",
                    flexWrap: "wrap",
                    marginBottom: "8px",
                  }}
                >
                  <strong>{comment.author?.name || "Unknown User"}</strong>

                  <span
                    className={
                      comment.visibility === "INTERNAL"
                        ? "status-tag"
                        : "status-tag"
                    }
                  >
                    {comment.visibility === "INTERNAL"
                      ? "Internal Note"
                      : "Public"}
                  </span>
                </div>

                <p style={{ whiteSpace: "pre-wrap", margin: "8px 0" }}>
                  {comment.message}
                </p>

                <small>
                  {comment.author?.role} ·{" "}
                  {new Date(comment.createdAt).toLocaleString()}
                </small>
              </div>
            ))
          )}
        </div>

        <form onSubmit={handleCommentSubmit}>
          <div className="form-group">
            <label htmlFor="comment-visibility">Comment Visibility</label>

            <select
              id="comment-visibility"
              value={commentVisibility}
              onChange={(e) =>
                setCommentVisibility(e.target.value as CommentVisibility)
              }
              disabled={!canCreateInternal || commentSubmitting}
            >
              <option value="PUBLIC">Public Comment</option>

              {canCreateInternal && (
                <option value="INTERNAL">Internal Note (Staff Only)</option>
              )}
            </select>
          </div>

          <div className="form-group">
            <label htmlFor="ticket-comment">Write a comment</label>

            <textarea
              id="ticket-comment"
              rows={4}
              maxLength={10000}
              placeholder="Write your message here..."
              value={commentMessage}
              onChange={(e) => setCommentMessage(e.target.value)}
              disabled={commentSubmitting}
              required
            />
          </div>

          <button
            type="submit"
            className="btn-primary"
            disabled={commentSubmitting || !commentMessage.trim()}
          >
            {commentSubmitting ? "Posting..." : "Post Comment"}
          </button>
        </form>
      </div>

      {/* Ticket Audit Timeline */}
      <div className="card ticket-timeline-card">
        <TicketTimeline events={events} />
      </div>

      {/* Assign Technician Modal */}
      {showAssignModal && (
        <AssignModal
          ticket={ticket}
          token={token}
          isOpen={showAssignModal}
          onClose={() => setShowAssignModal(false)}
          onAssigned={() => {
            setSuccessMessage("Technician successfully assigned!");
            void handleRefresh();
          }}
        />
      )}

      {/* Triage Modal */}
      {showTriageModal && (
        <div
          className="modal-overlay"
          onClick={() => !actionLoading && setShowTriageModal(false)}
          onKeyDown={(event) => {
            if (event.key === "Escape" && !actionLoading) {
              setShowTriageModal(false);
            }
          }}
        >
          <div
            className="modal-content"
            role="dialog"
            aria-modal="true"
            aria-labelledby="triage-modal-title"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="modal-header">
              <h3 id="triage-modal-title">Triage Ticket</h3>

              <button
                className="btn-close-modal"
                onClick={() =>
                  !actionLoading && setShowTriageModal(false)
                }
                disabled={actionLoading}
              >
                &times;
              </button>
            </div>

            <form onSubmit={handleTriageSubmit}>
              <div className="modal-body">
                <p className="modal-info-text">
                  Set verified priority and classification before dispatching.
                </p>

                <div className="form-group">
                  <label htmlFor="triage-prio">Verified Priority *</label>

                  <select
                    id="triage-prio"
                    autoFocus
                    value={triagePriority}
                    onChange={(e) => setTriagePriority(e.target.value)}
                    disabled={actionLoading}
                  >
                    <option value="LOW">Low</option>
                    <option value="MEDIUM">Medium</option>
                    <option value="HIGH">High</option>
                    <option value="URGENT">Urgent</option>
                  </select>
                </div>

                <div className="form-group">
                  <label htmlFor="triage-cat">Category</label>

                  <input
                    id="triage-cat"
                    type="text"
                    value={triageCategory}
                    onChange={(e) => setTriageCategory(e.target.value)}
                    placeholder="e.g. Electrical, HVAC, Plumbing"
                    disabled={actionLoading}
                  />
                </div>
              </div>

              <div className="modal-footer">
                <button
                  type="button"
                  className="btn-cancel"
                  onClick={() =>
                    !actionLoading && setShowTriageModal(false)
                  }
                  disabled={actionLoading}
                >
                  Cancel
                </button>

                <button
                  type="submit"
                  className="btn-primary"
                  disabled={actionLoading}
                >
                  {actionLoading ? "Saving..." : "Confirm Triage"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Resolve Modal */}
      {showResolveModal && (
        <div
          className="modal-overlay"
          onClick={() => !actionLoading && setShowResolveModal(false)}
          onKeyDown={(event) => {
            if (event.key === "Escape" && !actionLoading) {
              setShowResolveModal(false);
            }
          }}
        >
          <div
            className="modal-content"
            role="dialog"
            aria-modal="true"
            aria-labelledby="resolve-modal-title"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="modal-header">
              <h3 id="resolve-modal-title">Resolve Maintenance Ticket</h3>

              <button
                className="btn-close-modal"
                onClick={() =>
                  !actionLoading && setShowResolveModal(false)
                }
                disabled={actionLoading}
              >
                &times;
              </button>
            </div>

            <form onSubmit={handleResolveSubmit}>
              <div className="modal-body">
                <div className="form-group">
                  <label htmlFor="resolution-notes">
                    Resolution Summary Notes
                  </label>

                  <textarea
                    id="resolution-notes"
                    autoFocus
                    rows={4}
                    placeholder="Describe how the issue was fixed, parts replaced, or testing conducted..."
                    value={resolutionNotes}
                    onChange={(e) => setResolutionNotes(e.target.value)}
                    disabled={actionLoading}
                  />

                  <small className="form-hint">
                    Resolving will calculate and activate the tenant's
                    permitted reopening window.
                  </small>
                </div>
              </div>

              <div className="modal-footer">
                <button
                  type="button"
                  className="btn-cancel"
                  onClick={() =>
                    !actionLoading && setShowResolveModal(false)
                  }
                  disabled={actionLoading}
                >
                  Cancel
                </button>

                <button
                  type="submit"
                  className="btn-primary"
                  disabled={actionLoading}
                >
                  {actionLoading ? "Resolving..." : "Mark as Resolved"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Reopen Modal */}
      {showReopenModal && (
        <div
          className="modal-overlay"
          onClick={() => !actionLoading && setShowReopenModal(false)}
          onKeyDown={(event) => {
            if (event.key === "Escape" && !actionLoading) {
              setShowReopenModal(false);
            }
          }}
        >
          <div
            className="modal-content"
            role="dialog"
            aria-modal="true"
            aria-labelledby="reopen-modal-title"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="modal-header">
              <h3 id="reopen-modal-title">Reopen Closed Ticket</h3>

              <button
                className="btn-close-modal"
                onClick={() =>
                  !actionLoading && setShowReopenModal(false)
                }
                disabled={actionLoading}
              >
                &times;
              </button>
            </div>

            <form onSubmit={handleReopenSubmit}>
              <div className="modal-body">
                <div className="form-group">
                  <label htmlFor="reopen-reason">
                    Reason for Reopening *
                  </label>

                  <textarea
                    id="reopen-reason"
                    autoFocus
                    rows={3}
                    placeholder="State why the issue has reoccurred or why further work is needed..."
                    value={reopenReason}
                    onChange={(e) => setReopenReason(e.target.value)}
                    required
                    disabled={actionLoading}
                  />
                </div>
              </div>

              <div className="modal-footer">
                <button
                  type="button"
                  className="btn-cancel"
                  onClick={() =>
                    !actionLoading && setShowReopenModal(false)
                  }
                  disabled={actionLoading}
                >
                  Cancel
                </button>

                <button
                  type="submit"
                  className="btn-primary"
                  disabled={actionLoading}
                >
                  {actionLoading ? "Reopening..." : "Confirm Reopen"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Merge Duplicate Ticket Modal */}
      {showMergeModal && (
        <div
          className="modal-overlay"
          onClick={() => {
            if (!actionLoading) setShowMergeModal(false);
          }}
        >
          <div
            className="modal-content"
            role="dialog"
            aria-modal="true"
            aria-labelledby="merge-modal-title"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="modal-header">
              <h3 id="merge-modal-title">Merge Duplicate Ticket</h3>

              <button
                className="btn-close-modal"
                onClick={() => setShowMergeModal(false)}
                disabled={actionLoading}
              >
                &times;
              </button>
            </div>

            <form onSubmit={handleMergeSubmit}>
              <div className="modal-body">
                <p className="modal-info-text">
                  Current ticket{" "}
                  <strong>#{ticket.id.substring(0, 8)}</strong> will remain
                  the original ticket.
                </p>

                <div className="form-group">
                  <label htmlFor="duplicate-ticket-id">
                    Duplicate Ticket ID *
                  </label>

                  <input
                    id="duplicate-ticket-id"
                    autoFocus
                    type="text"
                    value={duplicateTicketId}
                    onChange={(e) => setDuplicateTicketId(e.target.value)}
                    placeholder="Enter duplicate ticket ID (e.g. fc9c4b20)"
                    required
                    disabled={actionLoading}
                  />
                </div>

                <small className="form-hint">
                  The duplicate ticket will be closed. Its comments and
                  watchers will be moved to the original ticket.
                </small>
              </div>

              <div className="modal-footer">
                <button
                  type="button"
                  className="btn-cancel"
                  onClick={() => setShowMergeModal(false)}
                  disabled={actionLoading}
                >
                  Cancel
                </button>

                <button
                  type="submit"
                  className="btn-primary"
                  disabled={actionLoading || !duplicateTicketId.trim()}
                >
                  {actionLoading ? "Merging..." : "Confirm Merge"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
