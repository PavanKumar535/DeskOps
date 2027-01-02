import http from "k6/http";
import { check, group, sleep } from "k6";
import { Rate, Trend } from "k6/metrics";

/**
 * DeskOps v2.0.0 k6 Performance Test Script
 *
 * SAFETY: Run ONLY against a local or dedicated staging environment.
 * Do NOT target production or shared free-tier instances at peak load.
 *
 * Usage:
 *   k6 run -e BASE_URL=http://localhost:5001 \
 *          -e TEST_EMAIL=admin@acme.com \
 *          -e TEST_PASSWORD=Password123! \
 *          docs/devops/k6/deskops-load-test.js
 *
 * Export JSON summary:
 *   k6 run --summary-export=docs/devops/k6/summary.json \
 *          -e BASE_URL=http://localhost:5001 \
 *          docs/devops/k6/deskops-load-test.js
 */

const BASE_URL = (__ENV.BASE_URL || "http://localhost:5001").replace(/\/$/, "");
const TEST_EMAIL = __ENV.TEST_EMAIL || "admin@acme.com";
const TEST_PASSWORD = __ENV.TEST_PASSWORD || "Password123!";

const apiErrors = new Rate("deskops_api_errors");
const orgDuration = new Trend("deskops_org_duration_ms", true);
const ticketListDuration = new Trend("deskops_ticket_list_duration_ms", true);
const ticketDetailDuration = new Trend("deskops_ticket_detail_duration_ms", true);
const healthDuration = new Trend("deskops_health_duration_ms", true);

export const options = {
  stages: [
    { duration: "15s", target: 10 }, // warm-up
    { duration: "30s", target: 50 }, // NFR-05 target load: 50 VUs
    { duration: "30s", target: 50 }, // sustained 50 VUs
    { duration: "15s", target: 0 },  // ramp down
  ],
  thresholds: {
    http_req_failed: ["rate<0.01"],
    deskops_api_errors: ["rate<0.01"],
    deskops_ticket_list_duration_ms: ["p(95)<300"],   // NFR-05
    deskops_ticket_detail_duration_ms: ["p(95)<300"], // NFR-05
    deskops_org_duration_ms: ["p(95)<300"],
    deskops_health_duration_ms: ["p(95)<150"],
  },
};

export function setup() {
  const loginRes = http.post(
    `${BASE_URL}/api/v1/auth/login`,
    JSON.stringify({ email: TEST_EMAIL, password: TEST_PASSWORD }),
    { headers: { "Content-Type": "application/json" } }
  );

  check(loginRes, {
    "setup login status 200": (r) => r.status === 200,
    "setup login returned token": (r) => Boolean(r.json("data.token")),
  });

  if (loginRes.status !== 200) {
    throw new Error(`Login failed in k6 setup (${loginRes.status}): ${loginRes.body}`);
  }

  return { token: loginRes.json("data.token") };
}

export default function (data) {
  const authHeaders = {
    headers: {
      Authorization: `Bearer ${data.token}`,
      "Content-Type": "application/json",
    },
  };

  group("health-probes", () => {
    const res = http.get(`${BASE_URL}/health`);
    healthDuration.add(res.timings.duration);
    const ok = check(res, { "GET /health 200": (r) => r.status === 200 });
    apiErrors.add(!ok);
  });

  group("organisation", () => {
    const res = http.get(`${BASE_URL}/api/v1/organisation`, authHeaders);
    orgDuration.add(res.timings.duration);
    const ok = check(res, {
      "GET /api/v1/organisation 200": (r) => r.status === 200,
    });
    apiErrors.add(!ok);
  });

  let firstTicketId = null;
  group("tickets-list", () => {
    const res = http.get(`${BASE_URL}/api/v1/tickets`, authHeaders);
    ticketListDuration.add(res.timings.duration);
    const ok = check(res, {
      "GET /api/v1/tickets 200": (r) => r.status === 200,
    });
    apiErrors.add(!ok);
    if (res.status === 200) {
      const tickets = res.json("data.tickets") || res.json("data") || [];
      if (Array.isArray(tickets) && tickets.length > 0) {
        firstTicketId = tickets[0].id;
      }
    }
  });

  if (firstTicketId) {
    group("ticket-detail-and-events", () => {
      const detailRes = http.get(
        `${BASE_URL}/api/v1/tickets/${firstTicketId}`,
        authHeaders
      );
      ticketDetailDuration.add(detailRes.timings.duration);
      const ok = check(detailRes, {
        "GET /api/v1/tickets/:id 200": (r) => r.status === 200,
      });
      apiErrors.add(!ok);

      const eventsRes = http.get(
        `${BASE_URL}/api/v1/tickets/${firstTicketId}/events`,
        authHeaders
      );
      const eventsOk = check(eventsRes, {
        "GET /api/v1/tickets/:id/events 200": (r) => r.status === 200,
      });
      apiErrors.add(!eventsOk);
    });
  }

  sleep(0.5);
}
