import User from "../../models/user.ts";

export async function findUserById(userId: string) {
  return await User.findById(userId);
}

export async function deleteUserById(userId: string) {
  return await User.findByIdAndDelete(userId);
}

