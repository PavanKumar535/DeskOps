
import jwt, { SignOptions } from "jsonwebtoken";
import { AuthenticatedUser } from "../types/express";

const JWT_EXPIRES_IN = "24h";
const JWT_ALGORITHM = "HS256" as const;


function getJwtSecret(): string {
  const secret = process.env.JWT_SECRET;

  if (!secret) {
    if (process.env.NODE_ENV === "production") {
      throw new Error(
        "FATAL: JWT_SECRET environment variable is mandatory in production."
      );
    }

    throw new Error(
      "FATAL: JWT_SECRET environment variable is mandatory."
    );
  }

  if (secret.length < 32) {
    throw new Error(
      "FATAL: JWT_SECRET must be at least 32 characters long."
    );
  }

  return secret;
}


export function signToken(user: AuthenticatedUser): string {
  const payload: AuthenticatedUser = {
    id: user.id,
    email: user.email,
    name: user.name,
    role: user.role,
    organisationId: user.organisationId,
    tokenVersion: user.tokenVersion ?? 0,
  };

  const options: SignOptions = {
    expiresIn: JWT_EXPIRES_IN,
    algorithm: JWT_ALGORITHM,
  };

  return jwt.sign(payload, getJwtSecret(), options);
}

export function verifyToken(token: string): AuthenticatedUser {
  const decoded = jwt.verify(token, getJwtSecret(), {
    algorithms: [JWT_ALGORITHM],
  });

  if (
    typeof decoded !== "object" ||
    decoded === null ||
    typeof decoded.id !== "string" ||
    typeof decoded.email !== "string" ||
    typeof decoded.organisationId !== "string" ||
    typeof decoded.tokenVersion !== "number"
  ) {
    throw new jwt.JsonWebTokenError("Invalid token payload");
  }

  return decoded as AuthenticatedUser;
}
