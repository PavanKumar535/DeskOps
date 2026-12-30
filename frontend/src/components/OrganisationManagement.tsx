import React, { useCallback, useEffect, useMemo, useState } from "react";
import {
  getErrorMessage,
  getOrganisation,
  updateOrganisation,
  type OrganisationProfile,
  type UpdateOrganisationPayload,
} from "../api";

interface OrganisationManagementProps {
  token: string;
  userRole: string;
  onOrganisationUpdated?: (organisation: { id: string; name: string }) => void;
}

const COMMON_TIMEZONES = [
  "UTC",
  "America/New_York",
  "America/Chicago",
  "America/Denver",
  "America/Los_Angeles",
  "Europe/London",
  "Europe/Berlin",
  "Europe/Paris",
  "Asia/Dubai",
  "Asia/Kolkata",
  "Asia/Singapore",
  "Asia/Tokyo",
  "Australia/Sydney",
];

function formatDateTime(value: string): string {
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) return "—";
  return parsed.toLocaleString(undefined, {
    year: "numeric",
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function getInitials(name: string): string {
  const words = name.trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return "OR";
  if (words.length === 1) return words[0].slice(0, 2).toUpperCase();
  return `${words[0][0]}${words[1][0]}`.toUpperCase();
}

function withDefaultCounts(organisation: OrganisationProfile): OrganisationProfile {
  const counts = organisation.counts;
  return {
    ...organisation,
    counts: {
      users: counts?.users ?? 0,
      properties: counts?.properties ?? 0,
      units: counts?.units ?? 0,
      tickets: counts?.tickets ?? 0,
      teams: counts?.teams ?? 0,
    },
  };
}

function isValidHttpUrl(value: string): boolean {
  try {
    const parsed = new URL(value);
    return parsed.protocol === "http:" || parsed.protocol === "https:";
  } catch {
    return false;
  }
}

export const OrganisationManagement: React.FC<OrganisationManagementProps> = ({
  token,
  userRole,
  onOrganisationUpdated,
}) => {
  const isOrgAdmin = userRole === "ORG_ADMIN";

  const [organisation, setOrganisation] = useState<OrganisationProfile | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [editing, setEditing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [saveSuccess, setSaveSuccess] = useState<string | null>(null);
  const [copiedKey, setCopiedKey] = useState<"id" | "code" | null>(null);

  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [contactEmail, setContactEmail] = useState("");
  const [contactPhone, setContactPhone] = useState("");
  const [address, setAddress] = useState("");
  const [website, setWebsite] = useState("");
  const [timezone, setTimezone] = useState("UTC");

  const syncFormFromOrganisation = useCallback((org: OrganisationProfile) => {
    setName(org.name);
    setDescription(org.description ?? "");
    setContactEmail(org.contactEmail ?? "");
    setContactPhone(org.contactPhone ?? "");
    setAddress(org.address ?? "");
    setWebsite(org.website ?? "");
    setTimezone(org.timezone || "UTC");
  }, []);

  const fetchOrganisation = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const res = await getOrganisation(token);
      if (res.success && res.data?.organisation) {
        const profile = withDefaultCounts(res.data.organisation);
        setOrganisation(profile);
        syncFormFromOrganisation(profile);
      } else {
        setLoadError(res.error || "Unable to load organisation profile.");
      }
    } catch (err: unknown) {
      setLoadError(getErrorMessage(err, "Unable to load organisation profile."));
    } finally {
      setLoading(false);
    }
  }, [syncFormFromOrganisation, token]);

  useEffect(() => {
    let cancelled = false;

    const loadInitialOrganisation = async () => {
      try {
        const res = await getOrganisation(token);
        if (cancelled) return;
        if (res.success && res.data?.organisation) {
          const profile = withDefaultCounts(res.data.organisation);
          setOrganisation(profile);
          syncFormFromOrganisation(profile);
          setLoadError(null);
        } else {
          setLoadError(res.error || "Unable to load organisation profile.");
        }
      } catch (err: unknown) {
        if (!cancelled) {
          setLoadError(getErrorMessage(err, "Unable to load organisation profile."));
        }
      } finally {
        if (!cancelled) {
          setLoading(false);
        }
      }
    };

    void loadInitialOrganisation();

    return () => {
      cancelled = true;
    };
  }, [syncFormFromOrganisation, token]);

  const timezoneOptions = useMemo(() => {
    const current = organisation?.timezone;
    if (current && !COMMON_TIMEZONES.includes(current)) {
      return [current, ...COMMON_TIMEZONES];
    }
    return COMMON_TIMEZONES;
  }, [organisation?.timezone]);

  const handleCopy = async (key: "id" | "code", value: string) => {
    try {
      await navigator.clipboard.writeText(value);
      setCopiedKey(key);
      window.setTimeout(() => {
        setCopiedKey((prev) => (prev === key ? null : prev));
      }, 2000);
    } catch {
      setSaveError("Clipboard access was blocked by the browser.");
    }
  };

  const handleOpenEdit = () => {
    if (!organisation || !isOrgAdmin) return;
    syncFormFromOrganisation(organisation);
    setSaveError(null);
    setSaveSuccess(null);
    setEditing(true);
  };

  const handleCancelEdit = () => {
    if (organisation) {
      syncFormFromOrganisation(organisation);
    }
    setSaveError(null);
    setEditing(false);
  };

  const validateForm = (): string | null => {
    const trimmedName = name.trim();
    if (trimmedName.length < 2 || trimmedName.length > 120) {
      return "Organisation name must be between 2 and 120 characters.";
    }
    if (description.trim().length > 1000) {
      return "Description cannot exceed 1000 characters.";
    }
    const trimmedEmail = contactEmail.trim();
    if (trimmedEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmedEmail)) {
      return "Please provide a valid primary contact email address.";
    }
    const trimmedPhone = contactPhone.trim();
    if (
      trimmedPhone &&
      (!/^[+]?[\d\s().-]{7,30}$/.test(trimmedPhone) ||
        trimmedPhone.replace(/\D/g, "").length < 7)
    ) {
      return "Contact phone must be a valid phone number (7-30 characters).";
    }
    if (address.trim().length > 300) {
      return "Address cannot exceed 300 characters.";
    }
    const trimmedWebsite = website.trim();
    if (trimmedWebsite && !isValidHttpUrl(trimmedWebsite)) {
      return "Website must be a valid http:// or https:// URL.";
    }
    if (!timezone.trim()) {
      return "Operational timezone is required.";
    }
    return null;
  };

  const handleSave = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!isOrgAdmin) return;

    const validationError = validateForm();
    if (validationError) {
      setSaveError(validationError);
      return;
    }

    setSaving(true);
    setSaveError(null);
    setSaveSuccess(null);

    const payload: UpdateOrganisationPayload = {
      name: name.trim(),
      description: description.trim() ? description.trim() : null,
      contactEmail: contactEmail.trim() ? contactEmail.trim().toLowerCase() : null,
      contactPhone: contactPhone.trim() ? contactPhone.trim() : null,
      address: address.trim() ? address.trim() : null,
      website: website.trim() ? website.trim() : null,
      timezone: timezone.trim(),
    };

    try {
      const res = await updateOrganisation(token, payload);
      if (res.success && res.data?.organisation) {
        const updated = withDefaultCounts(res.data.organisation);
        setOrganisation(updated);
        syncFormFromOrganisation(updated);
        setEditing(false);
        setSaveSuccess("Organisation profile updated and saved.");
        onOrganisationUpdated?.({ id: updated.id, name: updated.name });
      } else {
        setSaveError(res.error || "Unable to update organisation profile.");
      }
    } catch (err: unknown) {
      setSaveError(getErrorMessage(err, "Unable to update organisation profile."));
    } finally {
      setSaving(false);
    }
  };

  return (
    <section
      className="org-enterprise-card"
      aria-labelledby="organisation-profile-heading"
    >
      <header className="org-header-band">
        <div className="org-identity-block">
          <div className="org-emblem" aria-hidden="true">
            {organisation ? getInitials(organisation.name) : "OR"}
          </div>
          <div className="org-identity-copy">
            <div className="org-eyebrow-row">
              <span className="eyebrow">ORGANISATION PROFILE</span>
              <span className="org-status-pill">Active Workspace</span>
              {!isOrgAdmin && (
                <span className="org-access-pill">Read-only access</span>
              )}
            </div>
            <h2 id="organisation-profile-heading">
              {organisation ? organisation.name : "Organisation Details"}
            </h2>
            <p className="org-subtitle">
              {organisation?.description ||
                "Central corporate identity, verified identifiers, and operational footprint."}
            </p>
          </div>
        </div>

        <div className="org-header-actions">
          {!loading && organisation && isOrgAdmin && !editing && (
            <button
              type="button"
              className="btn-org-primary"
              onClick={handleOpenEdit}
            >
              Edit Profile
            </button>
          )}
          <button
            type="button"
            className="btn-refresh"
            onClick={() => void fetchOrganisation()}
            disabled={loading || saving}
          >
            {loading ? "Loading…" : "Refresh"}
          </button>
        </div>
      </header>

      {loadError && (
        <div className="alert alert-error org-feedback" role="alert">
          <span>{loadError}</span>
          <button
            type="button"
            className="btn-secondary"
            onClick={() => void fetchOrganisation()}
          >
            Retry
          </button>
        </div>
      )}

      {saveError && (
        <div className="alert alert-error org-feedback" role="alert">
          {saveError}
        </div>
      )}

      {saveSuccess && (
        <div className="alert alert-success org-feedback" role="status">
          {saveSuccess}
        </div>
      )}

      {loading && !organisation ? (
        <div className="org-loading-state" role="status" aria-live="polite">
          <div className="spinner" />
          <p>Loading organisation profile and operational telemetry…</p>
        </div>
      ) : organisation ? (
        <>
          <div className="org-identifiers-bar" aria-label="Organisation identifiers">
            <div className="org-identifier-chip">
              <span className="org-chip-label">UNIQUE ORGANISATION CODE</span>
              <div className="org-chip-value-row">
                <code data-testid="organisation-code">{organisation.code}</code>
                <button
                  type="button"
                  className="org-copy-btn"
                  onClick={() => void handleCopy("code", organisation.code)}
                  aria-label="Copy organisation code"
                >
                  {copiedKey === "code" ? "Copied" : "Copy"}
                </button>
              </div>
            </div>

            <div className="org-identifier-chip">
              <span className="org-chip-label">ORGANISATION UUID</span>
              <div className="org-chip-value-row">
                <code data-testid="organisation-id">{organisation.id}</code>
                <button
                  type="button"
                  className="org-copy-btn"
                  onClick={() => void handleCopy("id", organisation.id)}
                  aria-label="Copy organisation UUID"
                >
                  {copiedKey === "id" ? "Copied" : "Copy"}
                </button>
              </div>
            </div>
          </div>

          <div className="org-footprint-grid" aria-label="Linked organisation records">
            <article className="org-kpi-tile">
              <span>Users</span>
              <strong data-testid="org-count-users">{organisation.counts.users}</strong>
              <small>Active accounts</small>
            </article>
            <article className="org-kpi-tile">
              <span>Properties</span>
              <strong data-testid="org-count-properties">{organisation.counts.properties}</strong>
              <small>Managed sites</small>
            </article>
            <article className="org-kpi-tile">
              <span>Units</span>
              <strong data-testid="org-count-units">{organisation.counts.units}</strong>
              <small>Registered units</small>
            </article>
            <article className="org-kpi-tile">
              <span>Tickets</span>
              <strong data-testid="org-count-tickets">{organisation.counts.tickets}</strong>
              <small>Service records</small>
            </article>
            <article className="org-kpi-tile">
              <span>Teams</span>
              <strong data-testid="org-count-teams">{organisation.counts.teams}</strong>
              <small>Dispatch groups</small>
            </article>
          </div>

          {editing && isOrgAdmin ? (
            <form className="org-edit-form" onSubmit={handleSave} noValidate>
              <div className="org-edit-header">
                <div>
                  <span className="eyebrow">ADMINISTRATOR SETTINGS</span>
                  <h3>Update Organisation Profile</h3>
                </div>
                <span className="org-immutable-note">
                  Code <code>{organisation.code}</code> &amp; UUID are immutable
                </span>
              </div>

              <div className="org-form-grid">
                <div className="form-group">
                  <label htmlFor="org-name-input">Organisation Name</label>
                  <input
                    id="org-name-input"
                    type="text"
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    minLength={2}
                    maxLength={120}
                    required
                    disabled={saving}
                  />
                </div>

                <div className="form-group">
                  <label htmlFor="org-timezone-input">Operational Timezone</label>
                  <select
                    id="org-timezone-input"
                    value={timezone}
                    onChange={(e) => setTimezone(e.target.value)}
                    disabled={saving}
                  >
                    {timezoneOptions.map((tz) => (
                      <option key={tz} value={tz}>
                        {tz}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="form-group">
                  <label htmlFor="org-email-input">Contact Email</label>
                  <input
                    id="org-email-input"
                    type="email"
                    value={contactEmail}
                    onChange={(e) => setContactEmail(e.target.value)}
                    placeholder="operations@company.com"
                    maxLength={255}
                    disabled={saving}
                  />
                </div>

                <div className="form-group">
                  <label htmlFor="org-phone-input">Contact Phone</label>
                  <input
                    id="org-phone-input"
                    type="tel"
                    value={contactPhone}
                    onChange={(e) => setContactPhone(e.target.value)}
                    placeholder="+1 (415) 555-0140"
                    maxLength={30}
                    disabled={saving}
                  />
                </div>

                <div className="form-group">
                  <label htmlFor="org-website-input">Website</label>
                  <input
                    id="org-website-input"
                    type="url"
                    value={website}
                    onChange={(e) => setWebsite(e.target.value)}
                    placeholder="https://company.com"
                    maxLength={255}
                    disabled={saving}
                  />
                </div>

                <div className="form-group">
                  <label htmlFor="org-address-input">Headquarters Address</label>
                  <input
                    id="org-address-input"
                    type="text"
                    value={address}
                    onChange={(e) => setAddress(e.target.value)}
                    placeholder="100 Corporate Blvd, Suite 400"
                    maxLength={300}
                    disabled={saving}
                  />
                </div>

                <div className="form-group org-form-full">
                  <label htmlFor="org-description-input">Organisation Description</label>
                  <textarea
                    id="org-description-input"
                    rows={3}
                    value={description}
                    onChange={(e) => setDescription(e.target.value)}
                    placeholder="Brief operational overview for your facilities organisation"
                    maxLength={1000}
                    disabled={saving}
                  />
                </div>
              </div>

              <div className="org-form-actions">
                <button
                  type="button"
                  className="btn-cancel"
                  onClick={handleCancelEdit}
                  disabled={saving}
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="btn-org-primary"
                  disabled={saving}
                >
                  {saving ? "Saving Changes…" : "Save Changes"}
                </button>
              </div>
            </form>
          ) : (
            <dl className="org-profile-grid">
              <div className="org-profile-item">
                <dt>Primary Contact Email</dt>
                <dd data-testid="org-contact-email">
                  {organisation.contactEmail ? (
                    <a href={`mailto:${organisation.contactEmail}`}>
                      {organisation.contactEmail}
                    </a>
                  ) : (
                    <span className="org-muted">Not specified</span>
                  )}
                </dd>
              </div>

              <div className="org-profile-item">
                <dt>Contact Phone</dt>
                <dd data-testid="org-contact-phone">
                  {organisation.contactPhone || (
                    <span className="org-muted">Not specified</span>
                  )}
                </dd>
              </div>

              <div className="org-profile-item">
                <dt>Headquarters Address</dt>
                <dd data-testid="org-address">
                  {organisation.address || (
                    <span className="org-muted">Not specified</span>
                  )}
                </dd>
              </div>

              <div className="org-profile-item">
                <dt>Website</dt>
                <dd data-testid="org-website">
                  {organisation.website ? (
                    <a
                      href={organisation.website}
                      target="_blank"
                      rel="noopener noreferrer"
                    >
                      {organisation.website}
                    </a>
                  ) : (
                    <span className="org-muted">Not specified</span>
                  )}
                </dd>
              </div>

              <div className="org-profile-item">
                <dt>Operational Timezone</dt>
                <dd data-testid="org-timezone">{organisation.timezone}</dd>
              </div>

              <div className="org-profile-item">
                <dt>Provisioned On</dt>
                <dd data-testid="org-created-at">
                  {formatDateTime(organisation.createdAt)}
                </dd>
              </div>

              <div className="org-profile-item">
                <dt>Last Profile Update</dt>
                <dd data-testid="org-updated-at">
                  {formatDateTime(organisation.updatedAt)}
                </dd>
              </div>

              <div className="org-profile-item">
                <dt>Profile Summary</dt>
                <dd data-testid="org-description">
                  {organisation.description || (
                    <span className="org-muted">No description provided</span>
                  )}
                </dd>
              </div>
            </dl>
          )}
        </>
      ) : null}
    </section>
  );
};
