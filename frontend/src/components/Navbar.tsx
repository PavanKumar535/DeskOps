import React from "react";
import type { User, HealthStatus } from "../api";

interface NavbarProps {
  user: User | null;
  health: HealthStatus;
  onLogout: () => void;
  theme: "light" | "dark";
  onToggleTheme: () => void;
}

export const Navbar: React.FC<NavbarProps> = ({ user, health, onLogout, theme, onToggleTheme }) => {
  const initials = user?.name.split(/\s+/).map((part) => part[0]).slice(0, 2).join("").toUpperCase();
  return (
    <header className="navbar">
      <div className="navbar-brand">
        <div className="brand-logo">D</div>
        <div>
          <h1 className="brand-title">DeskOps</h1>
          <span className="brand-subtitle">OPERATIONS PLATFORM</span>
        </div>
      </div>

      <div className="navbar-actions">
        <button type="button" className="theme-toggle" onClick={onToggleTheme} aria-label={`Switch to ${theme === "dark" ? "light" : "dark"} mode`} title={`Switch to ${theme === "dark" ? "light" : "dark"} mode`}>
          <span aria-hidden="true">{theme === "dark" ? "☼" : "☾"}</span><b>{theme === "dark" ? "Light" : "Dark"}</b>
        </button>
        <div className="health-badge">
          <span className={`status-dot ${health.api && health.db ? "online" : "offline"}`} />
          <span>{health.api && health.db ? "All systems operational" : "Service connection limited"}</span>
        </div>

        {user && (
          <div className="user-profile">
            <span className="profile-avatar" aria-hidden="true">{initials}</span>
            <div className="user-meta">
              <span className="user-name">{user.name}</span>
              <span className="user-org">{user.organisation.name}</span>
            </div>
            <span className="role-tag">{user.role}</span>
            <button className="btn-logout" onClick={onLogout} aria-label="Sign out of DeskOps">
              Sign out <span aria-hidden="true">↗</span>
            </button>
          </div>
        )}
      </div>
    </header>
  );
};
