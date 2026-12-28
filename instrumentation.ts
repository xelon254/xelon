export async function register(): Promise<void> {
  if (process.env.NEXT_RUNTIME !== "nodejs") {
    return;
  }
  const { assertNowPaymentsStartupConfig } = await import(
    "./lib/payments/nowpayments/config"
  );
  assertNowPaymentsStartupConfig(process.env);
}
