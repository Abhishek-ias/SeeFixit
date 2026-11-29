# Changelog

All notable milestones and releases for **SeeFixit** (AI-Driven Civic Issue Detection, Prioritization & Resolution Platform) are documented below.

---

## [Days 110–117] — Interoperability, Analytics, 3D Experience & Production Hardening

- **`81c3a5c` — Day 117:** Production bundle code-splitting (`React.lazy` + `Suspense`), Vite `manualChunks` (`vendor-three`, `vendor-charts`, `vendor-leaflet`), and WCAG 2.1 AA `"Skip to main content"` link.
- **`a1faad5` — Day 116:** Interactive Three.js 3D `LivingNeighbourhood` hero diorama, `CivicIssueExplorer` 3D category explorer, `MapView` `WARD-100` overlay fix, Google Sign-In English locale, and `sw.js` (`seefixit-sw-v2`) dev-mode cache bypass.
- **`9fcdd22` — Day 115:** Pilot Launchpad Command Center UI in `AdminDashboard` (5-gate readiness checklist, calibration telemetry, officer provisioning form, and GeoJSON ward uploader).
- **`d80b705` — Day 114:** Pilot jurisdiction onboarding, bulk `bcrypt` officer provisioning (`department_members`), calibration KPIs (AI accuracy, duplicate consolidation, SLA adherence, ward coverage), and 5-gate checklist APIs.
- **`b724452` — Day 113:** Full RFC 7946 GeoJSON ward boundary import pipeline (`028_add_ward_geojson_boundary.sql`), ray-casting Point-in-Polygon matching (with interior holes & `MultiPolygon`), and route-scoped `2mb` JSON limit.
- **`58ffa1c` — Day 112:** Zero-dependency Prometheus v0.0.4 metrics exporter (`GET /metrics`), `httpMetrics` latency/error middleware, and `GET /api/admin/metrics/summary`.
- **`7a41fd0` — Day 111:** Interactive Municipal Analytics Dashboard (`AnalyticsDashboard.jsx`) with Recharts visualizations and one-click CSV export.
- **`3eec2fa` — Day 110:** Multilingual civic NLP translation (`en`, `hi`, `kn`), AI spam/gibberish & coordinate-anomaly defense, and executive incident briefing portal.

---

## [Days 100–109] — Enterprise Pilot, Open311, PWA & Audit Dossier

- **`d61eb92` — Day 109:** Municipal Executive Audit Dossier (printable HTML/PDF) and 7-subsystem automated diagnostic drill.
- **`cf30f7c` — Day 108:** Open311 GeoReport v2 interoperability gateway, HMAC-SHA256 webhooks, multi-stage Dockerfiles, `docker-compose.yml`, and GitHub Actions CI workflow.
- **`700b6b4` — Day 107:** Citizen Mobile PWA (`manifest.json`, `sw.js`, IndexedDB offline queue, Background Sync, Web Push notifications, `027_add_push_subscriptions.sql`).
- **`52854ef` — Day 106:** Ward GIS choropleth, cross-agency conflict map, and Public Tracker enhancements.
- **`bc09c53` — Day 105:** Before-and-after remediation visual audit engine and photographic dispute proof pipeline.
- **`1be0979` — Day 104:** Municipal contractor scorecard and field crew dispatch engine.
- **`b37ea22` — Day 103:** Citizen resolution appeal adjudication engine and Ward GeoJSON exporter.
- **`9cce986` — Day 102:** Supervisory auto-reassignment engine and municipal SLA escalation policy.
- **`059fc54` — Day 101:** Cross-agency spatial hotspot intelligence and department workload saturation engine.
- **`111fb72` — Day 100:** Municipal Pilot Launchpad and executive governance sign-off portal.

---

## [Days 87–99] — GIS, AI Triage, SLAs & Disaster Recovery

- **`a47074c` — Day 99:** Disaster recovery backup engine and production health telemetry.
- **`1178a12` — Day 98:** Turnkey pilot ward seed engine and citizen SMS/WhatsApp gateway.
- **`9487ba0` — Day 97:** Municipal emergency public advisories and voice grievance reporting.
- **`8f278d8` — Day 96:** Predictive SLA breach forecasting and official field work orders.
- **`9a555e1` — Day 95:** SLA cooldown, system health telemetry, and regulatory archival policy.
- **`74b47a0` — Day 94:** Community discussion engine (issue comments) and multilingual UI (`en`, `hi`, `kn`).
- **`3fcc963` — Day 93:** Real-time AI pre-triage assistant, incident executive briefings, and outbound webhook hub.
- **`c32a994` / `a775ac3` — Day 92:** Municipal ward performance scoreboard, AI resolution evidence verification, and field navigation.
- **`2ce4ae0` — Auto-Migrate:** Startup auto-migrations (`autoMigrate.js`) and defensive schema guard.
- **`cd4c00d` — Day 91:** Community corroboration (`civic_issue_upvotes`), ward neighborhood feed, and periodic SLA background worker.
- **`a748d32` — Day 90:** Automated SLA escalation engine and supervisory alert dispatcher.
- **`dd396c1` — Day 89:** Municipal administrative wards (`017_create_municipal_wards.sql`), spatial auto-tagging, and officer work queues.
- **`722b555` — Day 88:** Spatial hotspot clustering, AI sensitive zone scoring, and transactional email dispatcher.
- **`1b41b28` / `98372b8` — Day 87:** Public complaint tracking portal, configurable categories/SLAs (Migrations `015` & `016`), GeoJSON & CSV exports.

---

## Verification Baseline

- **Backend Test Suite:** 283/283 tests passing across 51 test files (`node --test backend/tests/*.test.js`).
- **Frontend Linter:** Oxlint — 0 warnings, 0 errors across 23 modules.
- **Frontend Build:** Vite production build clean with route-level code splitting.
- **Database:** 29 idempotent SQL migrations (`000` through `028`).
