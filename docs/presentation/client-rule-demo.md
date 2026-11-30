# DeskOps – Client Rule Live Demonstration Guide (FR-1.08)

**Client Requirement:** Coppergate Retail Services (FR-1.08)  
**Rule Statement:**  
> *"Each ticket belongs to one physical store, and Store Managers can view and close tickets only for their assigned store, while Head Office users can view and close tickets across all stores within their organisation."*

---

## 1. Environment & Deployment Status Verification

| Environment | Service Type | Configured URL | Live Health Status | Verified on |
| :--- | :--- | :--- | :---: | :---: |
| **Staging Frontend** | Render Static Site | `https://deskops-frontend-staging.onrender.com` | **200 OK (LIVE)** | 30 Nov 2026 |
| **Staging Backend** | Render Web Service | `https://deskops-backend-staging.onrender.com` | **200 OK (LIVE)** | 30 Nov 2026 |
| **Production** | Render Production | *(Not yet provisioned / Pending v1.0.0 sign-off)* | **Pending Release** | - |

> **IMPORTANT ACCURACY NOTE:**  
> In `render.yaml` and repository configuration, the active cloud environment is **Staging (`onrender.com`)**. The official production deployment task is separate and scheduled for after `v1.0.0` approval. Therefore, live presentation demonstrations should be performed on the **live Staging URL** (or locally with the production build). Never claim a URL is "production" when it is technically the staging deployment.

---

## 2. Demonstration Accounts & Test Scenarios

The seeded multi-tenant database includes two distinct stores in Acme Facilities Management:
- **Store 1 (Bristol Store / Property A)**
- **Store 2 (Oxford Store / Property B)**

### Demo Persona Roles:
1. **Store Manager (Bristol)**: User with role `STAFF` assigned to Store 1.
2. **Store Manager (Oxford)**: User with role `STAFF` assigned to Store 2.
3. **Head Office Admin**: User with role `ORG_ADMIN` (Acme Facilities Management).
4. **Resident**: User with role `RESIDENT` belonging to a unit in Store 1.

---

## 3. Step-by-Step Live Demonstration Walkthrough

### Scenario 1: Store Manager (STAFF) Ticket Scoping (Happy Path)
1. Log into the staging application (`https://deskops-frontend-staging.onrender.com`) as the **Bristol Store Manager**.
2. Navigate to the **Ticket List** page.
3. **Observation / Expected Result:**  
   - All visible tickets belong strictly to Store 1 (Bristol).
   - Tickets created under Store 2 (Oxford) are completely excluded from the list.
   - The UI reflects store-scoped filtering enforced by backend query `where.propertyId = storeId`.

### Scenario 2: Store Manager Closing Their Own Ticket (Happy Path)
1. As the **Bristol Store Manager**, click on a ticket belonging to Store 1 that is in `RESOLVED` status.
2. Click **Close Ticket**.
3. **Observation / Expected Result:**  
   - The ticket status updates immediately to `CLOSED`.
   - The event history shows a `CLOSED` event attributed to the Store Manager.
   - Response code: `200 OK`.

### Scenario 3: Store Manager Attempting to View Another Store's Ticket (Security Denial)
1. While logged in as the **Bristol Store Manager**, paste the URL of a ticket belonging to Store 2 (Oxford) directly into the browser bar:  
   `/tickets/{oxford-ticket-id}`.
2. **Observation / Expected Result:**  
   - The application displays a `404 Not Found` or "Ticket not found" notification.
   - The backend `assertStoreAccess()` deliberately returns `404 Not Found` to prevent store enumeration.
   - No sensitive ticket details, store comments, or resident information are exposed.

### Scenario 4: Store Manager Attempting to Close Another Store's Ticket (Access Denial)
1. As the **Bristol Store Manager**, issue a direct POST request to close Store 2's ticket:  
   `POST /api/v1/tickets/{oxford-ticket-id}/close`.
2. **Observation / Expected Result:**  
   - The request is rejected with `403 Forbidden`.
   - Error response body: `{"success": false, "error": "Store managers can only close tickets for their own store"}`.
   - The target ticket remains open and unchanged in the database.

### Scenario 5: Head Office (ORG_ADMIN) Multi-Store Access (Governance Path)
1. Log into the application as the **Head Office Admin**.
2. Navigate to the **Ticket List** page.
3. **Observation / Expected Result:**  
   - Tickets from both Store 1 (Bristol) and Store 2 (Oxford) are visible in the unified list.
   - Head Office user can view ticket details, view event timelines, and close tickets across both stores.
   - Cross-tenant boundaries remain strictly enforced (Head Office cannot access Apex Properties tickets).

---

## 4. Summary of Verification Evidence

Automated tests in `backend/tests/ticketLifecycle.test.ts` verify all 5 scenarios:
- `✓ Store Manager successfully closes a ticket in their own store`
- `✓ Store Manager receives an appropriate denial when closing another store's ticket`
- `✓ Store Manager cannot retrieve another store's ticket by ID (returns 404)`
- `✓ Store Manager cannot retrieve another store's ticket event history (returns 404)`
- `✓ Store Manager ticket listing excludes tickets from other stores`
- `✓ Head Office can close another store's ticket within the same organisation`
- `✓ Head Office cannot close a ticket belonging to another organisation`
