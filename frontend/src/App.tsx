import { useState, useEffect, useCallback, useRef } from "react";
import type { User, HealthStatus } from "./api";
import { checkHealth, apiRequest, setUnauthorizedHandler } from "./api";
import { Navbar } from "./components/Navbar";
import { Login } from "./components/Login";
import { Dashboard } from "./components/Dashboard";
import { ErrorBoundary } from "./components/ErrorBoundary";
import { SatisfactionSurvey } from "./components/SatisfactionSurvey";
import "./App.css";
import "./premium.css";

function getSurveyTokenFromHash(): string | null {
  const hash = window.location.hash || "";
  if (!hash.startsWith("#survey")) return null;
  const queryIndex = hash.indexOf("?");
  if (queryIndex === -1) return null;
  const params = new URLSearchParams(hash.slice(queryIndex + 1));
  const token = params.get("token")?.trim();
  return token || null;
}

function App() {
  const [surveyToken, setSurveyToken] = useState<string | null>(() => getSurveyTokenFromHash());
  const [theme, setTheme] = useState<"light" | "dark">(() => localStorage.getItem("deskops_theme") === "light" ? "light" : "dark");
  const [token, setToken] = useState<string | null>(() =>
    localStorage.getItem("deskops_token")
  );
  const [user, setUser] = useState<User | null>(null);
  const [loading, setLoading] = useState<boolean>(() =>
    Boolean(localStorage.getItem("deskops_token"))
  );
  const [sessionError, setSessionError] = useState<string | null>(null);
  const [retryingSession, setRetryingSession] = useState<boolean>(false);
  const [health, setHealth] = useState<HealthStatus>({
    api: false,
    db: false,
    message: "Checking connection...",
  });

  const validatedTokenRef = useRef<string | null>(null);

  useEffect(() => {
    const syncSurveyHash = () => setSurveyToken(getSurveyTokenFromHash());
    window.addEventListener("hashchange", syncSurveyHash);
    return () => window.removeEventListener("hashchange", syncSurveyHash);
  }, []);

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    localStorage.setItem("deskops_theme", theme);
  }, [theme]);

  const clearSession = useCallback(() => {
    validatedTokenRef.current = null;
    localStorage.removeItem("deskops_token");
    setToken(null);
    setUser(null);
    setSessionError(null);
    setRetryingSession(false);
    setLoading(false);
  }, []);

  const handleLogout = useCallback(async () => {
    if (token) {
      try {
        await apiRequest("/api/v1/auth/logout", { method: "POST" }, token);
      } catch {
        // Ignore logout network errors
      }
    }
    clearSession();
  }, [token, clearSession]);

  // Register global 401 handler for expired or invalid tokens
  useEffect(() => {
    setUnauthorizedHandler(clearSession);
    return () => setUnauthorizedHandler(null);
  }, [clearSession]);

  // Check backend health (pause when tab is hidden)
  useEffect(() => {
    let active = true;

    const runHealthCheck = () => {
      if (document.visibilityState === "hidden") return;

      void checkHealth().then((status) => {
        if (active) setHealth(status);
      });
    };

    runHealthCheck();

    const interval = setInterval(runHealthCheck, 15000);

    return () => {
      active = false;
      clearInterval(interval);
    };
  }, []);

  const verifyToken = useCallback(
    async (activeToken: string, isCancelled?: () => boolean) => {
      try {
        const res = await apiRequest<{ user: User }>(
          "/api/v1/auth/me",
          {},
          activeToken
        );

        if (isCancelled?.()) return;

        if (res.success && res.data?.user) {
          validatedTokenRef.current = activeToken;
          setUser(res.data.user);
          setSessionError(null);
        } else if (
          res.isAuthError ||
          (res.status === 404 && res.error === "User not found")
        ) {
          // Confirmed authentication failure
          clearSession();
        } else {
          // Preserve token during temporary server or network issues
          setSessionError(
            res.error ||
              "Unable to reach the server to verify your session. Your login has been preserved."
          );
        }
      } catch {
        if (isCancelled?.()) return;

        // Preserve token if the verification request fails temporarily
        setSessionError(
          "Unable to reach the server to verify your session. Your login has been preserved."
        );
      } finally {
        if (!isCancelled?.()) {
          setLoading(false);
          setRetryingSession(false);
        }
      }
    },
    [clearSession]
  );

  // Validate existing token on load
  useEffect(() => {
    if (!token || validatedTokenRef.current === token) {
      return;
    }

    let cancelled = false;

    void verifyToken(token, () => cancelled);

    return () => {
      cancelled = true;
    };
  }, [token, verifyToken]);

  const handleLoginSuccess = (newToken: string, loggedInUser: User) => {
    validatedTokenRef.current = newToken;
    localStorage.setItem("deskops_token", newToken);
    setSessionError(null);
    setRetryingSession(false);
    setLoading(false);
    setToken(newToken);
    setUser(loggedInUser);
  };

  const handleRetrySession = () => {
    if (!token) return;

    setRetryingSession(true);
    setSessionError(null);
    void verifyToken(token);
  };

  const handleOrganisationUpdated = useCallback(
    (updatedOrganisation: { id: string; name: string }) => {
      setUser((prev) =>
        prev
          ? {
              ...prev,
              organisation: {
                ...prev.organisation,
                id: updatedOrganisation.id,
                name: updatedOrganisation.name,
              },
            }
          : prev
      );
    },
    []
  );

  if (loading) {
    return (
      <div className="app-loading">
        <div className="spinner"></div>
        <p>Loading DeskOps Platform...</p>
      </div>
    );
  }

  return (
    <ErrorBoundary>
      <div className={`app-layout ${user ? "workspace-layout" : "login-layout"}`}>
        {user && <Navbar user={user} health={health} onLogout={handleLogout} theme={theme} onToggleTheme={() => setTheme((current) => current === "dark" ? "light" : "dark")} />}

        <main className="main-content">
          {surveyToken ? (
            <SatisfactionSurvey
              token={surveyToken}
              onDone={() => {
                window.location.hash = "#overview";
                setSurveyToken(null);
              }}
            />
          ) : !token ? (
            <Login health={health} onLoginSuccess={handleLoginSuccess} />
          ) : !user ? (
            <div className="card" role="alert">
              <div className="card-header">
                <h3>Session Connection Issue</h3>
              </div>

              <div className="card-body">
                <div className="alert alert-error">
                  {sessionError ||
                    "Temporary connection issue while restoring your session."}
                </div>

                <div className="header-actions">
                  <button
                    type="button"
                    className="btn-primary"
                    onClick={handleRetrySession}
                    disabled={retryingSession}
                  >
                    {retryingSession ? "Retrying..." : "Retry Connection"}
                  </button>

                  <button
                    type="button"
                    className="btn-cancel"
                    onClick={handleLogout}
                    disabled={retryingSession}
                  >
                    Sign Out
                  </button>
                </div>
              </div>
            </div>
          ) : (
            <Dashboard
              key={user.id}
              user={user}
              token={token}
              health={health}
              onOrganisationUpdated={handleOrganisationUpdated}
            />
          )}
        </main>

        {user && (
          <footer className="app-footer">
            <p>
              DeskOps &bull; Service operations workspace &bull; Secure by design
            </p>
          </footer>
        )}
      </div>
    </ErrorBoundary>
  );
}

export default App;
