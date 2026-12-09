# Jobdar User Guide

This guide is for people using an already-installed Jobdar. To install it, see
[INSTALL.md](INSTALL.md).

## 1. Sign in

Open your Jobdar address and log in, or choose **Register** to create an account
(if the administrator allows it). Each user has a private profile, matches, saved
jobs and applications.

## 2. Build your profile (do this first)

Match scores come from your skills, so a good profile gives good results.

1. Go to **Profile**.
2. **Upload your resume (PDF)**, by drag-and-drop or the file picker. The AI reads it and
   fills in skills, experience and education. Review everything and click **Save**.
   Resumes are processed with the AI service configured by your administrator.
3. Add missing skills, links (LinkedIn, GitHub, portfolio), work authorization, and
   relocation preferences.
4. The completeness indicator shows what is still missing.

## 3. Set preferences

In **Preferences**, choose the locations or states you would work in (remote options are
also available). Jobs outside them are filtered out when new postings are
imported. Leave blank to see everything.

## 4. The dashboard

Each card shows title, company, location, match score, and salary when known.
Salary labelled *estimate* was inferred by AI, not stated in the posting.

| Button | What it does |
|---|---|
| **Save** | Bookmarks the job; it stays on the dashboard with a badge and appears under *Saved*. |
| **Hide** | Removes it permanently from your dashboard. |
| **Apply** | Moves it to *Applied* and tracks it. |

Use the search box, filters and sort options at the top to narrow the list. Click a card
for the full posting.

## 5. Job detail

- Read the formatted description and see which of your skills matched or are missing.
- **Refresh from source** re-fetches the latest description and pay from the original link.
- **Cover letter**: generates a letter tailored to the job and your profile.
- **Resume advice**: shows what to emphasize, keywords to add *only if true*, and suggested
  rewrites. Never claim skills you do not have.
- **Apply** opens the original posting so you can submit there.
- **Dismiss** hides the job and returns you to the dashboard.

Generated text is cached for 7 days; click **Regenerate** for a fresh version.

## 6. Saved jobs

The **Saved** page lists bookmarks. You can apply from there, remove them, or import a
posting by pasting its URL.

## 7. Tracking applications

The **Applied** page is a small CRM:

- **Status**: move each application through your pipeline (Applied, Interviewing, Offer, Rejected).
- **Notes**, **recruiter** and **hiring manager** contact details, and the
  **last contact date** (follow-up badges flag stale applications).
- **Interviews**: add dates with start/end times; the calendar panel shows a daily
  7 AM–5 PM schedule.
- **Stats**: response rates by company and by source.
- **Remove** takes a job off the list and hides it so it never returns to your dashboard.

Click **Edit**, change fields, then **Save**. Nothing is stored until you save.

## 8. Auto-apply (if your administrator enabled it)

Select a job and start an automated application. A live viewer streams progress and
screenshots. Review the filled form and confirm before anything is submitted. It works
on open forms; sites requiring accounts may stop and hand control back to you. Always
check answers for accuracy.

## 9. Tips

- Re-upload your resume after big changes; skills drive scores.
- Scores of 60+ get an additional AI re-score, so they are the most reliable.
- If too many irrelevant jobs show up, ask your administrator to narrow
  `JOB_KEYWORDS` / `JOB_TITLE_PATTERN`.
- Dark/light theme toggle is in the top bar.

## 10. Administrators

Admins configure the job field and secrets in `.env`
([docs/CONFIGURATION.md](docs/CONFIGURATION.md)), trigger scrapes
([docs/USAGE.md](docs/USAGE.md)), and manage users. See [docs/SECURITY.md](docs/SECURITY.md)
before exposing the app beyond your own machine.
