import { findBelongingByChipUidWithOwner } from "../../persistence/repositories/belongingReadRepo.ts";

export async function lookupChip(chipUid: string) {
  const item = await findBelongingByChipUidWithOwner(chipUid);
  if (!item) {
    return { ok: false as const, status: 404 as const, message: "Chip not registered" };
  }
  return { ok: true as const, status: 200 as const, message: "Chip found", data: { item } };
}

