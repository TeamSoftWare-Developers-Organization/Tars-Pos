export const CURRENCY_CODE = "LYD";
export const CURRENCY_SYMBOL = "د.ل";
export const CURRENCY_DECIMALS = 3;

export function formatCurrency(value: string | number | null | undefined, decimals = CURRENCY_DECIMALS): string {
  const num = typeof value === "number" ? value : Number(value ?? 0);
  if (!Number.isFinite(num)) return `0.${"0".repeat(decimals)} ${CURRENCY_SYMBOL}`;
  return `${num.toFixed(decimals)} ${CURRENCY_SYMBOL}`;
}
