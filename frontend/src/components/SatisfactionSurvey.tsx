import { useEffect, useState } from "react";
import { apiRequest } from "../api";

interface PublicSurveyData {
  id: string;
  ticketId: string;
  ticketTitle: string;
  ticketStatus: string;
  alreadySubmitted: boolean;
  rating: number | null;
  comment: string | null;
  submittedAt: string | null;
  expiresAt: string;
}

export function SatisfactionSurvey({ token, onDone }: { token: string; onDone: () => void }) {
  const [survey, setSurvey] = useState<PublicSurveyData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [rating, setRating] = useState<number>(5);
  const [comment, setComment] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [submitted, setSubmitted] = useState(false);

  useEffect(() => {
    let active = true;
    const load = async () => {
      setLoading(true);
      setError("");
      const res = await apiRequest<{ survey: PublicSurveyData }>(
        `/api/v1/surveys/${encodeURIComponent(token)}`
      );
      if (!active) return;
      if (res.success && res.data?.survey) {
        setSurvey(res.data.survey);
        if (res.data.survey.alreadySubmitted) {
          setSubmitted(true);
        }
      } else {
        setError(res.error || "This satisfaction survey link is invalid or expired.");
      }
      setLoading(false);
    };
    void load();
    return () => {
      active = false;
    };
  }, [token]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    setError("");
    const res = await apiRequest<{ survey: { rating: number; comment: string | null } }>(
      `/api/v1/surveys/${encodeURIComponent(token)}`,
      {
        method: "POST",
        body: JSON.stringify({
          rating,
          ...(comment.trim() ? { comment: comment.trim() } : {}),
        }),
      }
    );

    if (res.success) {
      setSubmitted(true);
    } else {
      setError(res.error || "Unable to submit satisfaction survey.");
    }
    setSubmitting(false);
  };

  return (
    <div className="card" style={{ maxWidth: "560px", margin: "40px auto" }}>
      <div className="card-header">
        <span className="eyebrow">FR-2.07 SATISFACTION SURVEY</span>
        <h2>Rate Your Service Desk Experience</h2>
      </div>
      <div className="card-body">
        {loading ? (
          <div className="loading-state">
            <div className="spinner" />
            <p>Verifying survey link…</p>
          </div>
        ) : error && !survey ? (
          <div>
            <div className="alert alert-error" role="alert">{error}</div>
            <button type="button" className="btn-secondary" onClick={onDone}>
              Back to DeskOps
            </button>
          </div>
        ) : submitted ? (
          <div>
            <div className="alert alert-success" role="status">
              <strong>Thank you!</strong> Your rating ({survey?.rating ?? rating}/5) has been recorded for{" "}
              <strong>{survey?.ticketTitle}</strong>.
            </div>
            <button type="button" className="btn-primary" onClick={onDone}>
              Return to DeskOps
            </button>
          </div>
        ) : (
          <form onSubmit={handleSubmit}>
            <p>
              Ticket: <strong>{survey?.ticketTitle}</strong> (<code>#{survey?.ticketId.slice(0, 8)}</code>)
            </p>
            {error && <div className="alert alert-error" role="alert">{error}</div>}
            <div style={{ margin: "16px 0" }}>
              <label htmlFor="survey-rating">Rating (1 = Poor, 5 = Excellent)</label>
              <div id="survey-rating" style={{ display: "flex", gap: "8px", marginTop: "8px" }}>
                {[1, 2, 3, 4, 5].map((value) => (
                  <button
                    key={value}
                    type="button"
                    className={rating === value ? "btn-primary" : "btn-secondary"}
                    onClick={() => setRating(value)}
                  >
                    {value} ★
                  </button>
                ))}
              </div>
            </div>
            <div style={{ marginBottom: "16px" }}>
              <label htmlFor="survey-comment">Optional feedback</label>
              <textarea
                id="survey-comment"
                rows={3}
                maxLength={1000}
                value={comment}
                onChange={(e) => setComment(e.target.value)}
                placeholder="Share any comments about resolution speed or quality..."
                style={{ width: "100%", marginTop: "6px" }}
              />
            </div>
            <div className="header-actions">
              <button type="submit" className="btn-primary" disabled={submitting}>
                {submitting ? "Submitting…" : "Submit Feedback"}
              </button>
              <button type="button" className="btn-cancel" onClick={onDone}>
                Cancel
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}
