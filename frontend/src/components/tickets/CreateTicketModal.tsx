import React, { useState, useEffect } from "react";
import type { Property, Unit, Ticket } from "../../api";
import { apiRequest, getErrorMessage } from "../../api";

type TicketPriority = "LOW" | "MEDIUM" | "HIGH" | "URGENT";

interface CreateTicketModalProps {
  token: string;
  isResident: boolean;
  residentUnitId?: string | null;
  isOpen: boolean;
  onClose: () => void;
  onTicketCreated: (newTicket: Ticket) => void;
}

export const CreateTicketModal: React.FC<CreateTicketModalProps> = ({
  token,
  isResident,
  residentUnitId,
  isOpen,
  onClose,
  onTicketCreated,
}) => {
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [priority, setPriority] = useState<TicketPriority>("MEDIUM");
  const [category, setCategory] = useState("General");
  const [selectedPropertyId, setSelectedPropertyId] = useState("");
  const [selectedUnitId, setSelectedUnitId] = useState("");

  const [properties, setProperties] = useState<Property[]>([]);
  const [units, setUnits] = useState<Unit[]>([]);
  const [loadingMeta, setLoadingMeta] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!isOpen) return;

    let cancelled = false;

    const loadProperties = async () => {
      setLoadingMeta(true);

      try {
        const res = await apiRequest<{ properties: Property[] }>(
          "/api/v1/properties",
          {},
          token
        );

        if (cancelled) return;

        if (res.success && res.data?.properties) {
          setProperties(res.data.properties);

          if (isResident) {
            const residentProperty = residentUnitId
              ? res.data.properties.find((property) =>
                  property.units?.some((unit) => unit.id === residentUnitId)
                )
              : undefined;

            const residentUnit = residentProperty?.units?.find(
              (unit) => unit.id === residentUnitId
            );

            if (residentProperty && residentUnit) {
              setSelectedPropertyId(residentProperty.id);
              setSelectedUnitId(residentUnit.id);
              setUnits([residentUnit]);
              setError(null);
            } else {
              setSelectedPropertyId("");
              setSelectedUnitId("");
              setUnits([]);
              setError(
                "Your account does not have a unit assigned in this organisation. Contact your organisation administrator."
              );
            }
          } else if (res.data.properties.length > 0) {
            const firstProp = res.data.properties[0];

            setSelectedPropertyId(firstProp.id);
            setUnits(firstProp.units || []);

            if (firstProp.units && firstProp.units.length > 0) {
              setSelectedUnitId(firstProp.units[0].id);
            }

            setError(null);
          } else {
            setSelectedPropertyId("");
            setSelectedUnitId("");
            setUnits([]);
            setError("No properties found for this organisation.");
          }
        } else {
          setError(
            res.error || "Failed to load properties for this organisation."
          );
        }
      } catch (err: unknown) {
        if (!cancelled) {
          setError(getErrorMessage(err, "Failed to load properties"));
        }
      } finally {
        if (!cancelled) {
          setLoadingMeta(false);
        }
      }
    };

    void loadProperties();

    return () => {
      cancelled = true;
    };
  }, [isOpen, token, isResident, residentUnitId]);

  const handlePropertyChange = (propertyId: string) => {
    setSelectedPropertyId(propertyId);

    const foundProp = properties.find((p) => p.id === propertyId);
    const propUnits = foundProp?.units || [];

    setUnits(propUnits);
    setSelectedUnitId(propUnits.length > 0 ? propUnits[0].id : "");
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    if (title.trim().length < 3) {
      setError("Title must be at least 3 characters long.");
      return;
    }

    if (description.trim().length < 5) {
      setError("Description must be at least 5 characters long.");
      return;
    }

    if (!selectedPropertyId) {
      setError("Please select a valid property/store.");
      return;
    }

    if (!selectedUnitId) {
      setError("Please select a unit within the selected property.");
      return;
    }

    setSubmitting(true);

    try {
      const res = await apiRequest<{ ticket: Ticket }>(
        "/api/v1/tickets",
        {
          method: "POST",
          body: JSON.stringify({
            title: title.trim(),
            description: description.trim(),
            priority,
            category: category.trim() || "General",
            propertyId: selectedPropertyId,
            unitId: selectedUnitId,
          }),
        },
        token
      );

      if (res.success && res.data?.ticket) {
        onTicketCreated(res.data.ticket);
        onClose();
      } else {
        setError(res.error || "Failed to create ticket.");
      }
    } catch (err: unknown) {
      setError(
        getErrorMessage(err, "Network error while creating ticket.")
      );
    } finally {
      setSubmitting(false);
    }
  };

  if (!isOpen) return null;

  return (
    <div
      className="modal-overlay"
      onClick={() => !submitting && onClose()}
      onKeyDown={(event) => {
        if (event.key === "Escape" && !submitting) onClose();
      }}
    >
      <div
        className="modal-content"
        role="dialog"
        aria-modal="true"
        aria-labelledby="create-ticket-modal-title"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="modal-header">
          <h3 id="create-ticket-modal-title">Raise New Maintenance Ticket</h3>

          <button
            className="btn-close-modal"
            onClick={() => !submitting && onClose()}
            aria-label="Close modal"
            disabled={submitting}
          >
            &times;
          </button>
        </div>

        <form onSubmit={handleSubmit} className="ticket-form">
          <div className="modal-body">
            {error && <div className="alert alert-error">{error}</div>}

            {loadingMeta ? (
              <div className="loading-state">
                Loading property and unit choices...
              </div>
            ) : (
              <>
                <div className="form-group">
                  <label htmlFor="ticket-title">Title *</label>
                  <input
                    id="ticket-title"
                    type="text"
                    autoFocus
                    placeholder="e.g. Broken water pipe in 2nd floor restroom"
                    value={title}
                    onChange={(e) => setTitle(e.target.value)}
                    required
                    disabled={submitting}
                  />
                </div>

                <div className="form-group">
                  <label htmlFor="ticket-description">
                    Detailed Description *
                  </label>

                  <textarea
                    id="ticket-description"
                    rows={4}
                    placeholder="Describe the issue, exact location, and any safety concerns..."
                    value={description}
                    onChange={(e) => setDescription(e.target.value)}
                    required
                    disabled={submitting}
                  />
                </div>

                <div className="form-row">
                  <div className="form-group flex-1">
                    <label htmlFor="ticket-priority">Priority</label>

                    <select
                      id="ticket-priority"
                      value={priority}
                      onChange={(e) =>
                        setPriority(e.target.value as TicketPriority)
                      }
                      disabled={submitting}
                    >
                      <option value="LOW">Low</option>
                      <option value="MEDIUM">Medium</option>
                      <option value="HIGH">High</option>
                      <option value="URGENT">Urgent</option>
                    </select>
                  </div>

                  <div className="form-group flex-1">
                    <label htmlFor="ticket-category">Category</label>

                    <select
                      id="ticket-category"
                      value={category}
                      onChange={(e) => setCategory(e.target.value)}
                      disabled={submitting}
                    >
                      <option value="General">General</option>
                      <option value="Plumbing">Plumbing</option>
                      <option value="Electrical">Electrical</option>
                      <option value="HVAC">HVAC</option>
                      <option value="Security">Security</option>
                      <option value="Structural">Structural</option>
                    </select>
                  </div>
                </div>

                {isResident && selectedPropertyId && selectedUnitId && (
                  <div className="resident-unit-lock" aria-live="polite">
                    <span className="eyebrow">YOUR ASSIGNED LOCATION</span>

                    <strong>
                      {
                        properties.find(
                          (property) => property.id === selectedPropertyId
                        )?.name
                      }
                    </strong>

                    <span>
                      Unit{" "}
                      {
                        units.find((unit) => unit.id === selectedUnitId)
                          ?.unitNumber
                      }
                    </span>

                    <small>
                      Requests can only be raised for the unit assigned to
                      your account.
                    </small>
                  </div>
                )}

                {!isResident && (
                  <div className="form-row">
                    <div className="form-group flex-1">
                      <label htmlFor="ticket-property">
                        Property / Store *
                      </label>

                      <select
                        id="ticket-property"
                        value={selectedPropertyId}
                        onChange={(e) =>
                          handlePropertyChange(e.target.value)
                        }
                        required
                        disabled={submitting || properties.length === 0}
                      >
                        {properties.length === 0 && (
                          <option value="">No properties found</option>
                        )}

                        {properties.map((p) => (
                          <option key={p.id} value={p.id}>
                            {p.name}
                          </option>
                        ))}
                      </select>
                    </div>

                    <div className="form-group flex-1">
                      <label htmlFor="ticket-unit">Unit Number *</label>

                      <select
                        id="ticket-unit"
                        value={selectedUnitId}
                        onChange={(e) => setSelectedUnitId(e.target.value)}
                        required
                        disabled={submitting || units.length === 0}
                      >
                        {units.length === 0 && (
                          <option value="">No units available</option>
                        )}

                        {units.map((u) => (
                          <option key={u.id} value={u.id}>
                            Unit {u.unitNumber}
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>
                )}
              </>
            )}
          </div>

          <div className="modal-footer">
            <button
              type="button"
              className="btn-cancel"
              onClick={() => !submitting && onClose()}
              disabled={submitting}
            >
              Cancel
            </button>

            <button
              type="submit"
              className="btn-primary"
              disabled={
                submitting ||
                loadingMeta ||
                (isResident && (!residentUnitId || !selectedUnitId))
              }
            >
              {submitting ? "Submitting..." : "Create Ticket"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};