import { signAccessToken } from "../../lib/jwt.ts";
import {
  createUser,
  findUserByEmail,
  findUserByIdSlim,
} from "../../persistence/repositories/userRepo.ts";
import { deleteBelongingsByOwnerId } from "../../persistence/repositories/belongingRepo.ts";
import { deleteUserById, findUserById } from "../../persistence/repositories/userWriteRepo.ts";

export async function register(params: {
  name: string;
  email: string;
  password: string;
  imageUrl?: string;
}) {
  const existing = await findUserByEmail(params.email);
  if (existing) {
    return { ok: false as const, status: 409 as const, message: "Email already in use" };
  }

  const user = await createUser(params);
  const token = signAccessToken(String(user._id));

  return {
    ok: true as const,
    status: 201 as const,
    message: "Registered",
    data: {
      token,
      user: {
        id: String(user._id),
        name: user.name,
        email: user.email,
        imageUrl: user.imageUrl,
      },
    },
  };
}

export async function login(params: { email: string; password: string }) {
  const user = await findUserByEmail(params.email);
  if (!user) {
    return { ok: false as const, status: 401 as const, message: "Invalid credentials" };
  }
  const ok = user.validatePassword(params.password);
  if (!ok) {
    return { ok: false as const, status: 401 as const, message: "Invalid credentials" };
  }

  const token = signAccessToken(String(user._id));
  return {
    ok: true as const,
    status: 200 as const,
    message: "Logged in",
    data: {
      token,
      user: {
        id: String(user._id),
        name: user.name,
        email: user.email,
        imageUrl: user.imageUrl,
      },
    },
  };
}

export async function me(userId: string) {
  const user = await findUserByIdSlim(userId);
  if (!user) {
    return { ok: false as const, status: 404 as const, message: "User not found" };
  }
  return {
    ok: true as const,
    status: 200 as const,
    message: "Me",
    data: {
      user: {
        id: String(user._id),
        name: user.name,
        email: user.email,
        imageUrl: user.imageUrl,
      },
    },
  };
}

export async function deleteAccount(userId: string) {
  const user = await findUserById(userId);
  if (!user) {
    return { ok: false as const, status: 404 as const, message: "User not found" };
  }

  await deleteBelongingsByOwnerId(userId);
  await deleteUserById(userId);
  return { ok: true as const, status: 200 as const, message: "Account deleted", data: {} };
}

