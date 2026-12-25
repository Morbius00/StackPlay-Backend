# Changelog

The website and the API share one version number. To release: raise it in both repositories
(`npm version patch --no-git-tag-version`, or `minor` for new features), add a section here, and push.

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
