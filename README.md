# Deloitte Experience Agent

Chrome extension prototype for the Deloitte South Asia careers portal.

It runs on:

```text
https://southasiacareers.deloitte.com/go/Deloitte-India/718244/
```

## What it does

- Finds job links on the visible listing page.
- Fetches each job detail page in the background.
- Extracts explicit experience requirements from the job description HTML.
- Adds an experience badge next to each job.
- Lets you hide jobs above a selected experience threshold.
- Can scan all Deloitte India listing pages on demand and show matching roles as links.
- Saves the latest all-pages scan locally in Chrome and provides a separate results page plus CSV export.
- Marks jobs as `Check JD` when the extension cannot confidently detect a supported experience pattern.

## Install locally

1. Open Chrome.
2. Go to `chrome://extensions`.
3. Enable `Developer mode`.
4. Click `Load unpacked`.
5. Select this folder:

```text
deloitte-experience-agent
```

6. Open the Deloitte India listing page.

## Notes

This is intentionally not using Selenium, Playwright, or a VPS. The current Deloitte page exposes the listing and job descriptions as plain HTML, so a content script can do the useful work directly in the browser.

The extractor prioritizes explicit year ranges such as `2-4 years`, `3-4+ years`, `3 to 5 years`, `2+ years`, or `minimum 4 years` before considering fresher words. When years are absent or the text format is unsupported, it shows `Check JD` instead of guessing.

The `0` filter treats roles starting at zero, such as `0-1 years` or `0-2 years`, as fresher-friendly.
