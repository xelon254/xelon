export class ZetuPayConfigurationError extends Error {
  readonly variable: string;

  constructor(variable: string) {
    super(`Missing required ZetuPay environment variable: ${variable}`);
    this.name = "ZetuPayConfigurationError";
    this.variable = variable;
  }
}
