#!/usr/bin/env bash
set -euo pipefail

echo "=== [1/3] تشغيل اختبارات Rust (validations + ai_engine + financial_validator) ==="
cargo test --offline --manifest-path src-tauri/Cargo.toml

echo "=== [2/3] تشغيل اختبارات Python (pytest) ==="
if [ -x ai-engine/.venv/bin/pytest ]; then
  ai-engine/.venv/bin/pytest -v ai-engine/test_main.py
else
  python3 -m pytest -v ai-engine/test_main.py
fi

echo "=== [3/3] فحص TypeScript (tsc --noEmit) ==="
npm run typecheck

echo "✅ جميع فحوصات ما قبل الإصدار لنظام Tars POS اجتازت بنجاح!"
