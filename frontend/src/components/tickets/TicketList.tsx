import React, { useState } from "react";
import type { Ticket } from "../../api";

interface TicketListProps {
  tickets: Ticket[];
  loading: boolean;
  loadingMore?: boolean;
  hasMore?: boolean;
  onLoadMore?: () => void;
  error: string | null;
  onRefresh: () => void;
  onSelectTicket: (ticketId: string) => void;
  onCreateTicketClick: () => void;
  organisationName: string;
  canCreateTicket: boolean;
}

export const TicketList: React.FC<TicketListProps> = ({
  tickets,
  loading,
  loadingMore = false,
  hasMore = false,
  onLoadMore,
  error,
  onRefresh,
  onSelectTicket,
  onCreateTicketClick,
  organisationName,
  canCreateTicket,
}) => {
  const [statusFilter, setStatusFilter] = useState<string>("ALL");
  const [priorityFilter, setPriorityFilter] = useState<string>("ALL");
  const [searchQuery, setSearchQuery] = useState<string>("");

  const filteredTickets = tickets.filter((t) => {
    const matchesStatus = statusFilter === "ALL" || t.status === statusFilter;
    const matchesSearch =
      t.title.toLowerCase().includes(searchQuery.toLowerCase()) ||
      t.description.toLowerCase().includes(searchQuery.toLowerCase()) ||
      t.id.toLowerCase().includes(searchQuery.toLowerCase()) ||
      (t.property?.name && t.property.name.toLowerCase().includes(searchQuery.toLowerCase())) ||
      (t.assignedTo?.name && t.assignedTo.name.toLowerCase().includes(searchQuery.toLowerCase()));

    const matchesPriority = priorityFilter === "ALL" || t.priority === priorityFilter;
    return matchesStatus && matchesPriority && matchesSearch;
  });

  return (
    <div className="tickets-section">
      <div className="section-header">
        <div className="ticket-page-heading">
          <span className="eyebrow">SERVICE DESK</span>
          <h2>Tenant Maintenance Tickets</h2>
          <p>Requests for <strong>{organisationName}</strong></p>
        </div>

        <div className="header-actions">
          {canCreateTicket && (
            <button className="btn-secondary btn-new-ticket" onClick={onCreateTicketClick}>
              + Raise New Ticket
            </button>
          )}
          <button className="btn-refresh" onClick={onRefresh} disabled={loading}>
            {loading ? "Refreshing..." : "Refresh"}
          </button>
        </div>
      </div>

      {/* Filter and Search Bar */}
      <div className="table-filter-bar">
        <div className="search-box">
          <input
            type="text"
            placeholder="Search by title, description, store, or ID..."
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
          />
        </div>

        <div className="status-filter">
          <label htmlFor="filter-status">Status</label>
          <select
            id="filter-status"
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
          >
            <option value="ALL">All Statuses ({tickets.length})</option>
            <option value="NEW">New</option>
            <option value="TRIAGED">Triaged</option>
            <option value="ASSIGNED">Assigned</option>
            <option value="IN_PROGRESS">In Progress</option>
            <option value="ON_HOLD">On Hold</option>
            <option value="RESOLVED">Resolved</option>
            <option value="CLOSED">Closed</option>
            <option value="REOPENED">Reopened</option>
          </select>
          <label htmlFor="filter-priority">Priority</label>
          <select id="filter-priority" value={priorityFilter} onChange={(event) => setPriorityFilter(event.target.value)}>
            <option value="ALL">All priorities</option>
            <option value="URGENT">Urgent</option>
            <option value="HIGH">High</option>
            <option value="MEDIUM">Medium</option>
            <option value="LOW">Low</option>
          </select>
        </div>
      </div>

      {error && <div className="alert alert-error">{error}</div>}

      {loading ? (
        <div className="loading-state">
          <div className="spinner" />
          <p>Loading tenant tickets...</p>
        </div>
      ) : filteredTickets.length === 0 ? (
        <div className="empty-state">
          <p>
            {tickets.length === 0
              ? "No tickets found for this organisation. Raise your first ticket!"
              : "No tickets match your search or filter criteria."}
          </p>
          {tickets.length === 0 && canCreateTicket && (
            <button className="btn-primary" onClick={onCreateTicketClick}>
              + Raise New Ticket
            </button>
          )}
        </div>
      ) : (
        <div className="tickets-table-wrapper">
          <table className="tickets-table">
            <thead>
              <tr>
                <th>Ticket ID</th>
                <th>Title & Issue</th>
                <th>Property / Unit</th>
                <th>Priority</th>
                <th>Status</th>
                <th>Technician</th>
                <th>Raised By</th>
                <th>Date</th>
                <th>Action</th>
              </tr>
            </thead>
            <tbody>
              {filteredTickets.map((t) => (
                <tr
                  key={t.id}
                  className="ticket-row-clickable"
                  onClick={() => onSelectTicket(t.id)}
                >
                  <td className="ticket-id-cell">
                    <code>#{t.id.substring(0, 8)}</code>
                  </td>
                  <td>
                    <strong className="ticket-title-link">{t.title}</strong>
                    <div className="ticket-desc">{t.description}</div>
                  </td>
                  <td>
                    <div>{t.property?.name || "N/A"}</div>
                    <small className="unit-tag">Unit {t.unit?.unitNumber || "N/A"}</small>
                  </td>
                  <td>
                    <span className={`priority-tag priority-${t.priority.toLowerCase()}`}>
                      {t.priority}
                    </span>
                  </td>
                  <td>
                    <span className={`status-tag status-${t.status.toLowerCase()}`}>
                      {t.status}
                    </span>
                  </td>
                  <td>
                    {t.assignedTo ? (
                      <span className="tech-assigned-name">{t.assignedTo.name}</span>
                    ) : (
                      <span className="unassigned-muted">Unassigned</span>
                    )}
                  </td>
                  <td>{t.creator?.name || "Resident"}</td>
                  <td>{new Date(t.createdAt).toLocaleDateString()}</td>
                  <td onClick={(e) => e.stopPropagation()}>
                    <button
                      className="btn-view-ticket"
                      onClick={() => onSelectTicket(t.id)}
                    >
                      View &rarr;
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <div className="ticket-mobile-list">
            {filteredTickets.map((ticket) => (
              <article className="ticket-mobile-card" key={`mobile-${ticket.id}`} onClick={() => onSelectTicket(ticket.id)}>
                <div className="mobile-ticket-top"><code>#{ticket.id.substring(0, 8)}</code><span className={`status-tag status-${ticket.status.toLowerCase()}`}>{ticket.status.replace("_", " ")}</span></div>
                <h3>{ticket.title}</h3><p>{ticket.description}</p>
                <div className="mobile-ticket-meta"><span className={`priority-tag priority-${ticket.priority.toLowerCase()}`}>{ticket.priority}</span><span>{ticket.property?.name || "No property"} · Unit {ticket.unit?.unitNumber || "N/A"}</span></div>
                <div className="mobile-ticket-foot"><span>{ticket.assignedTo?.name || "Unassigned"}</span><span>{ticket.creator?.name || "Resident"}</span></div>
                <button className="btn-view-ticket" onClick={(event) => { event.stopPropagation(); onSelectTicket(ticket.id); }}>Open request →</button>
              </article>
            ))}
          </div>
          {hasMore && onLoadMore && (
            <div className="ticket-pagination-bar" style={{ display: "flex", justifyContent: "space-between", alignItems: "center", padding: "12px 4px 0" }}>
              <small>Showing {tickets.length} loaded ticket{tickets.length === 1 ? "" : "s"}</small>
              <button
                type="button"
                className="btn-secondary"
                onClick={onLoadMore}
                disabled={loadingMore}
              >
                {loadingMore ? "Loading more..." : "Load more tickets"}
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );
};
