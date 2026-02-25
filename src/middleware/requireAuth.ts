import { NextFunction, Request, Response } from "express";
import { httpResponse } from "../lib/httpResponse.ts";
import { verifyAccessToken } from "../lib/jwt.ts";

export type AuthedRequest = Request & { userId?: string };

export function requireAuth(req: AuthedRequest, res: Response, next: NextFunction) {
  try {
    const header = req.headers.authorization;

    if (!header || !header.startsWith("Bearer ")) {
      return httpResponse(401, "Missing or invalid Authorization header", {}, res);
    }

    const token = header.slice("Bearer ".length).trim();
    const claims = verifyAccessToken(token);

    req.userId = claims.sub;
    return next();
  } catch (error) {
    return httpResponse(401, "Invalid or expired token", {}, res);
  }
}