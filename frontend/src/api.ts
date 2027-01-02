
const rawBase = import.meta.env.VITE_API_URL || "http://localhost:5001";

export const API_BASE =
  rawBase.startsWith("http://") || rawBase.startsWith("https://")
    ? rawBase.replace(/\/$/, "")
    : `https://${rawBase.replace(/\/$/, "")}`;

export interface TicketChangedEvent {
  ticketId: string;
  action: string;
  updatedAt: string;
}

export interface ApiResponse<T = unknown> {
  success: boolean;
  data?: T;
  message?: string;
  error?: string;
  status?: number;
  isAuthError?: boolean;
  isNetworkError?: boolean;
}

type UnauthorizedHandler = () => void;
let unauthorizedHandler: UnauthorizedHandler | null = null;

export function setUnauthorizedHandler(
  handler: UnauthorizedHandler | null
): void {
  unauthorizedHandler = handler;
}

export interface User {
  id: string;
  name: string;
  email: string;
  role: string;
  unitId?: string | null;
  organisation: {
    id: string;
    name: string;
  };
}

export interface OrganisationCounts {
  users: number;
  properties: number;
  units: number;
  tickets: number;
  teams: number;
}

export interface OrganisationProfile {
  id: string;
  code: string;
  name: string;
  description: string | null;
  contactEmail: string | null;
  contactPhone: string | null;
  address: string | null;
  website: string | null;
  timezone: string;
  createdAt: string;
  updatedAt: string;
  counts: OrganisationCounts;
}

export interface UpdateOrganisationPayload {
  name?: string;
  description?: string | null;
  contactEmail?: string | null;
  contactPhone?: string | null;
  address?: string | null;
  website?: string | null;
  timezone?: string;
}

export interface TicketEvent {
  id: string;
  ticketId: string;
  actorId?: string | null;
  eventType: string;
  previousStatus?: string | null;
  newStatus?: string | null;
  description?: string | null;
  createdAt: string;
  actor?: {
    id: string;
    name: string;
    email: string;
    role: string;
  } | null;
}

export interface Attachment {
  id: string;
  fileName: string;
  contentType: string;
  fileSize: number;
  status: "PENDING" | "UPLOADED" | "PROCESSING" | "READY" | "FAILED";
  createdAt: string;
  uploadedBy?: {
    id: string;
    name: string;
  };
}

export interface Unit {
  id: string;
  unitNumber: string;
}

export interface Property {
  id: string;
  name: string;
  address: string;
  units?: Unit[];
}

export interface Technician {
  id: string;
  name: string;
  email: string;
}

export interface Ticket {
  id: string;
  title: string;
  description: string;
  status: string;
  priority: string;
  category?: string | null;
  propertyId?: string;
  unitId?: string;
  property: { id: string; name: string; address: string };
  unit: { id: string; unitNumber: string };
  creator: { id: string; name: string; email: string; role: string };
  assignedTo?: { id: string; name: string; email: string; role: string } | null;
  resolvedAt?: string | null;
  closedAt?: string | null;
  reopenUntil?: string | null;
  events?: TicketEvent[];
  attachments?: Attachment[];
  createdAt: string;
  updatedAt?: string;
  slaStatus?: "RUNNING" | "PAUSED" | "STOPPED";
  slaRemainingMs?: number | null;
  slaCalculatedAt?: string;
  slaStartedAt?: string | null;
  slaDeadline?: string | null;
  slaPausedAt?: string | null;
}

export interface TicketPagination {
  limit: number;
  hasMore: boolean;
  nextCursor: string | null;
}

export interface TicketListResponse {
  tickets: Ticket[];
  pagination?: TicketPagination;
}

export interface HealthStatus {
  api: boolean;
  db: boolean;
  message: string;
}

interface ParsedResponseBody<T = unknown> {
  status?: string;
  data?: T;
  message?: string;
}

async function safeParseJson<T = unknown>(
  res: Response
): Promise<{ parsed: ParsedResponseBody<T> | null; parseFailed: boolean }> {
  if (res.status === 204) {
    return { parsed: {}, parseFailed: false };
  }

  const text = await res.text();

  if (!text.trim()) {
    return { parsed: {}, parseFailed: false };
  }

  try {
    return {
      parsed: JSON.parse(text) as ParsedResponseBody<T>,
      parseFailed: false,
    };
  } catch {
    return { parsed: null, parseFailed: true };
  }
}

export async function checkHealth(): Promise<HealthStatus> {
  try {
    const [healthRes, dbRes] = await Promise.all([
      fetch(`${API_BASE}/health`),
      fetch(`${API_BASE}/health/db`),
    ]);

    const [{ parsed: healthData }, { parsed: dbData }] = await Promise.all([
      safeParseJson(healthRes),
      safeParseJson(dbRes),
    ]);

    return {
      api: healthRes.ok && healthData?.status === "success",
      db: dbRes.ok && dbData?.status === "success",
      message:
        healthData?.message || (healthRes.ok ? "Connected" : "Backend error"),
    };
  } catch {
    return {
      api: false,
      db: false,
      message: "Backend unreachable",
    };
  }
}

export function getErrorMessage(err: unknown, fallback: string): string {
  return err instanceof Error && err.message ? err.message : fallback;
}

export async function apiRequest<T = unknown>(
  endpoint: string,
  options: RequestInit = {},
  token?: string | null
): Promise<ApiResponse<T>> {
  try {
    const headers: Record<string, string> = {
      "Content-Type": "application/json",
      ...(options.headers as Record<string, string>),
    };

    if (token) {
      headers["Authorization"] = `Bearer ${token}`;
    }

    const res = await fetch(`${API_BASE}${endpoint}`, {
      ...options,
      headers,
      signal: options.signal ?? AbortSignal.timeout(30_000),
    });

    const { parsed, parseFailed } = await safeParseJson<T>(res);

    if (parseFailed || !parsed) {
      if (
        res.status === 401 &&
        token &&
        !endpoint.startsWith("/api/v1/auth/login")
      ) {
        unauthorizedHandler?.();
      }

      return {
        success: false,
        status: res.status,
        isAuthError: res.status === 401,
        error: res.ok
          ? "Received an unexpected non-JSON response from the server"
          : `Server error (HTTP ${res.status})`,
      };
    }

    if (!res.ok || parsed.status === "error") {
      const isAuthError = res.status === 401;

      if (
        isAuthError &&
        token &&
        !endpoint.startsWith("/api/v1/auth/login")
      ) {
        unauthorizedHandler?.();
      }

      return {
        success: false,
        status: res.status,
        isAuthError,
        error: parsed.message || `Request failed (HTTP ${res.status})`,
      };
    }

    return {
      success: true,
      status: res.status,
      data: parsed.data,
      message: parsed.message,
    };
  } catch (err: unknown) {
    return {
      success: false,
      isNetworkError: true,
      error:
        err instanceof DOMException && err.name === "TimeoutError"
          ? "Request timed out. Please try again."
          : getErrorMessage(err, "Network error"),
    };
  }
}

export async function getOrganisation(
  token: string
): Promise<ApiResponse<{ organisation: OrganisationProfile }>> {
  return apiRequest<{ organisation: OrganisationProfile }>(
    "/api/v1/organisation",
    {},
    token
  );
}

export async function updateOrganisation(
  token: string,
  payload: UpdateOrganisationPayload
): Promise<ApiResponse<{ organisation: OrganisationProfile }>> {
  return apiRequest<{ organisation: OrganisationProfile }>(
    "/api/v1/organisation",
    {
      method: "PATCH",
      body: JSON.stringify(payload),
    },
    token
  );
}
