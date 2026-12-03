# Group 8 Lecture Attendance

This QR attendance prototype is for Group 8's CSC4306 project at Northwest University Kano. Lecturers open a timed session for a course they teach and display its QR code. Enrolled students scan it with their phone camera, sign in, and check in. The lecturer's attendance list updates without a page reload.

## Run locally

Use Node.js 22.13 or later and npm.

```sh
npm ci
cp .env.example .env
```

Fill in these three entries in `.env`. Use a different password for each account, between 12 and 128 characters.

| Account | Password setting |
| --- | --- |
| `lecturer` | `DEMO_LECTURER_PASSWORD` |
| `student` | `DEMO_STUDENT_PASSWORD` |
| `student2` | `DEMO_SECOND_STUDENT_PASSWORD` |

Leave `TURSO_DATABASE_URL` and `TURSO_AUTH_TOKEN` blank for a local run. The default database file is `data/attendance.sqlite`. Keep `.env` private.

```sh
npm run seed
npm start
```

The seed command creates both demo courses and their enrollments. You can rerun it after changing a demo password. It updates the passwords and reuses the existing courses and enrollments.

Open [http://localhost:3000](http://localhost:3000).

## Demo the flow

Use your local setup or open the [hosted demo](https://group8-qr-attendance.vercel.app). The seed data gives the lecturer two courses so you can check both successful attendance and enrollment restrictions.

| Course | Enrolled demo students |
| --- | --- |
| `CSC4306` Net Centric Computing | `student`, `student2` |
| `DEMO101` QR Practice | `student2` |

1. Sign in as `lecturer`, select `CSC4306`, and open a session.
2. Scan the QR code on a phone or open the check-in link in a separate browser profile. Sign in as `student`, select **Record my attendance**, and confirm the lecturer's list shows one record.
3. Close the session. Reopen the link as `student` to check that the confirmation still appears. Open it as `student2` to see the closed check-in message.
4. Open a fresh session for `DEMO101`. Try the link as `student` and confirm it is unavailable. Try it as `student2` and record attendance.

For a local phone demo, connect both devices to the same Wi-Fi network. Set `PUBLIC_ORIGIN` to the computer's LAN address and port, such as `http://192.168.1.20:3000`, and restart the app. Open that address on the lecturer's device before generating the QR code. If the camera cannot scan it, open the check-in link directly.

The QR link stops accepting check-ins when time runs out or the lecturer closes the session. While it's open, an enrolled student can use a forwarded link from outside the classroom.

## API and data

Open Swagger UI at `/docs`. To try an endpoint that requires sign-in, first send `POST /api/auth/login` to set the session cookie. The OpenAPI description is at `public/openapi.yaml`.

SQLite stores users, courses, enrollments, attendance sessions, attendance records, and login sessions. The attendance record's primary key prevents duplicate check-ins for the same student and session. The API checks course ownership, enrollment, and session expiry on the server. Passwords are salted and hashed with scrypt.

Run `npm test` to check sign-in and sign-out, permissions by role and enrollment, QR generation, simultaneous check-ins, and check-in attempts after a session closes or expires.

The signed-in lecturer dashboard and student check-in page each scored 100 in a local Lighthouse 13.6.0 accessibility audit. A separate Chromium test decoded the QR image, recorded attendance in a mobile viewport, and verified that the lecturer's list updated.

## Deploy on Vercel

Connect a Turso database and set `TURSO_DATABASE_URL` and `TURSO_AUTH_TOKEN` in the Vercel project. Run `npm run seed` once with those values and the three demo password variables. The seed script creates the schema, accounts, and course in the hosted database. The app uses the production domain for QR links. Set `PUBLIC_ORIGIN` if you want to use a different public HTTPS origin.

After deploying, open `/health` and run through the demo with both roles. The hosted database keeps attendance records across deployments.

## Deploy on a Node.js host

Use a Node.js host with HTTPS and a persistent disk for SQLite. Set `NODE_ENV=production` and use the port supplied by the host. Set `PUBLIC_ORIGIN` to the public HTTPS origin and `DB_PATH` to a writable path on the persistent disk.

If the host uses a reverse proxy, set `TRUST_PROXY_HOPS` to the number of trusted hops and route all traffic to the app through that proxy. Run `npm ci`, set the demo password environment variables, then run `npm run seed` and `npm start`. The health endpoint is `/health`.
