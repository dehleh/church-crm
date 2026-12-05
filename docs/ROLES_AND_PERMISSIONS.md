# ChurchOS Roles & Permissions Guide

This document describes the live capabilities, module access, approval powers, notifications, and boundaries for each category of user in **ChurchOS**.

---

## Quick Comparison Matrix

| Role / Group | Portal Used | Financial Ledger & Disbursements | Approve Budgets / POs / Requisitions | Member Directory & Attendance | OKRs & KPIs | Branches, Users & Settings |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| **Regular Member** | Member Portal (`/portal/:slug/*`) | View own giving & give online | None | View public church events; check in via self check-in link | None | Edit own profile & notification preferences |
| **Member (Worker / Volunteer)** | Member Portal (+ `volunteer` endpoints where assigned) | None | None | View service plans, manage volunteer blockouts, toggle unit readiness checklist | None | None |
| **HOD** (`hod`, `branch_admin`) | Staff CRM (`/dashboard`) | **Blocked** (No `/finance` or `/giving-campaigns`) | Draft & submit own budgets/requisitions/POs only (**cannot approve/disburse**) | Full unit coordination, headcounts, roster, KidCheck, members | Update own progress & granular KPI tasks | **Blocked** (unless branch-scoped admin: still blocked from church-wide Branches/Users/Settings) |
| **Director** (`director`) | Staff CRM (`/dashboard`) | **Blocked** (No `/finance` or `/giving-campaigns`; can view executive budget reports) | Draft/submit budgets & review POs; **cannot approve budgets or disburse funds** | Full access across ministries, departments, cells, counseling, communications | View & update assigned directorate OKRs/KPIs | Blocked from Branches, Users, Settings (can upload branding) |
| **Financial Team** (`financial_team`, `finance`, `accountant`) | Staff CRM (`/dashboard`) | **Exclusive access**: Finance & Giving, Campaigns, Virtual Accounts, CSV Imports | **Approve/Reject Budgets**, **Review & Disburse Requisitions**, **Review POs**; receives instant alerts | View Events & Welfare applications only (no Members/OKRs/Pastoral Counseling) | None | View Financial & Budget Reports only |
| **Pastor** (`pastor`, `branch_pastor`) | Staff CRM (`/dashboard`) | Shared financial visibility + budget/PO/requisition alerts & approvals | **Approve/Reject Budgets**, **Review & Disburse Requisitions & POs**; receives instant alerts | Full spiritual, counseling, testimonies, pastoral summons, devotionals, KPI oversight | Create, review & verify OKRs (`senior_pastor` / `head_pastor` / `pastor`) | `pastor` (`global_pastor`) can access Branches/Users/Settings; `branch_pastor` is **blocked** from church-wide Admin & scoped to own branch |
| **Administrator** (`admin`, `church_admin`, `senior_pastor`, `head_pastor`) | Staff CRM (`/dashboard`) | **Full compound access** to all finance, giving, budgets & disbursements | **Full approval & override** across budgets, requisitions, and POs | Full access across every church module & report | Set, review, verify & delete KPIs/OKRs | **Full access** to Branches, User Management, Subscriptions & Church Settings |

---

## 1. Regular Members (`member` — Member Portal)

Regular members sign in at `/portal/:churchSlug/login` (separate from staff CRM login; if a `member` account tries to visit a staff route, `RoleRoute` redirects them back to `/portal/:churchSlug/home`).

### What Regular Members Can Do
- **Home & Announcements**: View church welcome banners, service schedules, pastoral leadership showcase, and church announcements (`/portal/:slug/home`, `/portal/:slug/announcements`). Receive active phone/screen pop-up alerts and PWA installation prompts when enabled.
- **Profile & NDPC Data Rights**:
  - Update personal contact info, address, occupation, marital/anniversary details, next of kin, and upload profile avatar photo.
  - Download/export their personal data (`GET /api/me/export`).
- **Online Giving & Statements**:
  - View church bank accounts and giving campaigns, make online payments, generate/view dedicated virtual accounts, view personal giving history, create/view pledges, and download annual giving statements (`/portal/:slug/giving`).
- **Events & Celebrations**:
  - Browse upcoming church events (`/portal/:slug/events`), use public self check-in links (`/connect/:slug/events/:eventId/check-in`), and view church birthdays (`/portal/:slug/birthdays`).
- **Spiritual Growth**:
  - Read Daily Devotionals (`/portal/:slug/devotionals`) and enroll/complete lessons in Discipleship & School courses (`/portal/:slug/discipleship`).
  - Stream church audio/video sermons and media (`/portal/:slug/media`).
- **Pastoral & Church Care**:
  - Submit and track personal **Prayer Requests** (`/portal/:slug/prayer`).
  - View & apply for **Welfare Support** packages (`/portal/:slug/welfare`).
  - Request and track **Pastoral Counseling** sessions (`/portal/:slug/counseling`).
  - Receive **"Pastor Wants to See You"** summons/appointments on their phone and tap to **Acknowledge / Confirm** attendance.
- **Fellowship / Home Cells & Groups**:
  - View their Fellowship/Cell center or browse nearby cells and request to join (`/portal/:slug/fellowship`).
  - View departments & groups they belong to (`/portal/:slug/groups`).
- **Testimonies & Facility Reporting**:
  - Submit **Testimonies / Praise Reports** (which enter `pending_review` for pastoral approval) and read approved testimonies (`/portal/:slug/testimonies`).
  - Submit **Facility & Asset Whistleblower Reports** (with optional photo and anonymous toggle) when they spot damaged church property (`/portal/:slug/facility-report`).
- **Notifications**: Opt into PWA phone push pop-ups, manage topic preferences (devotionals, prayers, announcements, events, giving), and test notifications.

### Restrictions
- Cannot access the Staff CRM (`/dashboard`), view other members' private directory records, record attendance/finances, or access leadership/admin tools.

---

## 2. Members That Are Workers / Volunteers

In ChurchOS, church workers belong to one or more **Departments / Units** (`member_departments`) or hold operational **`volunteer`** assignments for services.

### What Workers Can Do (Beyond Regular Member Capabilities)
- **Department & Unit Participation (`/portal/:slug/groups`)**:
  - See their assigned ministry units and unit leadership roles.
  - Open **Active Pre-Service Readiness Checklists** (`GET /api/me/departments/:departmentId/checklists/active`) published by their HOD for upcoming Sunday or Midweek services.
  - Check off / toggle operational preparation tasks assigned to their unit (`POST /api/checklists/items/:itemId/toggle`) and track unit readiness progress percentage in real time.
- **Service Plan & Volunteer Rota Actions (`servicePlans` routes)**:
  - View live Service Plans & Order of Service (`GET /api/service-plans`, `/api/service-plans/:id/live`).
  - Workers with staff/volunteer access can manage **Volunteer Blockout Dates** (unavailable Sundays/dates via `/me/volunteer/blockouts` or `/service-plans/blockouts`) and request shift/duty **Swap Requests** (`POST /api/service-plans/:id/swap-request`).
- **Fellowship / Cell Leadership (if serving as a Cell Leader/Host)**:
  - Submit weekly home cell meeting reports (`POST /api/me/fellowship/reports`).
- **Assigned Operational `volunteer` Account Capabilities (if issued a `volunteer` login)**:
  - Record **Usher Headcounts** (`POST /api/events/:id/headcount`) and run **KidCheck Child Safety Check-In, Checkout, Family Lookup, and Parent Paging** (`/api/child-check-in/*`), plus advance live service plan cues (`POST /api/service-plans/:id/live`).

---

## 3. Heads of Department — HODs (`hod` and Branch Admins `branch_admin`)

HODs run day-to-day ministry unit execution and weekly congregation operations. (`branch_admin` shares HOD-level operational modules strictly pinned to their assigned branch, while remaining blocked from church-wide Admin routes.)

### What HODs Can Do
- **People & Unit Coordination**:
  - View/add/edit Members and First Timers, import member/first-timer CSVs, link families, send birthday/anniversary wishes, and record Follow-up interactions.
  - Manage assigned Departments & Groups (view members, create/update/broadcast Pre-Service Readiness Checklists, save checklist templates).
  - Manage Fellowship Cells/Centers, members, and join requests (note: creating Zones and updating global Fellowship Settings are restricted to Directors/Pastors/Admins).
- **Weekly Services, Attendance & KidCheck**:
  - View/create/edit Events, send reminders, sync weekly Sunday & Midweek services (`POST /api/events/weekly/ensure`), record **Usher Headcounts**, take **Member Roster Attendance**, and operate **KidCheck** (`check-in`, `checkout`, `page-parent`).
- **Discipleship, Devotionals, Media & Assets**:
  - View Daily Devotionals and Discipleship Courses; enroll members in Discipleship courses (creating/editing courses or publishing/deleting devotionals is restricted to higher leadership).
  - Upload & create Media items (publishing live requires Admin/Pastor), log Prayer requests, submit Welfare applications for members, and submit/view Testimonies & Praise reports.
  - View/create/update Assets & Inventory and view Facility Whistleblower Incidents (cannot delete assets or mark incidents resolved/dismissed without Pastor/Director/Admin review).
  - Update progress on their assigned **Leadership OKRs & KPIs** and track granular training/video/action deliverables.
- **Budgets & Procurement (Requesters Only)**:
  - Create, edit, and submit **Departmental Budgets** (`POST /api/budgets`, `POST /api/budgets/:id/submit`) for review.
  - Raise **Requisitions** and **Purchase Orders / Purchase Requests** (`POST /api/procurement/requisitions`, `POST /api/procurement/purchase-requests`), triggering instant pop-up, in-app, and Brevo email notifications to the **Financial Team** and **Pastorate**.
- **Reports**: View Attendance, Friendship Unit, Hangout Assimilation, and Procurement Audit reports.

### Restrictions
- **Cannot** access **Finance & Giving Ledger** (`/finance`), **Giving Campaigns** (`/giving-campaigns`), **Communications bulk campaign studio** (`/communications` sidebar module), or **Pastoral Counseling** (`/counseling`).
- **Cannot approve, reject, dispute, or disburse** Budgets, Requisitions, or Purchase Requests (`403 Forbidden`).
- **Cannot approve/publish** Testimonies (`pending_review` -> approved), **delete** members/assets/events, or access **Branches**, **User Management**, or **Settings**.

---

## 4. Ministry Directors (`director`)

Directors oversee clusters of departments, church programs, member care ministries, and operational quality across units.

### What Directors Can Do
Everything HODs can do, **plus**:
- **Departments, Groups & Cells**:
  - Create new Departments (`POST /api/departments`), create/edit Groups (`POST/PUT /api/groups`), remove members from groups, and create/edit/delete Fellowship **Zones** (`fellowship/zones`).
- **Communications & Ministry Care**:
  - Full access to **Communications** (`/communications` broadcasts over email/WhatsApp/SMS/push).
  - Full access to **Pastoral Counseling** (`/counseling`).
  - Create **Welfare Packages** and review/update Welfare Applications (`/welfare`).
- **Discipleship, Devotionals & Assimilation**:
  - Create/edit Discipleship courses & lessons and upload training documents; upload devotional manuals; convert **First Timers** to full Members (`POST /api/first-timers/:id/convert`).
- **Facilities & Procurement Oversight**:
  - Update **Facility Incident statuses** (`/api/assets/incidents/:id/status`), upload branding assets, and review **Purchase Requests** (`/api/procurement/purchase-requests/:id`).
- **Executive Operational Reports**:
  - View **Members Report**, **First Timers Report**, **Attendance Report**, **Budget Performance**, and **Finance Executive** summary reports.

### Restrictions
- **Cannot** access the **Finance & Giving Ledger** (`/finance`, `/api/finance/*`), **Giving Campaigns** (`/giving-campaigns`), or **disburse requisition funds** (`POST /api/procurement/requisitions/:id/disburse`).
- **Cannot** approve or reject **Budgets** (`POST /api/budgets/:id/approve` / `reject`).
- **Cannot** delete Members or Events, approve Testimonies for church sharing, or create/delete Leadership OKRs.
- **Cannot** access **Branches**, **User Management**, or **Church Settings**.

---

## 5. Financial Team (`financial_team`, `finance`, `accountant`)

The **Financial Team** is an exclusive category dedicated to treasury, giving, budgeting, accounting controls, and procurement disbursement.

### What the Financial Team Can Do
- **Exclusive Financial Control (`/finance`, `/giving-campaigns`)**:
  - View financial summaries, bank/cash **Finance Accounts**, and **Categories**; create accounts, categories, and income/expense **Transactions**; import transactions via CSV (`POST /api/finance/transactions/import`).
  - Manage **Giving Campaigns & Building Projects** (`/giving-campaigns`), record campaign pledges, and configure/view member **Virtual Accounts**.
- **Budgets & Procurement Approvals + Alerts**:
  - Receive **immediate active phone/screen pop-up alerts, in-app bell alerts, and Brevo emails** whenever any team submits a **Budget**, raises a **Requisition**, or raises a **Purchase Order / Purchase Request**.
  - **Approve or Reject Budgets** (`POST /api/budgets/:id/approve`, `POST /api/budgets/:id/reject`), and create pre-approved budgets directly.
  - Review/approve/dispute/return **Requisitions**, review **Purchase Requests**, import requisition/PO CSVs, resolve bank account names via Paystack, and **Disburse Approved Requisition Funds** (`POST /api/procurement/requisitions/:id/disburse`), automatically updating ledger balances and budget spend sync.
- **Welfare, KidCheck Read & Financial Reports**:
  - View Welfare stats/packages and approve/review Welfare applications.
  - View Events and KidCheck read/lookup lists.
  - View **Finance Report**, **Finance Executive Report**, **Budget Performance**, and **Procurement Audit** reports.

### Restrictions
- Focused strictly on financial stewardship: does **not** access **Members Directory**, **First Timers**, **Pastoral Counseling**, **Prayer**, **Follow-ups**, **Devotionals**, **Discipleship**, **Media**, **Inventory**, **Testimonies**, **OKRs**, **Communications**, or **Branches / User Management / Settings**.

---

## 6. Pastors (`pastor`, `branch_pastor`, and `senior_pastor` / `head_pastor`)

Pastors combine spiritual leadership, pastoral care, KPI oversight, and shared financial accountability alongside the Financial Team.

- **`senior_pastor` / `head_pastor`**: Holds top-level compound spiritual & executive church authority (mapped in `ADMIN_ROLES`).
- **`pastor`** *(Church-wide Pastor)*: Full church-wide pastoral, financial approval, KPI review, and admin-level global oversight.
- **`branch_pastor`**: All pastoral and branch-level financial approval powers **strictly scoped to their assigned branch** (`rejectBranchScoped` blocks access to church-wide **Branches**, **User Management**, and **Church Settings**).

### What Pastors Can Do
- **Shared Financial Access & Notifications**:
  - Shared access to **Finance & Giving Ledger**, **Giving Campaigns**, **Budget Approvals/Rejections**, **Requisition Reviews & Fund Disbursements**, and **Purchase Order Reviews**.
  - Receive **active pop-ups, in-app alerts, and Brevo emails** whenever teams raise **Budgets**, **Requisitions**, or **Purchase Orders** (`branch_pastor` is automatically scoped to alerts from their own branch).
- **Pastoral Care, Spiritual Ministry & Testimonies**:
  - Full access to **Pastoral Appointments / Summons** (send mobile push + WhatsApp/SMS notices to members), **Pastoral Counseling**, **Prayer**, **Welfare**, **Follow-ups**, and **Communications**.
  - **Approve / Schedule / Reject Testimonies** (`PUT /api/testimonies/:id/review`) for church service or online sharing, and receive alerts when members submit testimonies.
  - Full authoring/publishing control over **Daily Devotionals**, **Discipleship Courses/Lessons**, and **Media publishing**.
- **Performance Management (OKRs & KPIs) & Executive Reports**:
  - Create, edit, update, verify, and review **Leadership OKRs & KPIs** for Directors and HODs (`POST/PUT /api/okrs`, `PATCH /api/okrs/:id/verify`, `PATCH /api/okrs/:id/review`), including **Senior Pastor 360° Executive Brief** (`/api/reports/senior-pastor-brief`).
- **People, Events & Facilities**:
  - Full access across Members (including `DELETE`), First Timers (including conversion & deletion), Departments, Cells, Events (including deletion), Attendance & KidCheck, and Assets (including deletion and incident resolution).
  - Church-wide `pastor` (`global_pastor`) can also manage Branches, Users, and Settings; `branch_pastor` cannot.

---

## 7. Administrator (`admin`, `church_admin`, plus `senior_pastor` / `head_pastor`)

The **Church Administrator** holds compound access (`ADMIN_ROLES = ['senior_pastor', 'head_pastor', 'admin', 'church_admin']`) across every module and administrative control in the tenant church.

### What the Administrator Can Do
- **Unrestricted Cross-Module Access**:
  - Automatically passes every role check across Overview, People, Spiritual/Church Life, Attendance/KidCheck, Inventory/Facilities, OKRs/KPIs, Finance & Giving, Budgets, Procurement, and all Reports.
- **Multi-Branch Architecture (`/branches`)**:
  - Create and configure branch campuses within the church's plan limit (`POST/PUT /api/branches`).
- **User & Role Governance (`/users`)**:
  - View all staff accounts, invite new users (`senior_pastor`, `admin`, `pastor`, `director`, `finance`, `hod`, `branch_pastor`, `branch_admin`, `member`), assign branch & department jurisdictions, filter by **Financial Team / Pastorate / Directors & HODs**, reset passwords, activate/deactivate accounts, and delete users.
- **Church Settings, Branding, Integrations & Billing (`/settings`)**:
  - Edit church profile, **Theme & Custom Branding** (logo/banner/colors), **Custom Domains**, and **Service Schedules** (powering auto-synced weekly Sunday/Midweek attendance).
  - Configure **Payment Gateways** (Paystack / Flutterwave) and **Messaging Providers** (**Brevo API**, Resend, SendGrid, SMTP, Termii, Twilio, Meta WhatsApp), plus verify live Brevo & Web Push health.
  - Manage **ChurchOS Subscriptions, Upgrades & Invoices** (`Settings → Billing & Plans`).

*(Separate from tenant Administrators, **Platform Super Admins** `is_super_admin` operate `/platform` for tenant provisioning, license requests, and engineering audit logs.)*
