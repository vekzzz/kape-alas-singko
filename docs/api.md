# Kapé Alas-Singko — API plan

The HTTP API the frontend, the staff board and the admin talk to. The database behind it is in [erd.md](erd.md).

## Conventions

- Base path `/api/v1`. `GET /health` stays at the root (Render's health check).
- Real `application/json` in and out. CORS allows the origins in `FRONTEND_ORIGIN` only.
- Timestamps are ISO-8601 UTC. Money is **integer centavos** (`17000` = ₱170); the client formats it.
- Every request and response shape is a zod schema in `packages/contract`, imported by both sides. The backend validates with it, the frontend parses replies with it.
- Errors always look like this:

```json
{ "error": { "code": "PRICE_CHANGED", "message": "Prices changed while you were ordering.", "fields": { "phone": "Use a number like 0917 123 4567" } } }
```

`fields` appears only for validation errors (`400 VALIDATION`).

- Staff routes need `Authorization: Bearer <session token>`. Missing or expired gives `401 UNAUTHENTICATED`.
- Admin routes (`/api/v1/admin/*`) need the same token from a `manager`. A `barista` gets `403 FORBIDDEN`.
- Admin edits send the `updatedAt` they loaded. If the row changed since, the reply is `409 EDIT_CONFLICT` with the current row in `details.current`.
- Rate limits: `POST /orders` about 10 per minute per IP, `POST /staff/login` stricter. Over the limit gives `429 RATE_LIMITED`.
- An order is identified by its `publicId` (128-bit random, base64url) everywhere, for customers and staff. The short `number` (`A5-K7P`) is for calling out at the counter and repeats every day, so it is never used to look an order up.

## Public

### `GET /api/v1/menu`

Everything the menu stage needs, nested, with an `ETag` (`If-None-Match` gives `304`).

```json
{
  "groups": [{ "id": "espresso", "name": "Espresso bar", "tagline": "…", "morningPosition": 0, "afternoonPosition": 1 }],
  "optionGroups": [{ "id": "size", "label": "Size", "kind": "single", "values": [{ "id": 1, "code": "regular", "label": "Regular", "priceDeltaCentavos": 0 }] }],
  "items": [{
    "id": "latte", "groupId": "espresso", "name": "Latte", "description": "…", "note": null,
    "basePriceCentavos": 17000, "tone": "#dba785", "stageBackground": "#dca845", "stageInk": "#2b1400",
    "art": "cup", "coffeeRatio": null, "icedOnly": false, "isSoldOut": false, "remaining": null,
    "options": [{ "optionGroupId": "size", "defaultValueId": 1 }]
  }]
}
```

Only active items, groups and option values are returned. `isSoldOut` is true when staff marked the item sold out or its stock count is 0. `remaining` is the stock count only when it is 3 or less (the menu shows "Only 2 left"); above that, and for items that are not counted, it is `null`. The client sorts groups by `morningPosition` or `afternoonPosition` depending on the Manila hour (11 AM to 6 PM is the afternoon order).

### `GET /api/v1/shop`

```json
{
  "name": "Kapé Alas-Singko", "address": "Magsaysay Avenue, Naga City", "timezone": "Asia/Manila",
  "acceptingOrders": true, "slotMinutes": 15, "minLeadMinutes": 10,
  "openingHours": [{ "weekday": 0, "opensAt": "05:00", "closesAt": "21:00", "isClosed": false }],
  "closures": [{ "date": "2026-12-25", "reason": "Christmas Day" }]
}
```

`closures` lists upcoming dates only. The client keeps the live "Open now / first pour in 2 h" ticker, computed from these hours.

### `GET /api/v1/pickup-slots`

Server-computed slots. They cover the current business day, or, when none are left, the **next open day** (skipping closures and closed weekdays, up to 7 days ahead). Never two days at once. When `acceptingOrders` is false the list is empty.

```json
{ "date": "2026-11-28", "slots": [{ "pickupAt": "2026-11-28T01:15:00Z" }] }
```

`POST /orders` checks `pickupAt` with the same function.

## Customer

### `POST /api/v1/orders`

Header `Idempotency-Key: <uuid>`, one per checkout attempt. Sending the same key again returns the original order (`200`) instead of creating a second one.

```json
{
  "orderType": "take-out", "name": "Maria", "phone": null,
  "pickupAt": "2026-11-28T01:15:00Z",
  "lines": [{ "itemId": "latte", "options": { "size": "large", "milk": "oat" }, "note": "less ice", "quantity": 2 }],
  "expectedTotalCentavos": 48000
}
```

- `name` is required, max 30. `phone` is optional, `09XXXXXXXXX` when given (the client normalizes `+639…` first).
- Options use option-group ids as keys and value codes as values. Missing groups take the item's default.
- The server recomputes every price from the menu, writes the snapshots, assigns the order number, and records the first `received` event with actor `customer`.

Reply `201`:

```json
{
  "publicId": "k3T…", "number": "A5-K7P", "status": "received", "orderType": "take-out",
  "name": "Maria", "pickupAt": "2026-11-28T01:15:00Z", "placedAt": "2026-11-28T00:50:00Z",
  "totalCentavos": 48000, "paid": false,
  "lines": [{ "itemName": "Latte", "optionLabels": ["Large", "iced", "oat milk"], "note": "less ice", "quantity": 2, "unitPriceCentavos": 24000, "lineTotalCentavos": 48000 }],
  "events": [{ "status": "received", "at": "2026-11-28T00:50:00Z" }]
}
```

`409` codes:

| Code | Meaning | Client does |
| --- | --- | --- |
| `PRICE_CHANGED` | `expectedTotalCentavos` does not match the recomputed total | refetch menu, show the new total |
| `ITEM_UNAVAILABLE` | an item or option is sold out, inactive or unknown (names listed in `error.details`) | refetch menu, drop or edit the line |
| `NOT_ENOUGH_STOCK` | a counted item has fewer left than ordered; `details.items: [{ itemId, name, available }]` | refetch menu, offer to lower the quantity |
| `SLOT_UNAVAILABLE` | `pickupAt` is not a valid slot any more | refetch slots, ask to pick again |
| `ORDERS_PAUSED` | `acceptingOrders` is false | show the paused message |

Each code gets a friendly message in the site's voice. Failed requests keep the customer's cart.

### `GET /api/v1/orders/:publicId`

Same shape as the `201` reply, with the current `status`, `cancelReason` (when cancelled) and a timestamp per step in `events`. `404 NOT_FOUND` for an unknown id. This is the endpoint customers poll.

### `POST /api/v1/orders/:publicId/cancel`

Allowed only while the status is `received`. Writes a `cancelled` event with actor `customer` and `cancel_reason = customer_request`. Any cancel, by anyone, puts counted stock back. Later states reply `409 CANNOT_CANCEL`. Returns the order.

## Staff

### Auth

| Endpoint | What |
| --- | --- |
| `POST /staff/login` `{ email, password }` | Replies `{ token, staff: { id, name, role }, expiresAt }`. Argon2id check. Also runs the phone cleanup. |
| `POST /staff/logout` | Revokes the session. |
| `GET /staff/me` | The logged-in staff member. |

**As built (slice 4).** `POST /staff/login` and the board endpoints answer as sketched, with these details: login is limited to 10 attempts per 15 minutes per address; `GET /staff/me` replies `{ staff, expiresAt }`; `POST /staff/logout` replies `{ ok: true }`; status and payment replies are the updated staff order; a `409 STATUS_CONFLICT` carries the current order in `details.order`; the `cursor` runs 5 seconds behind the server clock and the board replaces orders by `publicId`; a cancelled order cannot be paid (`409 INVALID_TRANSITION`). The status rules live in `packages/contract/src/staff.ts` so the board only offers moves the server allows.

Tokens are opaque and random. Only their SHA-256 hash is stored in `staff_sessions`. Sessions last 12 h and extend while in use. The first manager is created with `npm run staff:create`. `STAFF_TOKEN` is removed.

### `GET /api/v1/staff/orders?date=YYYY-MM-DD&since=<cursor>`

Orders for one business day (default today in Manila), soonest pickup first, with lines, payment state and events. With `since` (an `updatedAt` cursor from the previous reply), only orders changed after it come back. Reply: `{ orders: [...], cursor: "…" }`.

### `POST /api/v1/staff/orders/:publicId/status`

```json
{ "from": "preparing", "to": "ready" }
```

For cancelling, `{ "from": "received", "to": "cancelled", "reason": "sold_out" }` with `reason` one of `sold_out`, `customer_request`, `no_show`, `shop_closed`, `other`. The tracker shows `shop_closed` as "The shop is closed then. Sorry."

Allowed moves: one step forward (`received → preparing → ready → collected`), one step back (undo a mis-tap), and `cancelled` from any state before `collected`. The update only applies `WHERE status = from`. If someone else changed it first, the reply is `409 STATUS_CONFLICT` with the current order. Each change writes an event with actor `staff` and the staff id. Anything else is `400 INVALID_TRANSITION`.

### `POST /api/v1/staff/orders/:publicId/payment`

`{ "method": "cash" | "gcash" }` sets `payment_method` and `paid_at`. Payment never blocks a status change. The board shows an "unpaid" badge until it is set.

### `PATCH /api/v1/staff/menu-items/:id`

`{ "isSoldOut": true }` or `{ "stockQuantity": 12 }` (0 to 999, or `null` to stop counting). Both roles can use it; these are the only menu fields the board changes. Each change writes an `audit_log` row. The board's sold-out panel shows the count with − / + and a "set" field next to the switch.

The reply is `{ id, isSoldOut, stockQuantity }`. Send only what changes; at least one field. Nothing is written or logged when nothing changes. The board's panel shows the count with − / + and "Set" next to the switch, and "Stop counting" clears it.

### `GET /api/v1/staff/menu`

`{ groups: [{ id, name }], items: [{ id, groupId, name, isSoldOut, stockQuantity }] }`: every active item, with the exact count, which the customer menu hides above 3. Both roles. The board's panel polls it every 30 s.

### `PATCH /api/v1/staff/shop`

`{ "acceptingOrders": false }` pauses or resumes online orders. Audited.

### `POST /api/v1/staff/me/password`

`{ "currentPassword": "…", "newPassword": "…" }` (new one at least 10 characters). Any role. Keeps the current session and revokes the others. A wrong current password gives `400 VALIDATION` on `fields.currentPassword`.

## Admin

Everything under `/api/v1/admin` is for managers only and lives behind the same sign-in as the board. Every write records one `audit_log` row in the same transaction. Lists are small enough to return whole, except order history and the audit log, which page with an opaque `cursor` (50 per page, newest first; the reply carries `nextCursor`, `null` on the last page).

Limits live in `packages/contract` so the forms and the API check the same rules: item name 1 to 40 characters, description up to 200, note up to 80, price ₱0 to ₱10,000, option price delta ₱0 to ₱1,000, stock 0 to 999.

New error codes:

| Code | When |
| --- | --- |
| `403 FORBIDDEN` | a barista calls an admin route |
| `409 EDIT_CONFLICT` | the `updatedAt` sent is not the row's current one; `details.current` is the row |
| `409 LAST_MANAGER` | the change would leave no active manager, or a manager tries to deactivate or demote themselves |
| `409 EMAIL_TAKEN` | another staff member has that email |
| `409 IN_USE` | archiving a menu group that still has active items; `details.items` names them |
| `409 ORDERS_AFFECTED` | an hours or closure change would leave booked orders outside opening time; `details.orders` lists them. Resend with `"confirm": true` to save anyway |

### Today

`GET /admin/today` drives the home page:

```json
{
  "date": "2026-11-28", "acceptingOrders": true,
  "orders": 42, "revenueCentavos": 812000, "unpaidCollected": 2, "open": 5,
  "soldOut": [{ "itemId": "cold-brew", "name": "Cold brew" }]
}
```

Revenue counts `collected` orders that are paid, by business date. `open` is `received`, `preparing` and `ready`. `orders` leaves out cancelled orders. `soldOut` is items marked sold out plus counted items at 0. `lowStock` is counted items with 1 to 3 left, fewest first: `[{ itemId, name, remaining }]`.

### Staff

| Endpoint | What |
| --- | --- |
| `GET /admin/staff` | Everyone, active or not: `id, name, email, role, isActive, createdAt, updatedAt`. |
| `POST /admin/staff` `{ name, email, role }` | Creates the account with a random password. Replies `{ staff, password }`; the password is shown once and never stored in plain text. |
| `PATCH /admin/staff/:id` `{ name?, email?, role?, isActive?, updatedAt }` | Email is lower-cased and unique. `isActive: false` revokes every session at once. `LAST_MANAGER` guards the last manager and yourself. |
| `POST /admin/staff/:id/reset-password` | Body `{ password? }`: the manager's chosen password (10+ characters), or a random one when left out. Replies `{ password }` once, revokes that person's sessions. Audited as `reset_password` without the value. |

### Menu

`GET /admin/menu` returns the customer menu's `groups` and `optionGroups`, plus every item, archived ones included. Each item has `isActive`, `position`, `updatedAt` and its `look` (the preset its colours match, or `null`). Items come grouped, active ones by position, then archived ones. The preset palette itself is `ITEM_LOOKS` in `packages/contract`, so it is not sent. Each item also has `stockQuantity` (null when not counted).

**Items.**

| Endpoint | What |
| --- | --- |
| `POST /admin/menu-items` | Body as below without `updatedAt`. The `id` slug is made from the name (`spanish-latte`, then `spanish-latte-2` on a clash) and never changes, even after a rename. New items go last in their group. |
| `PATCH /admin/menu-items/:id` | Any of the fields below, plus `updatedAt`. `isActive: false` archives, `true` restores. |
| `POST /admin/menu-items/:id/move` `{ "direction": "up" \| "down" }` | Moves an **active** item one place within its group, after renumbering the group 0, 1, 2… (so gaps left by archiving never make a move do nothing). Replies `{ items }`: every item of the group. No `updatedAt`, and the moved items' versions stay put, so an open edit form is not made stale. Moving past either end is a quiet no-op; an archived item is `400 VALIDATION` (restore it first). Audited as `move` with the `place` before and after. |

```json
{
  "groupId": "espresso", "name": "Spanish latte", "description": "…", "note": null,
  "basePriceCentavos": 18000, "look": "honey", "art": "cup", "coffeeRatio": 0.4,
  "icedOnly": false,
  "options": [{ "optionGroupId": "size", "defaultValueId": 1 }, { "optionGroupId": "milk", "defaultValueId": 5 }],
  "updatedAt": "2026-11-28T00:00:00.000Z"
}
```

`look` names a preset from `ITEM_LOOKS` in the contract: one `{ tone, stageBackground, stageInk }` set per name, taken from the colours the seeded menu already uses, so every existing item has a preset. Free hex values are refused. `art` is one of the fixed drawings. `isSoldOut` can also be sent (the board toggles it too; either counts as a change to the item's version). Limits: name 40, description 200 (required), note 80 (empty means none), price ₱0 to ₱10,000 in whole centavos, `coffeeRatio` 0 to 1 or `null`. The item's group, and every option and starting choice, must exist, and each starting choice must belong to its option. Moving an item to another group, or restoring it, puts it at the end of the group. `stockQuantity` (0 to 999, or `null` for not counted) can be sent on create and edit; leave it out of an edit to keep the live count, since sales change it all day. Audited as `create`, `update` (changed fields only, colours as the preset name), `archive` or `restore`. `options` replaces the item's option groups as a whole; each `defaultValueId` must belong to its group.

**Option prices.** The customer app draws exactly four options (size, temperature, milk, extra shot) with fixed choices, so for now only the existing choices can be edited. Creating option groups or choices, archiving or reordering them (the first draft of this plan) waits for a later slice that makes the customer app draw any option.

| Endpoint | What |
| --- | --- |
| `PATCH /admin/option-values/:id` `{ label?, priceDeltaCentavos?, updatedAt }` | Changes the label or the extra price (₱0 to ₱1,000, whole centavos). The `code` never changes. Stale is `EDIT_CONFLICT`. Checkout uses the new price at once, past orders keep theirs. In a switch (`toggle`) the first choice, the "off" one, must stay at 0 and the other must cost something, or the order would not write it down. Audited as `update` on `milk:oat`-style ids, changed fields only. |

**Menu groups.** Their `id` is made from the name, like an item's, and never changes.

| Endpoint | What |
| --- | --- |
| `POST /admin/menu-groups` `{ name, tagline }` | Name up to 30, tagline up to 120. Goes last in both orders. |
| `PATCH /admin/menu-groups/:id` `{ name?, tagline?, isActive?, updatedAt }` | `isActive: false` archives: refused with `409 IN_USE` and `details.items` while the group has active items. Restoring puts it last in both orders. An item cannot be added to, or restored into, an archived group (`400`, `fields.groupId`). Archived groups leave the customer menu. |
| `POST /admin/menu-groups/:id/move` `{ direction, list: "morning" \| "afternoon" }` | The two orders are separate. Renumbers the active groups in that list first, then swaps. Replies `{ groups }` (all of them). Versions are left alone. Archived groups cannot be moved. Audited as `move` with `morningPlace` or `afternoonPlace`. |

Edits reach customers within about a minute (the menu is refetched every 60 s) and the board within 30 s. The server prices every order fresh, so a cart built on old prices gets `PRICE_CHANGED`.

### Orders and customers

`GET /admin/orders?from=2026-11-01&to=2026-11-28&status=collected&paid=false&type=take-out&q=maria&cursor=…`

- `from` and `to` are business dates (default: today). All filters are optional.
- `q` matches the order number, the name (case-insensitive, contains) or the phone (normalized to `09…` first).
- Newest first by `placed_at`. Reply `{ orders: [...], nextCursor }`, each order in the staff order shape.

Paging is by order id (newest first), not by `placed_at`. `GET /admin/orders/:publicId` is one order with its full history, each event carrying the staff member's name.

`GET /admin/customers?phone=09171234567` is every order with that phone, newest first, with `{ orders, count, totalCentavos }` (`collected` and paid only in the total). Phones are cleared 30 days after an order ends, so the lookup only reaches that far; older orders keep the name but no phone.

Managers change order status with the board's `POST /staff/orders/:publicId/status` (cancel from any state before `collected`, with a reason, `shop_closed` included). The admin adds one action:

`DELETE /admin/orders/:publicId/payment` clears `payment_method` and `paid_at` (a mis-tapped "paid"). Works in any status. Audited as `unpay` with the old method. `collected` orders cannot be cancelled; there are no refunds.

### Reports

`GET /admin/reports/sales?from=2026-11-01&to=2026-11-28` (shop-local pickup days, both included, at most 31 days, worked out live from the orders):

```json
{
  "from": "2026-11-01", "to": "2026-11-28",
  "orders": 640, "revenueCentavos": 11520000,
  "unpaidCollected": [{ "publicId": "…", "number": "A5-K7P", "businessDate": "2026-11-27", "name": "Maria", "totalCentavos": 17000 }],
  "cancelled": [{ "reason": "no_show", "count": 6 }],
  "byPayment": [{ "method": "cash", "orders": 400, "revenueCentavos": 7000000 }, { "method": "gcash", "orders": 236, "revenueCentavos": 4520000 }],
  "byItem": [{ "itemId": "latte", "name": "Latte", "quantity": 210, "revenueCentavos": 3990000 }],
  "byHour": [{ "hour": 7, "orders": 88, "revenueCentavos": 1500000 }],
  "byDay": [{ "date": "2026-11-01", "orders": 22, "revenueCentavos": 396000 }]
}
```

- `orders` is orders that were not cancelled, whatever their state.
- `revenueCentavos` is **collected and paid** orders. `byPayment`, `byItem`, `byHour` and `byDay` use the same orders, so each adds up to `revenueCentavos`.
- `unpaidCollected` (up to 100, newest first) is collected orders nobody marked paid. They are not in the takings.
- `byItem` is best sellers first, with the item's current name. An item that is off the menu (no id) is listed under the name it sold as.
- `byHour` is the shop-local hour of **pickup**, for hours that had sales. `byDay` has a row for every day in the range.
- A range over 31 days, backwards, or with a bad date is `400 VALIDATION`.

`GET /admin/reports/sales.csv?from=…&to=…&kind=orders|items` returns `text/csv` (UTF-8 with a byte order mark so Excel reads it) as `sales-<kind>-<from>_<to>.csv`.

- `orders`: one row per order (every status) with date, number, type, name, pickup, status, cancel reason, total, payment method and paid time. Times are shop-local. **No phone numbers.**
- `items`: one row per best-seller line: item, quantity, revenue.
- Money is pesos with two decimals. A cell that starts with `=`, `+`, `-` or `@` gets a leading apostrophe, so a customer's name cannot run as a formula in a spreadsheet.
- The admin downloads it with `fetch` and a blob, since the token is a header and a plain link cannot send it.

### Shop hours and closures

`GET /admin/shop` is the shop settings (name, address, time zone, order prefix, slot length and lead time shown read-only), `acceptingOrders`, the week of opening hours (Sunday 0 to Saturday 6), every closure from today on, and `updatedAt`.

| Endpoint | What |
| --- | --- |
| `PUT /admin/opening-hours` `{ hours: [7 × { weekday, opensAt, closesAt, isClosed }], updatedAt, confirm? }` | Replaces the week; each weekday once, closing after opening (also for a closed day, whose times are kept). Versioned by the shop settings row, so a barista pausing orders also makes an open form stale (`EDIT_CONFLICT`, with the current shop in `details.current`). A week identical to the current one changes nothing and logs nothing. Audited as `update` on `week`, only the days that changed. |
| `POST /admin/closures` `{ date, reason, confirm? }` | Today or later only (`400`, `fields.date`). A date already closed is `409 IN_USE`. Reason 1 to 60 characters. Audited as `create`. |
| `DELETE /admin/closures/:date` | Today or later only; `404` when there is no such closure. Audited as `delete`. |

Hours apply from now on. **Booked orders are never cancelled for the manager.** Before saving, orders that are still to make or hand over (`received`, `preparing`, `ready`) with a pickup time from now on are checked against the new rules: an order is outside them when its day is closed (weekday or closure date), or its slot starts before opening or after one slot before closing (the same rule customers' pickup times follow). If any are, the answer is `409 ORDERS_AFFECTED` with `details.orders: [{ publicId, number, name, pickupAt, status }]` and nothing is saved. Send the same request again with `"confirm": true` to save anyway. For a closure only orders on that day count. The manager cancels each order they cannot serve from the Orders page, with the reason `shop_closed`.

### Audit

`GET /admin/audit?staffId=3&entity=menu_item&from=2026-11-01&to=2026-11-28&cursor=…` lists changes newest first: `{ id, at, staff: { id, name }, entity, entityId, action, before, after }`. Read-only.



## Polling rules

| Who | What | How often |
| --- | --- | --- |
| Customer | `GET /orders/:publicId` for each tracked order | every 15 s; stops at `collected` or `cancelled`, or 2 h after pickup |
| Customer | `GET /menu`, `GET /shop` | on tab focus and every 60 s while open |
| Staff board | `GET /staff/orders?since=` | every 5 s |
| Staff board | `GET /menu` (sold-out and stock panel) | every 30 s |
| Admin | `GET /admin/today` | every 60 s while the Today page is open; other pages load on open and after each save |

The board being open also keeps the free Render API awake during a shift. When the board sees a new `received` order, it plays a chime and flashes the tab title. Browsers only allow sound after a tap, so the board starts with a "Start shift" button.

Menu and shop are cached by TanStack Query and persisted to localStorage for 24 h, so a returning visitor sees the last menu instantly while it refreshes. The welcome screen renders without waiting for data; the menu stage waits for the first fetch. Checkout always uses live data, and the 409 codes catch stale prices.

## Frontend changes

- `VITE_ORDER_ENDPOINT` becomes `VITE_API_URL` (base URL).
- **TanStack Query** holds server state: menu, shop, slots and order polling (`refetchInterval`).
- **zustand + `persist`** holds client state: the cart, the order type and the order history, with versioned storage keys. It replaces `CartProvider`, `cartReducer`, `cartStorage`, `orderHistory` and `useOrderStatuses`. Saved cart lines are checked against the menu once it loads.
- `data/menu.ts`, `STAGE_COLORS`, the id checks in `pickVessel`, `pickupSlots.ts` and the hours constants in `time.ts` are deleted once the API serves them.
- A real `cancelled` state: the tracker shows a message per reason, the orders pill drops the order, and polling stops.
- The admin is a third Vite entry, `frontend/admin.html`, served at `/admin` (same rewrite rule as `/staff`, in dev, preview and Render). Plain tables and forms with its own `admin.css`, desktop-first and usable on a phone. Same sign-in and session store as the board; a barista who opens it sees "Managers only" and a link to the board.
- The staff board is a second Vite entry, `frontend/staff.html`, sharing the API client and the contract package (it has its own stylesheet). **As built (slice 5):** it is served at `/staff`; Vite does that rewrite in dev and preview, and the static host needs the same rule (Render: rewrite `/staff` to `/staff.html`, slice 6).

## Backend stack

Node 20+, Express 5, TypeScript, Drizzle ORM with drizzle-kit migrations, Postgres on Neon free, zod v4, helmet, express-rate-limit, pino-http. Env vars are validated with zod at boot. Migrations run at the start of the API's start command (Render's pre-deploy commands are paid-only), against Neon's direct connection when `MIGRATION_DATABASE_URL` is set. Tests use vitest and supertest against a real Postgres (docker compose locally, a service container in CI); price and slot logic also get pure unit tests. The root `package.json` becomes an npm workspace with `backend`, `frontend` and `packages/contract`.

## Build order

One feature branch and PR per slice. The frontend keeps working at every merge.

1. **Foundation.** Workspaces, `packages/contract`, Drizzle schema for the whole ERD, migrations (old `orders` table dropped), `npm run seed`, docker compose, vitest harness.
2. **Read APIs + frontend data switch.** `/menu`, `/shop`, `/pickup-slots`. TanStack Query and zustand on the frontend. Local menu and time data removed.
3. **Orders.** `POST /orders` with server pricing, idempotency and the 409s. `GET` and cancel by `publicId`. Checkout, tracker and cancelled UI on the frontend.
4. **Staff API.** Auth, sessions, `staff:create`, the board endpoints, sold-out and pause, phone cleanup.
5. **Staff board UI.** `staff.html`, new-order chime, "Done today" section.
6. **Deploy** (done: `render.yaml`, Neon, the production bundle, CI; see "Deploying" in the root README).
   Originally:  Neon database, `render.yaml` rewrite (build from the repo root, remove the Render DB), env vars, README updates.

### Admin build order

Branch `feature/admin`, cut from `feature/deploy`. The migration only adds columns, defaults, one cancel reason and the `audit_log` table, so it can be rolled back. Each slice is tested against a real Postgres and checked in the browser.

1. **Access and shell.** Role check (`403 FORBIDDEN`), `audit_log`, `admin.html` at `/admin` with sign-in and the Today page, staff management (create, edit, deactivate, reset password, last-manager rule), `POST /staff/me/password`, audit view.
2. **Menu items.** Create, edit, archive, restore, reorder, the look picker, `EDIT_CONFLICT`.
3. **Menu groups and option prices.** Menu groups (add, rename, morning and afternoon order, archive rule) and the price and label of the existing option choices. (Done.) Creating, archiving and reordering option groups and choices is moved to a later slice, 3b, after the customer app is made to draw any option.
4. **Stock.** `stock_quantity`, the order-time decrement and cancel restore, `NOT_ENOUGH_STOCK`, the board's count control, "Only N left" on the menu. (Done.)
5. **Orders and customers.** History with filters, search and cursor, order detail, customer lookup by phone, undo payment, `shop_closed`. (Done.)
6. **Reports.** Sales report, the two CSV exports. (Done.)
7. **Hours and closures.** Weekly hours and closures with `ORDERS_AFFECTED`. (Done.)

The first manager in production comes from `npm run staff:create -- --role manager`.

## Out of scope

Customer accounts, profiles and loyalty, push notifications to closed pages, SSE or WebSockets, per-slot capacity limits, online payment and refunds, editing order lines after placing, ingredient stock (milk, beans), automatic daily stock reset, photo uploads, drag-and-drop reordering, forced password change on first sign-in, creating, archiving or reordering option groups and choices (waits for a customer app that draws any option, slice 3b), editing slot length, lead time or order prefix in the admin, OpenAPI docs.
