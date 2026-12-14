#!/usr/bin/env bash
set -euo pipefail

# بناء ملف تنفيذي مستقل لمحرك الذكاء الاصطناعي المحلي Tars POS (بدون حاجة لتثبيت Python عند العميل)
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$SCRIPT_DIR"

PYTHON_BIN="./.venv/bin/python"
if [ ! -x "$PYTHON_BIN" ]; then
  PYTHON_BIN="python3"
fi

echo "🔨 جاري تثبيت PyInstaller (إذا لم يكن مثبتاً) وبناء tars-ai-engine..."
"$PYTHON_BIN" -m pip install --quiet pyinstaller
"$PYTHON_BIN" -m PyInstaller --onefile --clean --name tars-ai-engine main.py

echo "✅ تم إنشاء الملف التنفيذي المستقل في: $SCRIPT_DIR/dist/tars-ai-engine"
