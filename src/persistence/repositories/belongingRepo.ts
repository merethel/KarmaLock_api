import Belonging from "../../models/belonging.ts";

export async function deleteBelongingsByOwnerId(userId: string) {
  return await Belonging.deleteMany({ owner: userId });
}

