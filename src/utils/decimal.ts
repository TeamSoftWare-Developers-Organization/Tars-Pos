/**
 * وحدة الحسابات العشرية الدقيقة (Exact Scaled BigInt Math) لنظام Tars POS
 * تتعامل مع أعمدة numeric(14, 2) للمبالغ المالية و numeric(12, 3) للكميات الكسرية (مثل لترات الزيوت)
 * لتجنب أي أخطاء فاصلة عائمة (Floating-Point Precision Errors) ومطابقة نتائج rust_decimal تماماً.
 */

export type DecimalInput = string | number | bigint;

/**
 * تحويل قيمة نصية أو رقمية إلى عدد صحيح مُكبَّر (Scaled BigInt) بعدد خانات عشرية محدد (scale)
 * مع تقريب النصف للأعلى (Half-Up Rounding) للخانات الزائدة.
 */
export function toScaled(value: DecimalInput, scale: number): bigint {
  if (typeof value === "bigint") {
    return value * 10n ** BigInt(scale);
  }

  const raw = String(value).trim();
  if (!/^[+-]?\d+(\.\d+)?$/.test(raw)) {
    throw new Error(`قيمة عشرية غير صالحة: '${value}'`);
  }

  const negative = raw.startsWith("-");
  const unsigned = raw.replace(/^[+-]/, "");
  const [intPart = "0", fracPart = ""] = unsigned.split(".");

  const paddedFrac = fracPart.padEnd(scale + 1, "0");
  const mainFrac = paddedFrac.slice(0, scale);
  const roundDigit = Number(paddedFrac[scale] ?? "0");

  let result =
    BigInt(intPart) * 10n ** BigInt(scale) +
    (scale > 0 ? BigInt(mainFrac || "0") : 0n);

  if (roundDigit >= 5) {
    result += 1n;
  }

  return negative ? -result : result;
}

/**
 * تنسيق قيمة Scaled BigInt كنص عشري ثابت الخانات مناسب لـ PostgreSQL numeric (مثلاً "1500.00" أو "4.500")
 */
export function formatScaled(scaled: bigint, scale: number): string {
  const negative = scaled < 0n;
  const abs = negative ? -scaled : scaled;
  const factor = 10n ** BigInt(scale);
  const intPart = abs / factor;
  if (scale === 0) {
    return `${negative ? "-" : ""}${intPart.toString()}`;
  }
  const fracPart = (abs % factor).toString().padStart(scale, "0");
  return `${negative ? "-" : ""}${intPart.toString()}.${fracPart}`;
}

// ==========================================
// دوال مساعدة للمبالغ المالية (Scale = 2 -> قروش/فلسات)
// ==========================================

export function toCents(val: DecimalInput): bigint {
  return toScaled(val, 2);
}

export function fromCents(cents: bigint): string {
  return formatScaled(cents, 2);
}

// ==========================================
// دوال مساعدة للكميات المخزنية (Scale = 3 -> مليلترات/أجزاء الألف)
// ==========================================

export function toMillis(val: DecimalInput): bigint {
  return toScaled(val, 3);
}

export function fromMillis(millis: bigint): string {
  return formatScaled(millis, 3);
}

/**
 * ضرب كمية (scale=3) × سعر وحدة (scale=2) وإرجاع المبلغ بالـ Cents (scale=2) مع تقريب Half-Up دقيق
 */
export function multiplyQtyByPriceToCents(qtyMillis: bigint, unitPriceCents: bigint): bigint {
  // حاصل الضرب له scale = 5، نقسم على 1000 للوصول إلى scale = 2 مع تقريب النصف للأعلى
  const productScale5 = qtyMillis * unitPriceCents;
  const negative = productScale5 < 0n;
  const abs = negative ? -productScale5 : productScale5;
  const rounded = (abs + 500n) / 1000n;
  return negative ? -rounded : rounded;
}

/**
 * توليد رقم مرجعي فريد للمستندات والقيود المحاسبية (مثال: JE-20261213-849201)
 */
export function generateReferenceCode(prefix: string): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, "0");
  const d = String(now.getDate()).padStart(2, "0");
  const rand = String(Math.floor(100000 + Math.random() * 900000));
  return `${prefix}-${y}${m}${d}-${rand}`;
}
