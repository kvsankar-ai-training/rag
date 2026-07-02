# ADR-PDFLIB: Use unpdf for offline PDF-to-Markdown conversion

- Status: Accepted
- Decision id: DEC-PDFLIB
- Related: srs-rag.md FR-PDF-DETECTTEXT, FR-PDF-WRITEMD, FR-PDF-SKIPNOTEXT, NFR-PDF-OFFLINE

## Context

The corpus should be able to include text-based PDFs. The pipeline already
indexes Markdown, so the simplest path is to convert PDFs to Markdown before
indexing. The conversion must stay fully offline (no network, no cloud OCR) to
honour the offline-first constraint, and it must run on Node.js 18+ without
native addons that complicate a teaching setup.

Options considered: `pdf-parse` (unmaintained, relies on `pdf.js` internals),
`pdfjs-dist` directly (heavier API surface), native `poppler`/`pdftotext`
(external binary, platform-specific), and `unpdf` (a maintained pure-JS wrapper
over a serverless build of pdf.js).

## Decision

Use `unpdf` in a separate `convert-pdf` step (COMP-PDF / IFACE-PDFCONVERT) that
extracts text and writes a sibling `.md` file. Detect PDFs with no extractable
text (e.g. scanned images) and skip them with a reported reason rather than
writing an empty file. Do not attempt OCR.

## Consequences

- Pure-JS, offline, no native addons — fits the teaching and offline constraints.
- Scope is limited to text-based PDFs; scanned PDFs are explicitly out of scope.
- Extraction can drop layout or produce noisy text; the learner reviews the
  generated Markdown before indexing (RISK-PDFFIDELITY).
- The indexer is unchanged: converted `.md` is treated like any corpus document.
