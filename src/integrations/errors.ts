export type IntegrationErrorCode =
  | "CONFIG_MISSING"
  | "UNAUTHORIZED"
  | "FORBIDDEN"
  | "NOT_FOUND"
  | "RATE_LIMITED"
  | "TIMEOUT"
  | "PAYLOAD_TOO_LARGE"
  | "BAD_REQUEST"
  | "UPSTREAM_UNAVAILABLE"
  | "UPSTREAM_ERROR"
  | "UNKNOWN";

export class IntegrationError extends Error {
  readonly name = "IntegrationError";
  constructor(
    message: string,
    public readonly integration: string,
    public readonly code: IntegrationErrorCode,
    public readonly upstreamStatus?: number,
    public readonly detail?: string,
  ) {
    super(message);
  }
}

export function integrationErrorToHttpStatus(code: IntegrationErrorCode): number {
  switch (code) {
    case "CONFIG_MISSING":
      return 500;
    case "UNAUTHORIZED":
      return 502;
    case "FORBIDDEN":
      return 502;
    case "NOT_FOUND":
      return 502;
    case "RATE_LIMITED":
      return 503;
    case "TIMEOUT":
      return 504;
    case "PAYLOAD_TOO_LARGE":
      return 413;
    case "BAD_REQUEST":
      return 502;
    case "UPSTREAM_UNAVAILABLE":
      return 503;
    case "UPSTREAM_ERROR":
      return 502;
    default:
      return 502;
  }
}

