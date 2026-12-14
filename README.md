# Coast Happenings

A community events calendar for Slidell, Waveland, Bay St. Louis, Hancock County, Pass Christian, Long Beach, Gulfport and Biloxi.

- `data/manual-events.json`: events added by hand. Each one links to its original listing.
- `data/sources.json`: calendar feeds. A feed is only read once `enabled` is true, which should only happen when its owner offers it openly or has said yes. The updater also checks robots.txt and skips any feed it disallows.
- `scripts/build.mjs`: merges both into `site/events.json`, dropping past events. No packages needed.
- `.github/workflows/update.yml`: runs the build every morning and on each change, then publishes `site/` to GitHub Pages.

Seasonal touch: falling snow from December 1 to January 5, Mardi Gras confetti from January 6 to Fat Tuesday. Visitors can turn it off, and it stays off for anyone whose device asks for reduced motion.
