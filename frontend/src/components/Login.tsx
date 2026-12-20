
import React, { useState } from "react";
import type { User, HealthStatus } from "../api";
import { apiRequest, getErrorMessage } from "../api";

interface LoginProps {
  health: HealthStatus;
  onLoginSuccess: (token: string, user: User) => void;
}

type AuthView = "signin" | "signup";

const TEST_ACCOUNTS = [
  { role: "ORG_ADMIN", label: "Org Admin", email: "admin@acme.com", org: "Acme" },
  { role: "STAFF", label: "Staff (Manager)", email: "manager@acme.com", org: "Acme" },
  { role: "TECHNICIAN", label: "Technician", email: "tech@acme.com", org: "Acme" },
  { role: "RESIDENT", label: "Resident", email: "resident@acme.com", org: "Acme" },
  { role: "ORG_ADMIN", label: "Org B Admin", email: "admin@apex.com", org: "Apex" },
] as const;

function invitationTokenFromLocation() {
  const queryToken = new URLSearchParams(window.location.search).get("invitationToken");
  const fragment = window.location.hash;
  const fragmentToken = fragment.startsWith("#invite?")
    ? new URLSearchParams(fragment.slice(fragment.indexOf("?") + 1)).get("token")
    : null;

  return fragmentToken || queryToken || "";
}

export const Login: React.FC<LoginProps> = ({ health, onLoginSuccess }) => {
  const [view, setView] = useState<AuthView>(() =>
    invitationTokenFromLocation() ? "signup" : "signin"
  );
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [invitationToken, setInvitationToken] = useState(invitationTokenFromLocation);
  const [showPassword, setShowPassword] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  const showTestLogins =
    import.meta.env.DEV || import.meta.env.VITE_ENABLE_TEST_LOGINS === "true";

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    setError(null);
    setSuccess(null);

    if (view === "signup" && password !== confirmPassword) {
      setError("Passwords do not match.");
      return;
    }

    setLoading(true);

    try {
      if (view === "signup") {
        const response = await apiRequest<{ userId: string }>(
          "/api/v1/auth/register",
          {
            method: "POST",
            body: JSON.stringify({
              invitationToken: invitationToken.trim(),
              name,
              email: email.trim(),
              password,
              confirmPassword,
            }),
          }
        );

        if (!response.success || !response.data) {
          setError(response.error || "Registration could not be completed.");
          return;
        }

        setPassword("");
        setConfirmPassword("");
        setInvitationToken("");
        setView("signin");
        window.history.replaceState(null, "", window.location.pathname);
        setSuccess("Your account is ready. Sign in to continue.");
      } else {
        const response = await apiRequest<{ token: string; user: User }>(
          "/api/v1/auth/login",
          {
            method: "POST",
            body: JSON.stringify({
              email: email.trim(),
              password,
            }),
          }
        );

        if (response.success && response.data) {
          onLoginSuccess(response.data.token, response.data.user);
        } else {
          setError(response.error || "Sign in failed.");
        }
      }
    } catch (err: unknown) {
      setError(getErrorMessage(err, "An unexpected error occurred"));
    } finally {
      setLoading(false);
    }
  };

  const handleQuickFill = (demoEmail: string) => {
    setEmail(demoEmail);
    setPassword("Password123!");
    setError(null);
  };

  const switchView = (nextView: AuthView) => {
    setView(nextView);
    setError(null);
    setSuccess(null);
  };

  return (
    <div
      className="login-container"
      onPointerMove={(event) => {
        const bounds = event.currentTarget.getBoundingClientRect();
        event.currentTarget.style.setProperty("--pointer-x", `${event.clientX - bounds.left}px`);
        event.currentTarget.style.setProperty("--pointer-y", `${event.clientY - bounds.top}px`);
        event.currentTarget.style.setProperty(
          "--parallax-x",
          `${((event.clientX - bounds.left) / bounds.width - 0.5) * 5}deg`
        );
        event.currentTarget.style.setProperty(
          "--parallax-y",
          `${((event.clientY - bounds.top) / bounds.height - 0.5) * -3}deg`
        );
      }}
    >
      <section className="login-story" aria-label="DeskOps platform overview">
        <div className="login-brand-lockup">
          <span className="brand-logo">D</span>
          <span className="login-brand-name brand-title">
            DeskOps<span className="login-brand-period">.</span>
          </span>
        </div>

        <div className="login-story-copy">
          <span className="eyebrow"><i /> OPERATIONS, IN SYNC</span>
          <h1>One Platform.<br /><span>Complete Operational Control.</span></h1>
          <p>Bring every request, technician and property into one clear operational picture.</p>
        </div>

        <div className="ops-visual" aria-hidden="true">
          <div className="ops-orbit orbit-one" />
          <div className="ops-orbit orbit-two" />
          <div className="ops-core"><span className="core-glyph">D</span><i /><i /><i /></div>
          <div className="ops-node node-ticket">
            <span className="node-icon">▤</span>
            <span><b>Service request</b><small>Tracked from intake to close</small></span>
            <em>LIVE</em>
          </div>
          <div className="ops-node node-team">
            <span className="node-avatar">FM</span>
            <span><b>Field operations</b><small>Teams · Sites · Assets</small></span>
          </div>
          <div className="ops-node node-status">
            <span className="node-pulse" />
            <span><b>Systems connected</b><small>Workspace is in sync</small></span>
          </div>
          <span className="ops-spark spark-one" />
          <span className="ops-spark spark-two" />
        </div>

        <div className="login-story-foot">
          <span>BUILT FOR THE WORK THAT KEEPS BUSINESS MOVING</span>
          <span>DESKOPS</span>
        </div>
      </section>

      <section className="login-form-side" aria-label={view === "signin" ? "Sign in" : "Sign up"}>
        <div className="login-card">
          <nav className="auth-view-switch" aria-label="Account access">
            <button
              type="button"
              className={view === "signin" ? "selected" : ""}
              aria-current={view === "signin" ? "page" : undefined}
              onClick={() => switchView("signin")}
            >
              Sign In
            </button>
            <button
              type="button"
              className={view === "signup" ? "selected" : ""}
              aria-current={view === "signup" ? "page" : undefined}
              onClick={() => switchView("signup")}
            >
              Sign Up
            </button>
          </nav>

          <div className="login-header">
            <span className="login-badge">
              {view === "signin" ? "WELCOME BACK" : "INVITED TO DESKOPS"}
            </span>
            <h2>{view === "signin" ? "Sign in to your workspace" : "Create your account"}</h2>
            <p>
              {view === "signin"
                ? "Enter your details to continue to DeskOps."
                : "Use the invitation token from your organisation administrator."}
            </p>
          </div>

          {error && <div className="alert alert-error" role="alert" aria-live="polite">{error}</div>}
          {success && <div className="alert alert-success" role="status" aria-live="polite">{success}</div>}

          <form onSubmit={handleSubmit} className="login-form">
            {view === "signup" && (
              <>
                <div className="form-group">
                  <label htmlFor="full-name">Full Name</label>
                  <input
                    id="full-name"
                    type="text"
                    autoComplete="name"
                    value={name}
                    onChange={(event) => setName(event.target.value)}
                    minLength={2}
                    maxLength={100}
                    required
                    disabled={loading}
                  />
                </div>

                <div className="form-group">
                  <label htmlFor="invitation-token">Invitation Token</label>
                  <input
                    id="invitation-token"
                    type="text"
                    autoComplete="one-time-code"
                    value={invitationToken}
                    onChange={(event) => setInvitationToken(event.target.value)}
                    minLength={32}
                    required
                    disabled={loading}
                  />
                </div>
              </>
            )}

            <div className="form-group">
              <label htmlFor="email">Email Address</label>
              <input
                id="email"
                type="email"
                autoComplete="email"
                value={email}
                onChange={(event) => setEmail(event.target.value)}
                placeholder="name@company.com"
                required
                disabled={loading}
              />
            </div>

            <div className="form-group">
              <label htmlFor="password">Password</label>
              <div className="password-field">
                <input
                  id="password"
                  type={showPassword ? "text" : "password"}
                  autoComplete={view === "signin" ? "current-password" : "new-password"}
                  value={password}
                  onChange={(event) => setPassword(event.target.value)}
                  minLength={view === "signup" ? 12 : undefined}
                  placeholder={view === "signin" ? "Enter your password" : "At least 12 characters"}
                  required
                  disabled={loading}
                />
                <button
                  className="password-toggle"
                  type="button"
                  onClick={() => setShowPassword((visible) => !visible)}
                  aria-label={showPassword ? "Hide password" : "Show password"}
                  aria-pressed={showPassword}
                >
                  {showPassword ? "Hide" : "Show"}
                </button>
              </div>
              {view === "signup" && (
                <small className="form-hint">Use uppercase, lowercase, a number and a symbol.</small>
              )}
            </div>

            {view === "signup" && (
              <div className="form-group">
                <label htmlFor="confirm-password">Confirm Password</label>
                <input
                  id="confirm-password"
                  type={showPassword ? "text" : "password"}
                  autoComplete="new-password"
                  value={confirmPassword}
                  onChange={(event) => setConfirmPassword(event.target.value)}
                  minLength={12}
                  required
                  disabled={loading}
                />
              </div>
            )}

            <button type="submit" className="btn-primary" disabled={loading}>
              {loading ? (
                <><span className="button-spinner" /> {view === "signin" ? "Signing in..." : "Creating account..."}</>
              ) : (
                <>{view === "signin" ? "Sign In" : "Create Account"} <span aria-hidden="true">→</span></>
              )}
            </button>
          </form>

          {showTestLogins && view === "signin" && (
            <details className="demo-accounts-box">
              <summary className="demo-title">Test logins by role</summary>
              <div className="demo-buttons">
                {TEST_ACCOUNTS.map((account) => (
                  <button
                    key={account.email}
                    type="button"
                    className="btn-demo"
                    data-testid={`test-login-${account.email}`}
                    onClick={() => handleQuickFill(account.email)}
                  >
                    <strong>{account.label}:</strong> {account.email} ({account.org})
                  </button>
                ))}
              </div>
              <small className="demo-hint">
                Seeded test password: <code>Password123!</code>
              </small>
            </details>
          )}

          <div className="login-footer">
            <span className={`status-dot ${health.api ? "online" : "offline"}`} />
            <span>Backend Status: {health.message}</span>
          </div>
        </div>

        <p className="login-legal">Secure access for your organisation · DeskOps</p>
      </section>
    </div>
  );
};
