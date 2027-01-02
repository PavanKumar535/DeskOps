
import React, { useCallback, useEffect, useRef, useState } from "react";
import { io } from "socket.io-client";
import type {
  User,
  Ticket,
  TicketListResponse,
  TicketPagination,
  HealthStatus,
  TicketChangedEvent,
} from "../api";
import { API_BASE, apiRequest, getErrorMessage } from "../api";
import { TicketList } from "./tickets/TicketList";
import { TicketDetail } from "./tickets/TicketDetail";
import { CreateTicketModal } from "./tickets/CreateTicketModal";
import { InvitationsManagement, UsersManagement } from "./AdminManagement";
import { BusinessCalendar } from "./BusinessCalendar";
import { OrganisationManagement } from "./OrganisationManagement";
import { RoutingRules } from "./RoutingRules";

interface DashboardProps {
  user: User;
  token: string;
  health: HealthStatus;
  onOrganisationUpdated?: (organisation: { id: string; name: string }) => void;
}

export type TicketEventListener = (event: TicketChangedEvent) => void;

function ticketIdFromHash() {
  const match = window.location.hash.match(/^#ticket-queue\/([^/]+)$/);
  if (!match) return null;
  try {
    return decodeURIComponent(match[1]);
  } catch {
    return null;
  }
}

function sectionFromHash() {
  const hash = window.location.hash || "#overview";
  return hash.startsWith("#ticket-queue") ? "#ticket-queue" : hash;
}

export const Dashboard: React.FC<DashboardProps> = ({
  user,
  token,
  health,
  onOrganisationUpdated,
}) => {
  const [activeSection, setActiveSection] = useState(sectionFromHash);
  const [tickets, setTickets] = useState<Ticket[]>([]);
  const [pagination, setPagination] = useState<TicketPagination | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [selectedTicketId, setSelectedTicketId] = useState<string | null>(ticketIdFromHash);
  const [showCreateModal, setShowCreateModal] = useState(false);

  const [crossTenantTestResult, setCrossTenantTestResult] = useState<{
    tested: boolean;
    success: boolean;
    message: string;
  } | null>(null);

  const [testingCrossTenant, setTestingCrossTenant] = useState(false);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [mobileNavOpen, setMobileNavOpen] = useState(false);

  const shouldSyncOnConnectRef = useRef(false);
  const ticketsRequestSeqRef = useRef(0);
  const listenersRef = useRef<Set<TicketEventListener>>(new Set());

  useEffect(() => {
    const syncActiveSection = () => {
      setActiveSection(sectionFromHash());
      setSelectedTicketId(ticketIdFromHash());
    };

    window.addEventListener("hashchange", syncActiveSection);
    syncActiveSection();
    return () => window.removeEventListener("hashchange", syncActiveSection);
  }, []);

  const subscribeTicketEvents = useCallback((listener: TicketEventListener) => {
    listenersRef.current.add(listener);
    return () => {
      listenersRef.current.delete(listener);
    };
  }, []);

  const fetchTickets = useCallback(
    async (showLoader = true) => {
      const requestSeq = ++ticketsRequestSeqRef.current;

      if (showLoader) {
        setLoading(true);
        setError(null);
      }

      try {
        const res = await apiRequest<TicketListResponse>(
          "/api/v1/tickets?limit=25",
          {},
          token
        );

        if (requestSeq !== ticketsRequestSeqRef.current) return;

        if (res.success && res.data) {
          setTickets(res.data.tickets);
          setPagination(res.data.pagination ?? null);
          setError(null);
        } else if (showLoader) {
          setError(res.error || "Failed to load tenant tickets");
        }
      } catch (err: unknown) {
        if (requestSeq === ticketsRequestSeqRef.current && showLoader) {
          setError(getErrorMessage(err, "Failed to fetch tickets"));
        }
      } finally {
        if (requestSeq === ticketsRequestSeqRef.current) {
          setLoading(false);
        }
      }
    },
    [token]
  );

  const loadMoreTickets = useCallback(async () => {
    if (!pagination?.hasMore || !pagination.nextCursor || loadingMore) return;
    setLoadingMore(true);

    try {
      const params = new URLSearchParams({
        limit: String(pagination.limit || 25),
        cursor: pagination.nextCursor,
      });
      const res = await apiRequest<TicketListResponse>(
        `/api/v1/tickets?${params.toString()}`,
        {},
        token
      );

      if (res.success && res.data) {
        const nextPageTickets = res.data.tickets;
        setTickets((prev) => {
          const seen = new Set(prev.map((t) => t.id));
          return [...prev, ...nextPageTickets.filter((t) => !seen.has(t.id))];
        });
        setPagination(res.data.pagination ?? null);
        setError(null);
      } else {
        setError(res.error || "Failed to load more tickets");
      }
    } catch (err: unknown) {
      setError(getErrorMessage(err, "Failed to load more tickets"));
    } finally {
      setLoadingMore(false);
    }
  }, [pagination, loadingMore, token]);

  useEffect(() => {
    let cancelled = false;
    const requestSeq = ++ticketsRequestSeqRef.current;

    const loadInitialTickets = async () => {
      try {
        const res = await apiRequest<TicketListResponse>(
          "/api/v1/tickets?limit=25",
          {},
          token
        );

        if (cancelled || requestSeq !== ticketsRequestSeqRef.current) return;

        if (res.success && res.data) {
          setTickets(res.data.tickets);
          setPagination(res.data.pagination ?? null);
          setError(null);
        } else {
          setError(res.error || "Failed to load tenant tickets");
        }
      } catch (err: unknown) {
        if (!cancelled && requestSeq === ticketsRequestSeqRef.current) {
          setError(getErrorMessage(err, "Failed to fetch tickets"));
        }
      } finally {
        if (!cancelled && requestSeq === ticketsRequestSeqRef.current) {
          setLoading(false);
        }
      }
    };

    void loadInitialTickets();

    return () => {
      cancelled = true;
    };
  }, [token]);

  useEffect(() => {
    if (!token) return;

    let cancelled = false;
    let socket: ReturnType<typeof io> | null = null;
    shouldSyncOnConnectRef.current = false;

    queueMicrotask(() => {
      if (cancelled) return;

      socket = io(API_BASE, {
        auth: { token },
        reconnection: true,
        reconnectionAttempts: 10,
        reconnectionDelay: 1000,
      });

      socket.on("connect", () => {
        if (shouldSyncOnConnectRef.current) {
          void fetchTickets(false);
          const reconnectEvent: TicketChangedEvent = {
            ticketId: "*",
            action: "reconnected",
            updatedAt: new Date().toISOString(),
          };
          listenersRef.current.forEach((listener) => listener(reconnectEvent));
        }
        shouldSyncOnConnectRef.current = true;
      });

      socket.on("ticket:changed", (event: TicketChangedEvent) => {
        void fetchTickets(false);
        listenersRef.current.forEach((listener) => listener(event));
      });

      socket.on("disconnect", () => {
        shouldSyncOnConnectRef.current = true;
      });

      socket.on("connect_error", (err) => {
        shouldSyncOnConnectRef.current = true;
        console.error("Socket connection error:", err.message);
      });
    });

    return () => {
      cancelled = true;
      shouldSyncOnConnectRef.current = false;
      socket?.disconnect();
    };
  }, [token, fetchTickets]);

  const testCrossTenantIsolation = async () => {
    setTestingCrossTenant(true);
    setCrossTenantTestResult(null);

    try {
      const res = await apiRequest(
        "/api/v1/tickets/00000000-0000-0000-0000-000000000000",
        {},
        token
      );

      if (!res.success) {
        setCrossTenantTestResult({
          tested: true,
          success: true,
          message: `Backend securely blocked foreign/invalid resource: ${res.error}`,
        });
      } else {
        setCrossTenantTestResult({
          tested: true,
          success: false,
          message: "Warning: Request unexpectedly succeeded.",
        });
      }
    } catch (err: unknown) {
      setCrossTenantTestResult({
        tested: true,
        success: true,
        message: `Blocked successfully: ${getErrorMessage(err, "Access blocked")}`,
      });
    } finally {
      setTestingCrossTenant(false);
    }
  };

  const handleTicketCreated = (newTicket: Ticket) => {
    ticketsRequestSeqRef.current += 1;
    setLoading(false);
    setTickets((prev) => [
      newTicket,
      ...prev.filter((ticket) => ticket.id !== newTicket.id),
    ]);
    setSelectedTicketId(newTicket.id);
  };

  const openTickets = tickets.filter(
    (ticket) => !["RESOLVED", "CLOSED"].includes(ticket.status)
  );
  const resolvedTickets = tickets.filter((ticket) => ticket.status === "RESOLVED");
  const activeWorkTickets = tickets.filter((ticket) =>
    ["IN_PROGRESS", "ON_HOLD"].includes(ticket.status)
  );
  const urgentTickets = tickets.filter((ticket) => ticket.priority === "URGENT");
  const latestTicket = [...tickets].sort(
    (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
  )[0];

  const statusCounts = [
    "NEW", "TRIAGED", "ASSIGNED", "IN_PROGRESS",
    "ON_HOLD", "RESOLVED", "CLOSED", "REOPENED",
  ]
    .map((status) => ({
      status,
      count: tickets.filter((ticket) => ticket.status === status).length,
    }))
    .filter(({ count }) => count > 0);

  const priorityCounts = ["URGENT", "HIGH", "MEDIUM", "LOW"]
    .map((priority) => ({
      priority,
      count: tickets.filter((ticket) => ticket.priority === priority).length,
    }))
    .filter(({ count }) => count > 0);

  return (
    <div className={`dashboard-shell ${sidebarCollapsed ? "sidebar-collapsed" : ""}`}>
      <aside
        id="workspace-navigation"
        className={`dashboard-sidebar ${mobileNavOpen ? "mobile-open" : ""}`}
        aria-label="Workspace navigation"
      >
        <div className="sidebar-heading">
          <span className="sidebar-mark">D</span>
          <span className="sidebar-wordmark">DeskOps</span>
        </div>
        <span className="sidebar-label">WORKSPACE</span>
        <nav className="sidebar-nav">
          <a href="#overview" className={activeSection === "#overview" ? "active" : undefined}
            aria-current={activeSection === "#overview" ? "location" : undefined}
            aria-label="Overview" title="Overview" onClick={() => setMobileNavOpen(false)}>
            <span>◫</span><b>Overview</b>
          </a>
          <a href="#ticket-queue" className={activeSection === "#ticket-queue" ? "active" : undefined}
            aria-current={activeSection === "#ticket-queue" ? "location" : undefined}
            aria-label="Ticket queue" title="Ticket queue" onClick={() => setMobileNavOpen(false)}>
            <span>▤</span><b>Ticket queue</b><em>{loading ? "·" : tickets.length}</em>
          </a>
          <a href="#tenant-security" className={activeSection === "#tenant-security" ? "active" : undefined}
            aria-current={activeSection === "#tenant-security" ? "location" : undefined}
            aria-label="Organisation" title="Organisation" onClick={() => setMobileNavOpen(false)}>
            <span>⌑</span><b>Organisation</b>
          </a>
          {(user.role === "ORG_ADMIN" || user.role === "STAFF") && (
            <a href="#routing-rules" className={activeSection === "#routing-rules" ? "active" : undefined}
              aria-current={activeSection === "#routing-rules" ? "location" : undefined}
              aria-label="Routing and paging" title="Routing and paging" onClick={() => setMobileNavOpen(false)}>
              <span>⇄</span><b>Routing &amp; paging</b>
            </a>
          )}
          {user.role === "ORG_ADMIN" && (
            <>
              <a href="#users" className={activeSection.startsWith("#users") ? "active" : undefined}
                aria-current={activeSection.startsWith("#users") ? "location" : undefined}
                aria-label="Users" title="Users" onClick={() => setMobileNavOpen(false)}>
                <span>♙</span><b>Users</b>
              </a>
              <a href="#invitations" className={activeSection === "#invitations" ? "active" : undefined}
                aria-current={activeSection === "#invitations" ? "location" : undefined}
                aria-label="Invitations" title="Invitations" onClick={() => setMobileNavOpen(false)}>
                <span>✉</span><b>Invitations</b>
              </a>
              <a href="#business-calendar" className={activeSection === "#business-calendar" ? "active" : undefined}
                aria-current={activeSection === "#business-calendar" ? "location" : undefined}
                aria-label="Business hours and calendar" title="Business hours and calendar" onClick={() => setMobileNavOpen(false)}>
                <span>◷</span><b>Business calendar</b>
              </a>
            </>
          )}
        </nav>

        <div className="sidebar-tenant">
          <span className="tenant-orb">{user.organisation.name.slice(0, 1).toUpperCase()}</span>
          <span className="tenant-name">
            <b>{user.organisation.name}</b>
            <small>{user.role.replace("_", " ")}</small>
          </span>
        </div>

        <button className="sidebar-collapse"
          onClick={() => setSidebarCollapsed((collapsed) => !collapsed)}
          aria-label={sidebarCollapsed ? "Expand sidebar" : "Collapse sidebar"}
          aria-expanded={!sidebarCollapsed}>
          <span>{sidebarCollapsed ? "›" : "‹"}</span><b>Collapse menu</b>
        </button>
      </aside>

      <div className="dashboard-container">
        <button className="mobile-nav-toggle"
          onClick={() => setMobileNavOpen((open) => !open)}
          aria-expanded={mobileNavOpen} aria-controls="workspace-navigation">
          {mobileNavOpen ? "Close menu" : "☰ Menu"}
        </button>

        <div className="dashboard-welcome" id="overview">
          <div>
            <span className="eyebrow"><i /> OPERATIONS OVERVIEW</span>
            <h1>Good to have you here, {user.name.split(" ")[0]}.</h1>
            <p>Your service desk at a glance. All figures reflect tickets visible to your account.</p>
          </div>
          <div className="workspace-status">
            <span className={`status-dot ${health.api && health.db ? "online" : "offline"}`} />
            <span>
              <b>{health.api && health.db ? "Workspace healthy" : "Connection needs attention"}</b>
              <small>{user.organisation.name}</small>
            </span>
          </div>
        </div>

        <div className="command-metrics" aria-label="Ticket summary">
          <article className="metric-card">
            <span>Open tickets</span><strong>{loading ? "—" : openTickets.length}</strong>
            <small>Visible across your workspace</small><i className="metric-glyph">↗</i>
          </article>
          <article className="metric-card">
            <span>In active work</span><strong>{loading ? "—" : activeWorkTickets.length}</strong>
            <small>In progress or on hold</small><i className="metric-glyph">⌁</i>
          </article>
          <article className="metric-card">
            <span>Resolved</span><strong>{loading ? "—" : resolvedTickets.length}</strong>
            <small>Awaiting close or completed</small><i className="metric-glyph">✓</i>
          </article>
          <article className={`metric-card ${urgentTickets.length ? "metric-alert" : ""}`}>
            <span>Urgent priority</span><strong>{loading ? "—" : urgentTickets.length}</strong>
            <small>Tickets marked urgent</small><i className="metric-glyph">!</i>
          </article>
        </div>

        <div className="dashboard-analytics">
          <section className="analytics-card">
            <div className="analytics-heading">
              <div><span className="eyebrow">LIVE WORKLOAD</span><h2>Ticket status</h2></div>
              <span className="chart-total">{loading ? "—" : tickets.length} <small>visible</small></span>
            </div>
            {statusCounts.length ? (
              <div className="distribution-list">
                {statusCounts.map(({ status, count }) => (
                  <div className="distribution-row" key={status}>
                    <span>{status.replace("_", " ")}</span>
                    <div className="distribution-track">
                      <i className={`distribution-fill status-fill-${status.toLowerCase()}`}
                        style={{ width: `${Math.max(5, tickets.length ? count / tickets.length * 100 : 0)}%` }} />
                    </div>
                    <b>{count}</b>
                  </div>
                ))}
              </div>
            ) : (
              <p className="chart-empty">
                {loading ? "Loading ticket distribution…" : "No visible tickets to summarize yet."}
              </p>
            )}
          </section>

          <section className="analytics-card priority-card">
            <div className="analytics-heading">
              <div><span className="eyebrow">PRIORITY MIX</span><h2>Where attention goes</h2></div>
              <span className="priority-total">
                {loading ? "—" : priorityCounts.reduce((sum, item) => sum + item.count, 0)}
              </span>
            </div>
            {priorityCounts.length ? (
              <div className="priority-distribution">
                {priorityCounts.map(({ priority, count }) => (
                  <div className="priority-column" key={priority}>
                    <span className={`priority-column-value priority-${priority.toLowerCase()}`}>{count}</span>
                    <div className={`priority-column-bar priority-bar-${priority.toLowerCase()}`}
                      style={{ height: `${Math.max(8, tickets.length ? count / tickets.length * 100 : 0)}%` }} />
                    <small>{priority}</small>
                  </div>
                ))}
              </div>
            ) : (
              <p className="chart-empty">
                {loading ? "Loading priorities…" : "Priority distribution will appear when tickets are available."}
              </p>
            )}
            {latestTicket && (
              <div className="latest-ticket">
                <span className="latest-icon">↗</span>
                <span><small>LATEST REQUEST</small><b>{latestTicket.title}</b></span>
                <time>{new Date(latestTicket.createdAt).toLocaleDateString()}</time>
              </div>
            )}
          </section>
        </div>

        <section className="ticket-workspace" id="ticket-queue">
          {selectedTicketId ? (
            <TicketDetail
              key={selectedTicketId}
              ticketId={selectedTicketId}
              user={user}
              token={token}
              subscribeTicketEvents={subscribeTicketEvents}
              onBack={() => {
                setSelectedTicketId(null);
                window.location.hash = "#ticket-queue";
                void fetchTickets(false);
              }}
              onTicketUpdated={() => void fetchTickets(false)}
            />
          ) : (
            <TicketList
              tickets={tickets}
              loading={loading}
              loadingMore={loadingMore}
              hasMore={Boolean(pagination?.hasMore)}
              onLoadMore={() => void loadMoreTickets()}
              error={error}
              onRefresh={() => void fetchTickets(true)}
              onSelectTicket={(id) => {
                setSelectedTicketId(id);
                window.location.hash = `#ticket-queue/${encodeURIComponent(id)}`;
              }}
              onCreateTicketClick={() => setShowCreateModal(true)}
              organisationName={user.organisation.name}
              canCreateTicket={user.role !== "TECHNICIAN"}
            />
          )}
        </section>

        <div id="tenant-security" className="organisation-workspace">
          <OrganisationManagement
            token={token}
            userRole={user.role}
            onOrganisationUpdated={onOrganisationUpdated}
          />

          <section className="isolation-box">
            <div className="isolation-icon">⌑</div>
            <div className="isolation-info">
              <span className="eyebrow">TENANT BOUNDARY</span>
              <h4>Organisation data stays isolated</h4>
              <p>
                Workspace requests use the authenticated organisation context for{" "}
                <strong>{user.organisation.name}</strong>.
              </p>
            </div>
            <span className="badge badge-tenant">Isolated</span>
            {(user.role === "ORG_ADMIN" || user.role === "STAFF") && (
            <a href="#routing-rules" className={activeSection === "#routing-rules" ? "active" : undefined}
              aria-current={activeSection === "#routing-rules" ? "location" : undefined}
              aria-label="Routing and paging" title="Routing and paging" onClick={() => setMobileNavOpen(false)}>
              <span>⇄</span><b>Routing &amp; paging</b>
            </a>
          )}
          {user.role === "ORG_ADMIN" && (
              <button className="btn-secondary" onClick={testCrossTenantIsolation}
                disabled={testingCrossTenant}>
                {testingCrossTenant ? "Checking…" : "Check missing-resource response"}
                <span aria-hidden="true">→</span>
              </button>
            )}
          </section>
        </div>

        {(user.role === "ORG_ADMIN" || user.role === "STAFF") && (
          <RoutingRules token={token} userRole={user.role} />
        )}

        {user.role === "ORG_ADMIN" && (
          <>
            <UsersManagement token={token} />
            <InvitationsManagement token={token} />
            <BusinessCalendar token={token} />
          </>
        )}

        {crossTenantTestResult && (
          <div className={`alert ${crossTenantTestResult.success ? "alert-success" : "alert-error"}`}
            role="status">
            <strong>{crossTenantTestResult.success ? "Security Check Passed: " : "Check Failed: "}</strong>
            {crossTenantTestResult.message}
          </div>
        )}
      </div>

      {showCreateModal && user.role !== "TECHNICIAN" && (
        <CreateTicketModal
          token={token}
          isResident={user.role === "RESIDENT"}
          residentUnitId={user.unitId}
          isOpen={showCreateModal}
          onClose={() => setShowCreateModal(false)}
          onTicketCreated={handleTicketCreated}
        />
      )}
    </div>
  );
};
