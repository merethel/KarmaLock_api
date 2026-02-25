import jwt from "jsonwebtoken";
import type { Secret, SignOptions } from "jsonwebtoken";
import { mustGetEnv } from "./env.ts";

const JWT_SECRET: Secret = mustGetEnv("JWT_SECRET");
const JWT_EXPIRES_IN = (process.env.JWT_EXPIRES_IN ||
  "7d") as SignOptions["expiresIn"];

export type JwtClaims = { sub: string };

export function signAccessToken(userId: string) {
  return jwt.sign({ sub: userId }, JWT_SECRET, { expiresIn: JWT_EXPIRES_IN });
}

export function verifyAccessToken(token: string): JwtClaims {
  return jwt.verify(token, JWT_SECRET) as JwtClaims;
}
