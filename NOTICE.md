# Notice

This project is based on **mail-tracker** by **Samrath Reddy**
(https://github.com/samrathreddy/mail-tracker), licensed under the GNU Affero General Public
License v3.0. It is a rewrite of that code and remains under the same licence: see `LICENSE`.

The Gmail page selectors in `extension/src/gmail/selectors.ts` are taken from **gmail.js**
1.1.17 by Kartik Talwar and contributors (https://github.com/KartikTalwar/gmail.js, MIT licence).

Changes from the original, in short:
- The Worker storage moved from KV to D1.
- Opens are classified (real, self, scanner/bot, mail proxy, Apple privacy prefetch).
- Tracking ids are opaque and random (128 bits).
- Click tracking is added, using sealed tokens.
- The extension and all tests are new.
