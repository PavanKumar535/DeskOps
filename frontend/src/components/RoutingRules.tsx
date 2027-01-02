import { useCallback, useEffect, useState } from "react";
import { apiRequest } from "../api";

interface RoutingCondition {
  field: "category" | "priority" | "propertyId" | "propertyName";
  operator: "equals" | "not_equals" | "contains";
  value: string;
}

interface RoutingRule {
  id: string;
  name: string;
  description: string | null;
  enabled: boolean;
  priority: number;
  conditions: { all: RoutingCondition[] };
  actions: {
    assignToTeamId?: string;
    assignmentStrategy?: "ROUND_ROBIN" | "LEAST_LOADED";
    priority?: "LOW" | "MEDIUM" | "HIGH" | "URGENT";
  };
  stopProcessing: boolean;
}

interface TeamOption {
  id: string;
  name: string;
  isActive: boolean;
}

interface PropertyOption {
  id: string;
  name: string;
}

interface OnCallPageItem {
  id: string;
  ticketId: string;
  status: string;
  windowTimezone: string;
  triggeredAt: string;
  ticket?: { id: string; title: string; priority: string; status: string };
  technician?: { id: string; name: string; email: string } | null;
}

interface DryRunResult {
  matched: boolean;
  matchedRule: {
    id: string;
    name: string;
    priority: number;
    actions: RoutingRule["actions"];
    stopProcessing: boolean;
  } | null;
  resolvedTeam: { id: string; name: string } | null;
  evaluatedCount: number;
}

export function RoutingRules({ token, userRole }: { token: string; userRole: string }) {
  const isAdmin = userRole === "ORG_ADMIN";
  const [rules, setRules] = useState<RoutingRule[]>([]);
  const [teams, setTeams] = useState<TeamOption[]>([]);
  const [properties, setProperties] = useState<PropertyOption[]>([]);
  const [onCallPages, setOnCallPages] = useState<OnCallPageItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  // Create rule form
  const [name, setName] = useState("");
  const [rulePriority, setRulePriority] = useState(1);
  const [condField, setCondField] = useState<RoutingCondition["field"]>("category");
  const [condOperator, setCondOperator] = useState<RoutingCondition["operator"]>("equals");
  const [condValue, setCondValue] = useState("");
  const [assignTeamId, setAssignTeamId] = useState("");
  const [strategy, setStrategy] = useState<"ROUND_ROBIN" | "LEAST_LOADED">("ROUND_ROBIN");
  const [overridePriority, setOverridePriority] = useState<"" | "LOW" | "MEDIUM" | "HIGH" | "URGENT">("");

  // Dry-run tester form (FR-2.05)
  const [dryCategory, setDryCategory] = useState("Plumbing");
  const [dryPriority, setDryPriority] = useState<"LOW" | "MEDIUM" | "HIGH" | "URGENT">("MEDIUM");
  const [dryPropertyId, setDryPropertyId] = useState("");
  const [dryResult, setDryResult] = useState<DryRunResult | null>(null);
  const [dryRunning, setDryRunning] = useState(false);

  const loadAll = useCallback(async () => {
    setLoading(true);
    setError("");
    const [rulesRes, teamsRes, propsRes, pagesRes] = await Promise.all([
      apiRequest<{ rules: RoutingRule[] }>("/api/v1/routing-rules", {}, token),
      apiRequest<{ teams: TeamOption[] }>("/api/v1/teams", {}, token),
      apiRequest<{ properties: PropertyOption[] }>("/api/v1/properties", {}, token),
      apiRequest<{ pages: OnCallPageItem[] }>("/api/v1/on-call/pages", {}, token),
    ]);

    if (rulesRes.success && rulesRes.data) {
      setRules(Array.isArray(rulesRes.data.rules) ? rulesRes.data.rules : []);
    } else setError(rulesRes.error || "Failed to load routing rules");

    if (teamsRes.success && teamsRes.data && Array.isArray(teamsRes.data.teams)) {
      setTeams(teamsRes.data.teams.filter((t) => t.isActive));
    }
    if (propsRes.success && propsRes.data && Array.isArray(propsRes.data.properties)) {
      setProperties(propsRes.data.properties);
    }
    if (pagesRes.success && pagesRes.data && Array.isArray(pagesRes.data.pages)) {
      setOnCallPages(pagesRes.data.pages);
    }
    setLoading(false);
  }, [token]);

  useEffect(() => {
    void Promise.resolve().then(loadAll);
  }, [loadAll]);

  const handleCreateRule = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim() || !condValue.trim()) return;
    if (!assignTeamId && !overridePriority) {
      setError("Select a target team and/or priority override for the routing action.");
      return;
    }

    setSaving(true);
    setError("");
    setNotice("");

    const actions: RoutingRule["actions"] = {};
    if (assignTeamId) {
      actions.assignToTeamId = assignTeamId;
      actions.assignmentStrategy = strategy;
    }
    if (overridePriority) {
      actions.priority = overridePriority;
    }

    const res = await apiRequest(
      "/api/v1/routing-rules",
      {
        method: "POST",
        body: JSON.stringify({
          name: name.trim(),
          priority: rulePriority,
          enabled: true,
          conditions: {
            all: [{ field: condField, operator: condOperator, value: condValue.trim() }],
          },
          actions,
          stopProcessing: true,
        }),
      },
      token
    );

    if (res.success) {
      setNotice("Routing rule saved.");
      setName("");
      setCondValue("");
      await loadAll();
    } else {
      setError(res.error || "Could not create routing rule");
    }
    setSaving(false);
  };

  const handleToggleRule = async (rule: RoutingRule) => {
    setSaving(true);
    setError("");
    const res = await apiRequest(
      `/api/v1/routing-rules/${rule.id}`,
      { method: "PUT", body: JSON.stringify({ enabled: !rule.enabled }) },
      token
    );
    if (res.success) await loadAll();
    else setError(res.error || "Could not update routing rule");
    setSaving(false);
  };

  const handleDeleteRule = async (ruleId: string) => {
    setSaving(true);
    setError("");
    const res = await apiRequest(`/api/v1/routing-rules/${ruleId}`, { method: "DELETE" }, token);
    if (res.success) {
      setNotice("Routing rule deleted.");
      await loadAll();
    } else {
      setError(res.error || "Could not delete routing rule");
    }
    setSaving(false);
  };

  const handleDryRun = async (e: React.FormEvent) => {
    e.preventDefault();
    setDryRunning(true);
    setError("");
    const res = await apiRequest<DryRunResult>(
      "/api/v1/routing-rules/dry-run",
      {
        method: "POST",
        body: JSON.stringify({
          category: dryCategory.trim() || "General",
          priority: dryPriority,
          ...(dryPropertyId ? { propertyId: dryPropertyId } : {}),
        }),
      },
      token
    );

    if (res.success && res.data) {
      setDryResult(res.data);
    } else {
      setError(res.error || "Dry-run evaluation failed");
    }
    setDryRunning(false);
  };

  return (
    <section className="business-calendar-page" id="routing-rules">
      <header className="calendar-page-heading">
        <div>
          <span className="eyebrow">AUTOMATION &amp; PAGING</span>
          <h2>JSON Routing Rules, Dry-Run Tester &amp; On-Call Pages</h2>
          <p>Configure ordered JSON ticket routing rules, test them safely without mutating tickets, and review CR-2 quiet-hours (22:00–07:00) urgent pages.</p>
        </div>
      </header>

      {error && <div className="alert alert-error" role="alert">{error}</div>}
      {notice && <div className="alert alert-success" role="status">{notice}</div>}

      <div className="calendar-columns">
        {isAdmin && (
          <section className="calendar-panel">
            <div className="calendar-panel-heading">
              <div>
                <h3>Create Routing Rule (FR-2.04)</h3>
                <p>Evaluated in ascending priority order when new tickets are submitted.</p>
              </div>
            </div>
            <form className="calendar-inline-form" onSubmit={handleCreateRule}>
              <label>
                Rule name
                <input value={name} onChange={(e) => setName(e.target.value)} required maxLength={120} placeholder="e.g. Plumbing Tower -> Team A" />
              </label>
              <label>
                Order priority
                <input type="number" min={1} max={1000} value={rulePriority} onChange={(e) => setRulePriority(Number(e.target.value) || 1)} />
              </label>
              <label>
                Condition field
                <select value={condField} onChange={(e) => setCondField(e.target.value as RoutingCondition["field"])}>
                  <option value="category">category</option>
                  <option value="priority">priority</option>
                  <option value="propertyName">propertyName</option>
                  <option value="propertyId">propertyId</option>
                </select>
              </label>
              <label>
                Operator
                <select value={condOperator} onChange={(e) => setCondOperator(e.target.value as RoutingCondition["operator"])}>
                  <option value="equals">equals</option>
                  <option value="contains">contains</option>
                  <option value="not_equals">not_equals</option>
                </select>
              </label>
              <label>
                Match value
                <input value={condValue} onChange={(e) => setCondValue(e.target.value)} required placeholder="Plumbing" />
              </label>
              <label>
                Assign team
                <select value={assignTeamId} onChange={(e) => setAssignTeamId(e.target.value)}>
                  <option value="">(Optional) Keep unassigned</option>
                  {teams.map((t) => (
                    <option key={t.id} value={t.id}>{t.name}</option>
                  ))}
                </select>
              </label>
              {assignTeamId && (
                <label>
                  Team strategy
                  <select value={strategy} onChange={(e) => setStrategy(e.target.value as "ROUND_ROBIN" | "LEAST_LOADED")}>
                    <option value="ROUND_ROBIN">ROUND_ROBIN</option>
                    <option value="LEAST_LOADED">LEAST_LOADED</option>
                  </select>
                </label>
              )}
              <label>
                Set priority
                <select value={overridePriority} onChange={(e) => setOverridePriority(e.target.value as typeof overridePriority)}>
                  <option value="">(Optional) Keep ticket priority</option>
                  <option value="LOW">LOW</option>
                  <option value="MEDIUM">MEDIUM</option>
                  <option value="HIGH">HIGH</option>
                  <option value="URGENT">URGENT</option>
                </select>
              </label>
              <button className="btn-primary" disabled={saving}>
                {saving ? "Saving…" : "Add routing rule"}
              </button>
            </form>
          </section>
        )}

        <section className="calendar-panel">
          <div className="calendar-panel-heading">
            <div>
              <h3>Routing Dry-Run Tester (FR-2.05)</h3>
              <p>Preview which rule matches a sample ticket without creating or modifying any ticket.</p>
            </div>
          </div>
          <form className="calendar-inline-form" onSubmit={handleDryRun}>
            <label>
              Sample category
              <input value={dryCategory} onChange={(e) => setDryCategory(e.target.value)} placeholder="Plumbing" />
            </label>
            <label>
              Sample priority
              <select value={dryPriority} onChange={(e) => setDryPriority(e.target.value as typeof dryPriority)}>
                <option value="LOW">LOW</option>
                <option value="MEDIUM">MEDIUM</option>
                <option value="HIGH">HIGH</option>
                <option value="URGENT">URGENT</option>
              </select>
            </label>
            <label>
              Sample property
              <select value={dryPropertyId} onChange={(e) => setDryPropertyId(e.target.value)}>
                <option value="">Any property</option>
                {properties.map((p) => (
                  <option key={p.id} value={p.id}>{p.name}</option>
                ))}
              </select>
            </label>
            <button type="submit" className="btn-secondary" disabled={dryRunning}>
              {dryRunning ? "Testing…" : "Run Dry-Run"}
            </button>
          </form>

          {dryResult && (
            <div className={`alert ${dryResult.matched ? "alert-success" : "alert-info"}`} role="status">
              {dryResult.matched && dryResult.matchedRule ? (
                <div>
                  <strong>Matched Rule:</strong> {dryResult.matchedRule.name} (priority #{dryResult.matchedRule.priority})
                  <br />
                  <small>
                    Evaluated {dryResult.evaluatedCount} rule(s) · Target Team:{" "}
                    <strong>{dryResult.resolvedTeam?.name || "None"}</strong>
                    {dryResult.matchedRule.actions.assignmentStrategy
                      ? ` (${dryResult.matchedRule.actions.assignmentStrategy})`
                      : ""}
                    {dryResult.matchedRule.actions.priority
                      ? ` · Priority → ${dryResult.matchedRule.actions.priority}`
                      : ""}
                  </small>
                </div>
              ) : (
                <span>No routing rule matched ({dryResult.evaluatedCount} evaluated). Default ticket queue applies.</span>
              )}
            </div>
          )}
        </section>
      </div>

      <section className="calendar-panel" style={{ marginTop: "16px" }}>
        <div className="calendar-panel-heading">
          <div>
            <h3>Configured Rules ({rules.length})</h3>
            <p>Active rules execute in priority order.</p>
          </div>
        </div>
        {loading ? (
          <p className="calendar-loading">Loading routing rules…</p>
        ) : rules.length === 0 ? (
          <p className="calendar-empty">No JSON routing rules configured yet.</p>
        ) : (
          <ul className="calendar-record-list">
            {rules.map((rule) => (
              <li key={rule.id}>
                <span>
                  <b>#{rule.priority} · {rule.name}</b> {!rule.enabled && <small>(Disabled)</small>}
                  <small style={{ display: "block" }}>
                    IF {(rule.conditions?.all || []).map((c) => `${c.field} ${c.operator} "${c.value}"`).join(" AND ")}
                    {" → "}
                    {rule.actions?.assignToTeamId ? `Team (${rule.actions.assignmentStrategy || "ROUND_ROBIN"})` : ""}
                    {rule.actions?.priority ? ` Priority=${rule.actions.priority}` : ""}
                  </small>
                </span>
                {isAdmin && (
                  <div style={{ display: "flex", gap: "8px" }}>
                    <button type="button" disabled={saving} onClick={() => void handleToggleRule(rule)}>
                      {rule.enabled ? "Disable" : "Enable"}
                    </button>
                    <button type="button" disabled={saving} onClick={() => void handleDeleteRule(rule.id)}>
                      Delete
                    </button>
                  </div>
                )}
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="calendar-panel" style={{ marginTop: "16px" }}>
        <div className="calendar-panel-heading">
          <div>
            <h3>CR-2 Urgent Night Paging Log (22:00–07:00)</h3>
            <p>Urgent tickets raised during quiet hours page the on-call technician with idempotency protection.</p>
          </div>
        </div>
        {onCallPages.length === 0 ? (
          <p className="calendar-empty">No quiet-hours urgent pages triggered yet.</p>
        ) : (
          <ul className="calendar-record-list">
            {onCallPages.map((page) => (
              <li key={page.id}>
                <span>
                  <b>{page.ticket?.title || page.ticketId}</b> · <small>{page.status}</small>
                  <small style={{ display: "block" }}>
                    On-call: {page.technician ? `${page.technician.name} (${page.technician.email})` : "Unassigned"} ·{" "}
                    {new Date(page.triggeredAt).toLocaleString()} ({page.windowTimezone})
                  </small>
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>
    </section>
  );
}
