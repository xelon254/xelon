import { clsx, type ClassValue } from "clsx";
import { twMerge } from "tailwind-merge";

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

const priceFormatters = new Map<number, Intl.NumberFormat>();

export function formatPrice(value: number, precision: number): string {
  let formatter = priceFormatters.get(precision);
  if (!formatter) {
    formatter = new Intl.NumberFormat("en-US", {
      minimumFractionDigits: precision,
      maximumFractionDigits: precision,
    });
    priceFormatters.set(precision, formatter);
  }
  return formatter.format(value);
}

export function formatMoney(value: number, fractionDigits = 2): string {
  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
    minimumFractionDigits: fractionDigits,
    maximumFractionDigits: fractionDigits,
  }).format(value);
}

export function formatSignedMoney(value: number, fractionDigits = 2): string {
  if (Math.abs(value) < 0.005) {
    return formatMoney(0, fractionDigits);
  }
  return `${value > 0 ? "+" : "-"}${formatMoney(Math.abs(value), fractionDigits)}`;
}

export function formatSignedPercent(value: number, fractionDigits = 2): string {
  const sign = value > 0 ? "+" : "";
  return `${sign}${value.toFixed(fractionDigits)}%`;
}

export function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isUuid(value: string): boolean {
  return UUID_PATTERN.test(value);
}

const dateTimeFormatter = new Intl.DateTimeFormat("en-GB", {
  dateStyle: "medium",
  timeStyle: "short",
});

const dateFormatter = new Intl.DateTimeFormat("en-GB", {
  dateStyle: "medium",
});

function formatDateValue(
  value: string | null | undefined,
  formatter: Intl.DateTimeFormat,
): string {
  if (!value) {
    return "—";
  }
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "—" : formatter.format(date);
}

export function formatDateTime(value: string | null | undefined): string {
  return formatDateValue(value, dateTimeFormatter);
}

export function formatDate(value: string | null | undefined): string {
  return formatDateValue(value, dateFormatter);
}

const MPESA_RECEIPT_PATTERN = /^[A-Z0-9]{8,12}$/;

export function normalizeMpesaReceipt(value: unknown): string {
  return typeof value === "string"
    ? value.replace(/\s+/g, "").toUpperCase()
    : "";
}

export function isValidMpesaReceipt(value: string): boolean {
  return MPESA_RECEIPT_PATTERN.test(value);
}
