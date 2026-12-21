# KhanehYar PWA 0.38.1 — Bank SMS transfers and section marks

## Scope

PWA-only patch release based on the installed and verified PWA 0.38.0 source `87735558212ea2c1c474213e692ecd2fe7f14db9`.

- **KY-135:** outgoing bank-transfer SMS can be recorded as a transfer, with distinct source and destination accounts. For bank-to-bank transfers the existing fee controls remain available. SMS database rows keep the existing `expense|income|null` contract; the PWA classifies transfer intent from raw text.
- **KY-136:** each section's decorative icon is in the page-body background layer behind content and outside the header.
- Management web `0.4.5`, API source contract `0.20.0`, schema `0047_meal_images`, Android and site remain unchanged. No database migration is included.

## Local verification

Recorded in `verification.json` after candidate verification. Official installation remains separate from publication. The owner must receive and test the exact desktop/mobile preview under KY-024 before any VNC installation handoff.
