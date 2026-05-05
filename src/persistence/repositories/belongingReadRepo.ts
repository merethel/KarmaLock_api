import Belonging from "../../models/belonging.ts";

export async function findBelongingByChipUidWithOwner(chipUid: string) {
  return await Belonging.findOne({ chipUid }).populate(
    "owner",
    "name email imageUrl",
  );
}

