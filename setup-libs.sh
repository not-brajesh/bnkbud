#!/bin/bash
# Optional: Downloads local offline OCR & QR scanner libraries into ./libs/
# Run once with internet so photo OCR & fallback QR scanning work in 100% airplane mode.
set -e
mkdir -p libs

echo "Downloading Tesseract.js v5 (offline photo OCR)..."
curl -fsSL "https://cdn.jsdelivr.net/npm/tesseract.js@5/dist/tesseract.min.js" -o libs/tesseract.min.js

echo "Downloading English OCR traineddata (~4 MB)..."
curl -fsSL "https://tessdata.projectnaptha.com/4.0.0_fast/eng.traineddata.gz" -o libs/eng.traineddata.gz

echo "Downloading jsQR (fallback camera QR scanner)..."
curl -fsSL "https://cdn.jsdelivr.net/npm/jsqr@1.4.0/dist/jsQR.min.js" -o libs/jsqr.min.js

echo "Done! All offline libs saved inside ./libs/."
