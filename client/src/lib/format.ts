export function formatQuantity(value: number | null | undefined): string {
  return Number(value ?? 0).toLocaleString("en-US", {
    maximumFractionDigits: 2,
  });
}

export function formatMoney(value: number | null | undefined): string {
  return Number(value ?? 0).toLocaleString("en-US", {
    style: "currency",
    currency: "USD",
  });
}
