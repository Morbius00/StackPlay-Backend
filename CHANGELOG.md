# Changelog

The website and the API share one version number. To release: raise it in both repositories
(`npm version patch --no-git-tag-version`, or `minor` for new features), add a section here, and push.

## 1.4.0 (2026-12-26)

- `POST /visit` counts a browser once a day (migration 0007, table `visits`): a random id, the day and the account if signed in. No address, name or page is kept. Rate limited.
- Visitor totals are available only on a local development server and in `npm run insights`, never on the live server.

## 1.3.0 (2026-12-26)

- Crisis mode API: `/crisis` records the incidents a person has solved with their best score and time (migration 0006, table `crisis_solves`).
- `POST /coach/ask`: a question from the crisis room, answered by the coach without storing anything.
- Crisis mode is proprietary and excluded from the open-source licence (see LICENSE-CRISIS.md).

## 1.2.1 (2026-12-26)

- Open source under the GNU AGPL-3.0 with a credit notice (LICENSE and NOTICE). No API changes.

## 1.2.0 (2026-12-26)

- Thirteen more preset architectures and their scenarios in the catalogue.

## 1.1.1 (2026-12-25)

- No API changes; released together with the website.

## 1.1.0 (2026-12-25)

- `POST /coach/build`: Stacky plans an architecture from a description.
- Password reset, branded emails, and Brevo for sending them.
- Component groups.
- Database indexes (migrations 0004 and 0005) and connection pooling.
- `/health` reports the version.

## 1.0.0

- Accounts, designs, sharing, live editing, the preset catalogue, contact form and the AI coach.
