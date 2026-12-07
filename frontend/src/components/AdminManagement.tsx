
import React, { useCallback, useEffect, useState } from "react";
import { apiRequest } from "../api";

type PageInfo = { page: number; pageSize: number; total: number; totalPages: number };
type AdminUser = { id: string; name: string; email: string; role: string; status: string; unitId: string | null; createdAt: string };
type Invitation = { id: string; email: string; role: string; status: string; createdAt: string; expiresAt: string; acceptedAt: string | null; revokedAt: string | null; createdBy: { id: string; name: string; email: string } };

const dateTime = (value: string | null) => value ? new Date(value).toLocaleString() : "—";

export function UsersManagement({ token }: { token: string }) {
  const [users, setUsers] = useState<AdminUser[]>([]);
  const [page, setPage] = useState(1);
  const [pagination, setPagination] = useState<PageInfo | null>(null);
  const [search, setSearch] = useState("");
  const [role, setRole] = useState("");
  const [accountStatus, setAccountStatus] = useState("");
  const [sort, setSort] = useState("createdAt");
  const [direction, setDirection] = useState("desc");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [selected, setSelected] = useState<AdminUser | null>(null);

  useEffect(() => {
    let cancelled = false;

    const fetchUsers = async () => {
      const query = new URLSearchParams({ page: String(page), pageSize: "20", ...(search ? { search } : {}), ...(role ? { role } : {}), ...(accountStatus ? { status: accountStatus.toLowerCase() } : {}), sort, direction });

      try {
        const result = await apiRequest<{ users: AdminUser[]; pagination: PageInfo }>(`/api/v1/admin/users?${query}`, {}, token);

        if (cancelled) return;

        if (result.success && result.data) {
          setUsers(result.data.users);
          setPagination(result.data.pagination);
          setError("");
        } else {
          setError(result.error || "Unable to load organisation users.");
        }
      } catch {
        if (!cancelled) setError("Unable to load organisation users.");
      } finally {
        if (!cancelled) setLoading(false);
      }
    };

    void fetchUsers();

    return () => {
      cancelled = true;
    };
  }, [accountStatus, direction, page, role, search, sort, token]);

  return <section id="users" className="admin-page" aria-labelledby="users-heading">
    <header className="admin-page-heading"><div><span className="eyebrow">ORGANISATION DIRECTORY</span><h1 id="users-heading">Users</h1><p>People with access to {"your organisation"}.</p></div><span className="admin-count">{pagination?.total ?? "—"} members</span></header>
    <div className="admin-toolbar"><input aria-label="Search users" placeholder="Search name or email" value={search} onChange={(e) => { setPage(1); setSearch(e.target.value); }} /><select aria-label="Filter users by role" value={role} onChange={(e) => { setPage(1); setRole(e.target.value); }}><option value="">All roles</option><option value="ORG_ADMIN">Organisation Admin</option><option value="STAFF">Staff</option><option value="TECHNICIAN">Technician</option><option value="RESIDENT">Resident</option></select><select aria-label="Filter users by account status" value={accountStatus} onChange={(e) => { setPage(1); setAccountStatus(e.target.value); }}><option value="">All account statuses</option><option value="Active">Active</option></select><select aria-label="Sort users" value={`${sort}:${direction}`} onChange={(e) => { const [s, d] = e.target.value.split(":"); setSort(s); setDirection(d); }}><option value="createdAt:desc">Newest joined</option><option value="createdAt:asc">Oldest joined</option><option value="name:asc">Name A–Z</option><option value="name:desc">Name Z–A</option><option value="email:asc">Email A–Z</option></select></div>
    {error && <div role="alert" className="alert alert-error">{error}</div>}
    <div className="admin-table-wrap"><table className="admin-table"><thead><tr><th>Name</th><th>Email</th><th>Role</th><th>Status</th><th>Joined</th><th /></tr></thead><tbody>{users.map((person) => <tr key={person.id}><td>{person.name}</td><td>{person.email}</td><td>{person.role.replace("_", " ")}</td><td><span className="admin-status status-active">Active</span></td><td>{dateTime(person.createdAt)}</td><td><button className="admin-link-button" onClick={() => setSelected(person)}>Details</button></td></tr>)}</tbody></table>{!loading && users.length === 0 && <p className="admin-empty">No users match these filters.</p>}{loading && <p className="admin-empty">Loading organisation users…</p>}</div>
    <div className="admin-pagination"><span>{pagination ? `${pagination.total} users` : ""}</span><div><button disabled={page <= 1 || loading} onClick={() => setPage((n) => n - 1)}>Previous</button><span>Page {page}{pagination?.totalPages ? ` of ${pagination.totalPages}` : ""}</span><button disabled={!pagination || page >= pagination.totalPages || loading} onClick={() => setPage((n) => n + 1)}>Next</button></div></div>
    {selected && <div className="admin-modal-backdrop" role="presentation" onMouseDown={(e) => { if (e.target === e.currentTarget) setSelected(null); }}><section className="admin-detail" role="dialog" aria-modal="true" aria-labelledby="user-detail-heading"><button className="admin-modal-close" onClick={() => setSelected(null)} aria-label="Close">×</button><span className="eyebrow">USER DETAILS</span><h2 id="user-detail-heading">{selected.name}</h2><dl><dt>Email</dt><dd>{selected.email}</dd><dt>Role</dt><dd>{selected.role.replace("_", " ")}</dd><dt>Account status</dt><dd>Active</dd><dt>Joined</dt><dd>{dateTime(selected.createdAt)}</dd><dt>Unit</dt><dd>{selected.unitId || "Not assigned"}</dd></dl></section></div>}
  </section>;
}

export function InvitationsManagement({ token }: { token: string }) {
  const [items, setItems] = useState<Invitation[]>([]);
  const [pagination, setPagination] = useState<PageInfo | null>(null);
  const [page, setPage] = useState(1);
  const [search, setSearch] = useState("");
  const [status, setStatus] = useState("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [email, setEmail] = useState("");
  const [role, setRole] = useState<"RESIDENT" | "STAFF" | "TECHNICIAN">("RESIDENT");
  const [unitId, setUnitId] = useState("");
  const [units, setUnits] = useState<{ id: string; label: string }[]>([]);
  const [link, setLink] = useState("");
  const [creating, setCreating] = useState(false);

  const load = useCallback(async () => {
    const query = new URLSearchParams({ page: String(page), pageSize: "20", ...(search ? { search } : {}), ...(status ? { status } : {}) });
    const result = await apiRequest<{ invitations: Invitation[]; pagination: PageInfo }>(`/api/v1/admin/invitations?${query}`, {}, token);
    if (result.success && result.data) { setItems(result.data.invitations); setPagination(result.data.pagination); setError(""); }
    else setError(result.error || "Unable to load invitations.");
    setLoading(false);
  }, [page, search, status, token]);

  useEffect(() => {
    let cancelled = false;

    const fetchInvitations = async () => {
      const query = new URLSearchParams({ page: String(page), pageSize: "20", ...(search ? { search } : {}), ...(status ? { status } : {}) });

      try {
        const result = await apiRequest<{ invitations: Invitation[]; pagination: PageInfo }>(`/api/v1/admin/invitations?${query}`, {}, token);

        if (cancelled) return;

        if (result.success && result.data) {
          setItems(result.data.invitations);
          setPagination(result.data.pagination);
          setError("");
        } else {
          setError(result.error || "Unable to load invitations.");
        }
      } catch {
        if (!cancelled) setError("Unable to load invitations.");
      } finally {
        if (!cancelled) setLoading(false);
      }
    };

    void fetchInvitations();

    return () => {
      cancelled = true;
    };
  }, [page, search, status, token]);

  useEffect(() => { void apiRequest<{ properties: { name: string; units?: { id: string; unitNumber: string }[] }[] }>("/api/v1/properties", {}, token).then((r) => { if (r.success && r.data) setUnits(r.data.properties.flatMap((p) => (p.units || []).map((u) => ({ id: u.id, label: `${p.name} · ${u.unitNumber}` })))); }); }, [token]);

  const create = async (event: React.FormEvent) => {
    event.preventDefault(); setCreating(true); setError(""); setNotice(""); setLink("");
    const result = await apiRequest<{ invitationToken: string; expiresAt: string }>("/api/v1/auth/invitations", { method: "POST", body: JSON.stringify({ email, role, ...(role !== "TECHNICIAN" ? { unitId } : {}) }) }, token);
    if (!result.success || !result.data) setError(result.error || "Unable to create invitation.");
    else {
      const invitationLink = new URL(window.location.href); invitationLink.search = ""; invitationLink.hash = `invite?token=${encodeURIComponent(result.data.invitationToken)}`;
      setLink(invitationLink.toString()); setEmail(""); setUnitId(""); setNotice(`Invitation created. Expires ${new Date(result.data.expiresAt).toLocaleString()}.`); void load();
    }
    setCreating(false);
  };

  const revoke = async (invite: Invitation) => {
    if (!window.confirm(`Revoke the invitation for ${invite.email}?`)) return;
    const result = await apiRequest(`/api/v1/admin/invitations/${encodeURIComponent(invite.id)}/revoke`, { method: "POST" }, token);
    if (!result.success) setError(result.error || "Unable to revoke invitation."); else { setNotice(`Invitation for ${invite.email} revoked.`); void load(); }
  };

  return <section id="invitations" className="admin-page" aria-labelledby="invitations-heading">
    <header className="admin-page-heading"><div><span className="eyebrow">CONTROLLED ACCESS</span><h1 id="invitations-heading">Invitations</h1><p>Create and track secure invitations for your organisation.</p></div></header>
    <form className="admin-invite-form" onSubmit={create}><label>Email address<input type="email" value={email} onChange={(e) => setEmail(e.target.value)} required disabled={creating} /></label><label>Role<select value={role} onChange={(e) => { setRole(e.target.value as typeof role); setUnitId(""); }} disabled={creating}><option value="RESIDENT">Resident</option><option value="STAFF">Staff</option><option value="TECHNICIAN">Technician</option></select></label>{role !== "TECHNICIAN" && <label>Unit<select value={unitId} onChange={(e) => setUnitId(e.target.value)} required disabled={creating}><option value="">Choose a unit</option>{units.map((unit) => <option key={unit.id} value={unit.id}>{unit.label}</option>)}</select></label>}<button className="btn-secondary" disabled={creating}>{creating ? "Creating…" : "Create invitation"}</button></form>
    {error && <div role="alert" className="alert alert-error">{error}</div>}{notice && <div role="status" className="alert alert-success">{notice}</div>}{link && <div className="invitation-token"><b>Copy this secure link and share it with the invitee.</b><code>{link}</code><button className="btn-secondary" onClick={() => void navigator.clipboard.writeText(link).then(() => setNotice("Invitation link copied."))}>Copy link</button></div>}
    <div className="admin-toolbar"><input aria-label="Search invitations" placeholder="Search invited email" value={search} onChange={(e) => { setPage(1); setSearch(e.target.value); }} /><select aria-label="Filter invitations by status" value={status} onChange={(e) => { setPage(1); setStatus(e.target.value); }}><option value="">All statuses</option><option value="PENDING">Pending</option><option value="ACCEPTED">Accepted</option><option value="EXPIRED">Expired</option><option value="REVOKED">Revoked</option></select></div>
    <div className="admin-table-wrap"><table className="admin-table invitation-history"><thead><tr><th>Invited email</th><th>Role</th><th>Status</th><th>Created by</th><th>Created</th><th>Expires</th><th>Accepted</th><th>Revoked</th><th /></tr></thead><tbody>{items.map((invite) => <tr key={invite.id}><td>{invite.email}</td><td>{invite.role.replace("_", " ")}</td><td><span className={`admin-status status-${invite.status.toLowerCase()}`}>{invite.status}</span></td><td>{invite.createdBy.name}</td><td>{dateTime(invite.createdAt)}</td><td>{dateTime(invite.expiresAt)}</td><td>{dateTime(invite.acceptedAt)}</td><td>{dateTime(invite.revokedAt)}</td><td>{invite.status === "Pending" && <button className="admin-link-button danger" onClick={() => void revoke(invite)}>Revoke</button>}</td></tr>)}</tbody></table>{!loading && items.length === 0 && <p className="admin-empty">No invitations match these filters.</p>}{loading && <p className="admin-empty">Loading invitation history…</p>}</div>
    <div className="admin-pagination"><span>{pagination ? `${pagination.total} invitations` : ""}</span><div><button disabled={page <= 1 || loading} onClick={() => setPage((n) => n - 1)}>Previous</button><span>Page {page}{pagination?.totalPages ? ` of ${pagination.totalPages}` : ""}</span><button disabled={!pagination || page >= pagination.totalPages || loading} onClick={() => setPage((n) => n + 1)}>Next</button></div></div>
  </section>;
}
