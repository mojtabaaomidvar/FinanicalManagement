# KhanehYar PWA 0.23.0 — approved robot and refresh

Owner approval on 2026-12-06: «عالی شد، انتشار و نصبش رو انجام بده» after delivery of `KY032-dev-63d282cf8395` / approved source `2d22237fc190ab8b8cbcd127f011e901e42c8cb2` to computer and real-phone URL.

This release ports only the approved pull-to-refresh transition, optional threshold haptic, 400ms release hold, sculpted 64px unframed assistant with fixed notification-width touch lane, upper quick actions and clear navigation. Release version and history are the only additional visible content. Persian/RTL, reduced motion, copy-editor coverage and existing callbacks remain intact.

Baseline: official/installed PWA v0.22.2 at `032183477ec43d8d78e6898f6cc2614abb0b8f83`, manifest SHA-256 `96d03380e53fee22a1e1a257616f9c2bc533dbbf4991aeab8afe1169efcc989d`. The installer requires its exact completed receipt and full PWA inventory. API source contract 0.15.0, schema `0043_notification_openings`, management 0.4.4, credentials, TOTP identity, uploads, financial history, runtime, nginx and dependencies are preserved. No migration or service restart is required.

Use only the checksum-pinned immutable v0.23.0 installer and matching archive. Existing lifecycle helpers provide canonical locks, protected backups, same-filesystem staging/swap, durable journal and same-release resume. Never overwrite published assets, rerun an uncertain installation without reading its receipt, or restore a database automatically.

The exact final-version fixture preview must be delivered under KY-024 before production execution, with computer/phone access instructions and build identity. Automated browser checks do not claim physical-phone, Safari or hardware-vibration testing. Record publication, preview delivery and independently verified installation separately in the shared feature bank.
