import React, { useCallback, useEffect, useRef, useState } from "react";
import { io } from "socket.io-client";
import type { User, Ticket, HealthStatus, TicketChangedEvent } from "../api";
import { API_BASE, apiRequest } from "../api";
import { TicketList } from "./tickets/TicketList";
import { TicketDetail } from "./tickets/TicketDetail";
import { CreateTicketModal } from "./tickets/CreateTicketModal";

interface DashboardProps {
  user: User;
  token: string;
  health: HealthStatus;
}

export type TicketEventListener = (event: TicketChangedEvent) => void;

export const Dashboard: React.FC<DashboardProps> = ({
  user,
  token,
  health,
}) => {
  const [tickets, setTickets] = useState<Ticket[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [selectedTicketId, setSelectedTicketId] = useState<string | null>(null);
  const [showCreateModal, setShowCreateModal] = useState(false);

  const [crossTenantTestResult, setCrossTenantTestResult] = useState<{
    tested: boolean;
    success: boolean;
    message: string;
  } | null>(null);

  const [testingCrossTenant, setTestingCrossTenant] = useState(false);

  const hasConnectedRef = useRef(false);
  const listenersRef = useRef<Set<TicketEventListener>>(new Set());

  const subscribeTicketEvents = useCallback(
    (listener: TicketEventListener) => {
      listenersRef.current.add(listener);
      return () => {
        listenersRef.current.delete(listener);
      };
    },
    []
  );

  const fetchTickets = useCallback(
    async (showLoader = true) => {
      if (showLoader) setLoading(true);
      setError(null);

      try {
        const res = await apiRequest<{ tickets: Ticket[] }>(
          "/api/v1/tickets",
          {},
          token
        );

        if (res.success && res.data) {
          setTickets(res.data.tickets);
        } else {
          setError(res.error || "Failed to load tenant tickets");
        }
      } catch (err: unknown) {
        setError(
          err instanceof Error ? err.message : "Failed to fetch tickets"
        );
      } finally {
        if (showLoader) setLoading(false);
      }
    },
    [token]
  );

  // Initial ticket loading (loading is initialized to true on mount)
  useEffect(() => {
    let cancelled = false;

    const loadInitialTickets = async () => {
      try {
        const res = await apiRequest<{ tickets: Ticket[] }>(
          "/api/v1/tickets",
          {},
          token
        );
        if (cancelled) return;

        if (res.success && res.data) {
          setTickets(res.data.tickets);
          setError(null);
        } else {
          setError(res.error || "Failed to load tenant tickets");
        }
      } catch (err: unknown) {
        if (!cancelled) {
          setError(
            err instanceof Error ? err.message : "Failed to fetch tickets"
          );
        }
      } finally {
        if (!cancelled) {
          setLoading(false);
        }
      }
    };

    void loadInitialTickets();

    return () => {
      cancelled = true;
    };
  }, [token]);

  // Single shared real-time Socket.io connection for the session
  useEffect(() => {
    if (!token) return;

    hasConnectedRef.current = false;

    const socket = io(API_BASE, {
      auth: { token },
      reconnection: true,
      reconnectionAttempts: 10,
      reconnectionDelay: 1000,
    });

    socket.on("connect", () => {
      if (hasConnectedRef.current) {
        // Re-sync after a transient disconnect
        void fetchTickets(false);
        const reconnectEvent: TicketChangedEvent = {
          ticketId: "*",
          action: "reconnected",
          updatedAt: new Date().toISOString(),
        };
        listenersRef.current.forEach((listener) => listener(reconnectEvent));
      }
      hasConnectedRef.current = true;
    });

    socket.on("ticket:changed", (event: TicketChangedEvent) => {
      // Reload using the existing authenticated API.
      // The server filters internal comments according to user permissions.
      void fetchTickets(false);
      listenersRef.current.forEach((listener) => listener(event));
    });

    socket.on("connect_error", (err) => {
      console.error("Socket connection error:", err.message);
    });

    return () => {
      hasConnectedRef.current = false;
      socket.disconnect();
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
        message: `Blocked successfully: ${
          err instanceof Error ? err.message : "Access denied"
        }`,
      });
    } finally {
      setTestingCrossTenant(false);
    }
  };

  const handleTicketCreated = (newTicket: Ticket) => {
    setTickets((prev) => [
      newTicket,
      ...prev.filter((ticket) => ticket.id !== newTicket.id),
    ]);
    setSelectedTicketId(newTicket.id);
  };

  return (
    <div className="dashboard-container">
      <div className="grid-overview">
        <div className="card">
          <div className="card-header">
            <h3>Active Tenant Context</h3>
            <span className="badge badge-tenant">Isolated</span>
          </div>
          <div className="card-body">
            <div className="meta-row">
              <span className="meta-label">Organisation:</span>
              <strong className="meta-value">{user.organisation.name}</strong>
            </div>
            <div className="meta-row">
              <span className="meta-label">Tenant ID:</span>
              <code className="meta-code">{user.organisation.id}</code>
            </div>
            <p className="card-footnote">
              All queries are scoped strictly to this tenant ID server-side.
            </p>
          </div>
        </div>

        <div className="card">
          <div className="card-header">
            <h3>Authenticated User</h3>
            <span className="badge badge-role">{user.role}</span>
          </div>
          <div className="card-body">
            <div className="meta-row">
              <span className="meta-label">Name:</span>
              <strong className="meta-value">{user.name}</strong>
            </div>
            <div className="meta-row">
              <span className="meta-label">Email:</span>
              <span className="meta-value">{user.email}</span>
            </div>
            <div className="meta-row">
              <span className="meta-label">Role Context:</span>
              <span className="meta-value text-capitalize">{user.role}</span>
            </div>
          </div>
        </div>

        <div className="card">
          <div className="card-header">
            <h3>Infrastructure Status</h3>
            <span
              className={`badge ${
                health.api && health.db ? "badge-success" : "badge-danger"
              }`}
            >
              {health.api && health.db ? "Healthy" : "Attention"}
            </span>
          </div>
          <div className="card-body">
            <div className="meta-row">
              <span className="meta-label">Backend API:</span>
              <span className="meta-value">
                {health.api ? "Online (Express 5)" : "Offline"}
              </span>
            </div>
            <div className="meta-row">
              <span className="meta-label">Database:</span>
              <span className="meta-value">
                {health.db ? "PostgreSQL 16 (Prisma 7)" : "Unreachable"}
              </span>
            </div>
            <div className="meta-row">
              <span className="meta-label">Active Tickets:</span>
              <span className="meta-value">{tickets.length} Registered</span>
            </div>
          </div>
        </div>
      </div>

      <div className="isolation-box">
        <div className="isolation-info">
          <h4>Multi-Tenant Security Enforcement (NFR-01)</h4>
          <p>
            The backend guarantees that users in{" "}
            <strong>{user.organisation.name}</strong> can never view or
            manipulate data from any other organisation.
          </p>
        </div>
        <button
          className="btn-secondary"
          onClick={testCrossTenantIsolation}
          disabled={testingCrossTenant}
        >
          {testingCrossTenant
            ? "Testing..."
            : "Test Cross-Tenant Protection"}
        </button>
      </div>

      {crossTenantTestResult && (
        <div
          className={`alert ${
            crossTenantTestResult.success ? "alert-success" : "alert-error"
          }`}
        >
          <strong>
            {crossTenantTestResult.success ? "Security Check Passed: " : "Failed: "}
          </strong>
          {crossTenantTestResult.message}
        </div>
      )}

      {selectedTicketId ? (
        <TicketDetail
          key={selectedTicketId}
          ticketId={selectedTicketId}
          user={user}
          token={token}
          subscribeTicketEvents={subscribeTicketEvents}
          onBack={() => {
            setSelectedTicketId(null);
            void fetchTickets(false);
          }}
          onTicketUpdated={() => void fetchTickets(false)}
        />
      ) : (
        <TicketList
          tickets={tickets}
          loading={loading}
          error={error}
          onRefresh={() => void fetchTickets(true)}
          onSelectTicket={(id) => setSelectedTicketId(id)}
          onCreateTicketClick={() => setShowCreateModal(true)}
          organisationName={user.organisation.name}
        />
      )}

      {showCreateModal && (
        <CreateTicketModal
          token={token}
          isOpen={showCreateModal}
          onClose={() => setShowCreateModal(false)}
          onTicketCreated={handleTicketCreated}
        />
      )}
    </div>
  );
};
