# Bundled risk vocabulary attribution

This application bundles transformed vocabulary from:

- **houbb/sensitive-word-data** — <https://github.com/houbb/sensitive-word-data>, Apache License 2.0. The complete upstream license is preserved in `houbb-LICENSE.txt`.
- **konsheng/Sensitive-lexicon** — <https://github.com/konsheng/Sensitive-lexicon>, MIT License. The complete upstream copyright and permission notice is preserved in `konsheng-LICENSE.txt`.

`manifest.json` records the exact upstream revisions, file paths and SHA-256 hashes. `scripts/update-risk-lexicons.mjs` produces the bundled data with whitespace trimming, UTF-8 BOM removal, Unicode NFKC/lowercase normalization, validation and deduplication. Entries longer than 80 code points, control characters, and entries without letters or numbers are discarded. Upstream allowlists, tagging metadata and stopword lists are not imported. Matching treats entries as literal strings, never executable code or regular expressions.

The combined vocabulary is an independent, general-purpose offline aid. It is not Bilibili's moderation list, nor does it establish that a message is permitted. Local project additions and user edits remain separate from these upstream data snapshots.
