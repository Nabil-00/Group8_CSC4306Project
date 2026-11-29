# Group 8 Lecture Attendance

CSC4306 QR code lecture attendance prototype for Northwest University Kano. Lecturers open a timed session for an assigned course and display its QR code. Enrolled students scan the code with their phone camera, sign in, and record their attendance. The lecturer sees the list update without reloading.

## Run locally

Use Node.js 22.13 or later and npm.

```sh
npm ci
cp .env.example .env
```

Set three different demo passwords in `.env`, using at least 12 characters each. The seeded usernames are `lecturer`, `student`, and `student2`. Both students are enrolled in the demo CSC4306 course.

```sh
npm run seed
npm start
```

Open [http://localhost:3000](http://localhost:3000). For a second browser on the same Wi-Fi network, set `PUBLIC_ORIGIN` to the development machine's LAN address and port, restart the app, and open that same address on both devices.

## Demo the flow

1. Sign in as `lecturer` and open a session for CSC4306.
2. Open the check-in link in a separate browser profile or scan the QR code from a phone that can reach the server.
3. Sign in as `student`, select **Record my attendance**, and check that the lecturer's list updates.
4. Close the session, then use the original link as `student2` to verify that a new check-in is blocked.

The QR link expires at the selected deadline or when the lecturer closes the session. It can be forwarded during that window, so the prototype establishes enrolled-account check-in rather than physical presence.

## API and data

Swagger UI is available at `/docs`. Send `POST /api/auth/login` first to set the sign-in cookie before trying authenticated endpoints. The OpenAPI description is at `public/openapi.yaml`.

SQLite stores users, courses, enrollments, attendance sessions, attendance records, and login sessions. The attendance record's primary key prevents duplicate check-ins for the same student and session. The API checks course ownership, enrollment, and session expiry on the server. Passwords are salted and hashed with scrypt.

Run `npm test` for API integration tests covering sign-in, role and enrollment checks, QR generation, concurrent check-ins, closed and expired sessions, and sign-out.

The signed-in lecturer dashboard and student check-in page each scored 100 in a local Lighthouse 13.6.0 accessibility audit. A separate Chromium test decoded the QR image, recorded attendance in a mobile viewport, and verified that the lecturer's list updated.

## Deployment settings

Use a Node.js host with HTTPS and a persistent disk for SQLite. Configure `NODE_ENV=production`, `PUBLIC_ORIGIN` to the public HTTPS origin, and `DB_PATH` to a writable path on the persistent disk. Use the port supplied by the host. If the host places the app behind a reverse proxy, set `TRUST_PROXY_HOPS` to the number of trusted hops and keep the app reachable only through that proxy. Run `npm ci`, seed with the demo password environment variables, and start with `npm start`. The health endpoint is `/health`.
