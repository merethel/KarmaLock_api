import express, { Response } from "express";
import mongoose from "mongoose";
import Belonging from "../models/belonging.ts";
import BelongingEvent from "../models/belongingEvent.ts";
import Grant from "../models/grant.ts";
import User from "../models/user.ts";
import { httpResponse } from "../lib/httpResponse.ts";
import { requireAuth, AuthedRequest } from "../middleware/requireAuth.ts";

const router = express.Router();

async function hasActiveGrantAccess(params: {
  belongingId: mongoose.Types.ObjectId | string;
  userId: string;
}): Promise<boolean> {
  const g = await Grant.findOne({
    belongingId: params.belongingId,
    toUser: params.userId,
    status: "active",
  }).select("_id");
  return Boolean(g);
}

async function getActiveGrantId(params: {
  belongingId: mongoose.Types.ObjectId | string;
  userId: string;
}): Promise<string | null> {
  const g = await Grant.findOne({
    belongingId: params.belongingId,
    toUser: params.userId,
    status: "active",
  }).select("_id");
  return g ? String(g._id) : null;
}

function userSnapshot(u: { _id: unknown; name?: string; email?: string }) {
  return {
    id: String(u._id),
    name: u.name || "",
    email: u.email || "",
  };
}

async function buildSharedWith(params: {
  ownerUserId: string;
  belongingIds: mongoose.Types.ObjectId[];
  statuses: Array<"pending" | "active" | "declined" | "revoked">;
}): Promise<
  Map<
    string,
    Array<{
      _id: string;
      grantId: string;
      user: { id: string; name: string; email: string };
      status: string;
    }>
  >
> {
  if (params.belongingIds.length === 0) return new Map();

  const grants = await Grant.find({
    fromUser: params.ownerUserId,
    belongingId: { $in: params.belongingIds },
    status: { $in: params.statuses },
  })
    .populate("toUser", "name email")
    .select("belongingId toUser status");

  const byBelongingId = new Map<
    string,
    Array<{
      _id: string;
      grantId: string;
      user: { id: string; name: string; email: string };
      status: string;
    }>
  >();

  for (const g of grants) {
    const key = String(g.belongingId);
    const arr = byBelongingId.get(key) || [];
    const toUserDoc = g.toUser as unknown as { _id: unknown; name?: string; email?: string };
    const gid = String(g._id);
    arr.push({
      _id: gid,
      grantId: gid,
      user: userSnapshot(toUserDoc),
      status: String(g.status),
    });
    byBelongingId.set(key, arr);
  }

  return byBelongingId;
}

function parseExpectedVersion(req: AuthedRequest): number | null {
  const header = req.headers["if-match"];
  const body = req.body as
    | { version?: unknown; expectedVersion?: unknown }
    | undefined;

  const raw =
    (typeof header === "string" ? header : undefined) ??
    (body?.expectedVersion ?? body?.version);

  if (raw === undefined || raw === null) return null;

  const n =
    typeof raw === "number"
      ? raw
      : typeof raw === "string"
        ? Number(raw.trim())
        : NaN;
  if (!Number.isFinite(n) || !Number.isInteger(n) || n < 0) return null;
  return n;
}

function toComparable(value: unknown): unknown {
  if (value instanceof Date) return value.toISOString();
  if (value && typeof value === "object") {
    // ObjectId (and some mongoose values) stringify nicely.
    if ("toHexString" in (value as { toHexString?: unknown })) {
      try {
        return String(value);
      } catch {
        // ignore
      }
    }
  }
  return value;
}

function valuesEqual(a: unknown, b: unknown): boolean {
  const aa = toComparable(a);
  const bb = toComparable(b);
  if (aa === bb) return true;
  // Shallow-ish structural compare for JSON-ish values we store (attrs).
  try {
    return JSON.stringify(aa) === JSON.stringify(bb);
  } catch {
    return false;
  }
}

function getObjectPath(obj: unknown, path: string): unknown {
  if (!obj || typeof obj !== "object") return undefined;
  const parts = path.split(".");
  let cur: unknown = obj;
  for (const p of parts) {
    if (!cur || typeof cur !== "object") return undefined;
    cur = (cur as Record<string, unknown>)[p];
  }
  return cur;
}

function recordChange(
  changes: Record<string, { from: unknown; to: unknown }>,
  path: string,
  from: unknown,
  to: unknown,
) {
  if (valuesEqual(from, to)) return;
  changes[path] = { from: toComparable(from), to: toComparable(to) };
}

function normalizeEstimatedValueDkk(input: unknown): number | null {
  if (input === undefined) return null;
  if (input === null) return 0;

  if (typeof input === "number") {
    if (!Number.isFinite(input)) return null;
    if (!Number.isInteger(input)) return null;
    if (input < 0) return null;
    return input;
  }

  if (typeof input === "string") {
    const s = input.trim();
    if (!s) return 0;
    if (s.toLowerCase() === "n/a") return 0;
    const digitsOnly = s.replace(/\s+/g, "");
    if (!/^\d+$/.test(digitsOnly)) return null;
    const n = Number(digitsOnly);
    if (!Number.isSafeInteger(n)) return null;
    return n;
  }

  return null;
}

function normalizeAttributes(input: unknown): Record<string, unknown> | null {
  if (input === undefined) return null;
  if (!input || typeof input !== "object" || Array.isArray(input)) return null;
  return { ...(input as Record<string, unknown>) };
}

// Create belonging (auth required) — owner from token
router.post("/", requireAuth, async (req: AuthedRequest, res: Response) => {
  try {
    const {
      chipUid,
      title,
      description,
      photoUrl,
      category,
      brand,
      model,
      color,
      serialNumber,
      attributes,
    } = req.body;

    if (!chipUid || !title) {
      return httpResponse(
        400,
        "Missing required fields (chipUid, title)",
        {},
        res,
      );
    }

    if (photoUrl !== undefined && photoUrl !== null && photoUrl !== "") {
      if (typeof photoUrl !== "string") {
        return httpResponse(400, "Invalid photoUrl", {}, res);
      }
      if (photoUrl.length > 2000) {
        // URLs should be short. Base64/data URLs will be huge and can OOM on small servers.
        return httpResponse(413, "Payload Too Large", {}, res);
      }
      if (!photoUrl.startsWith("https://") && !photoUrl.startsWith("http://")) {
        return httpResponse(400, "Invalid photoUrl", {}, res);
      }
    }

    if (category !== undefined && typeof category !== "string") {
      return httpResponse(400, "Invalid category", {}, res);
    }
    if (brand !== undefined && typeof brand !== "string") {
      return httpResponse(400, "Invalid brand", {}, res);
    }
    if (model !== undefined && typeof model !== "string") {
      return httpResponse(400, "Invalid model", {}, res);
    }
    if (color !== undefined && typeof color !== "string") {
      return httpResponse(400, "Invalid color", {}, res);
    }
    if (serialNumber !== undefined && typeof serialNumber !== "string") {
      return httpResponse(400, "Invalid serialNumber", {}, res);
    }

    const existing = await Belonging.findOne({ chipUid });
    if (existing) return httpResponse(409, "Chip already registered", {}, res);

    const attrs = normalizeAttributes(attributes);
    if (attributes !== undefined && attrs === null) {
      return httpResponse(400, "Invalid attributes", {}, res);
    }
    const normalizedAttrs: Record<string, unknown> = attrs || {};
    if (attrs && "estimatedValueDkk" in attrs) {
      const n = normalizeEstimatedValueDkk(attrs.estimatedValueDkk);
      if (n === null) {
        return httpResponse(400, "Invalid attributes.estimatedValueDkk", {}, res);
      }
      normalizedAttrs.estimatedValueDkk = n;
    }

    const item = await Belonging.create({
      owner: req.userId,
      chipUid,
      title,
      description: description || "",
      photoUrl: typeof photoUrl === "string" ? photoUrl : "",
      category: category || undefined,
      brand: brand || undefined,
      model: model || undefined,
      color: color || undefined,
      serialNumber: serialNumber || undefined,
      attributes: normalizedAttrs,
    });

    await BelongingEvent.create({
      belonging: item._id,
      type: "belonging.created",
      actor: req.userId!,
      metadata: {
        source: "create",
        chipUid: item.chipUid,
        title: item.title,
        belongingCreatedAt: item.createdAt.toISOString(),
      },
    });

    return httpResponse(201, "Belonging created", { item }, res);
  } catch (error) {
    console.error(error);
    return httpResponse(500, "Internal server error", {}, res);
  }
});

// List my belongings (auth required)
router.get("/", requireAuth, async (req: AuthedRequest, res: Response) => {
  try {
    const myId = req.userId!;
    const [ownedItems, activeGrants] = await Promise.all([
      Belonging.find({ owner: myId }).sort({ createdAt: -1 }),
      Grant.find({ toUser: myId, status: "active" }).select("belongingId"),
    ]);

    const grantedIds = activeGrants.map((g) => g.belongingId);
    const grantedItems =
      grantedIds.length > 0
        ? await Belonging.find({ _id: { $in: grantedIds } })
            .populate("owner", "name email")
            .sort({ createdAt: -1 })
        : [];

    const grantByBelongingId = new Map(
      activeGrants.map((g) => [String(g.belongingId), String(g._id)]),
    );

    const ownedIds = ownedItems.map((b) => b._id);
    const sharedWithByBelongingId = await buildSharedWith({
      ownerUserId: myId,
      belongingIds: ownedIds,
      statuses: ["pending", "active"],
    });

    const items = [
      ...ownedItems.map((it) => ({
        ...it.toJSON(),
        accessRole: "owner" as const,
        sharedWith: sharedWithByBelongingId.get(String(it._id)) || [],
      })),
      ...grantedItems.map((it) => {
        const ownerDoc = it.owner as unknown as { _id: unknown; name?: string; email?: string };
        return {
          ...it.toJSON(),
          accessRole: "granted" as const,
          grantId: grantByBelongingId.get(String(it._id)) || null,
          ownerUser: ownerDoc?._id ? userSnapshot(ownerDoc) : null,
        };
      }),
    ].sort((a, b) => {
      const aCreatedAt = (a as Record<string, unknown>).createdAt;
      const bCreatedAt = (b as Record<string, unknown>).createdAt;
      const aa = typeof aCreatedAt === "string" ? Date.parse(aCreatedAt) : 0;
      const bb = typeof bCreatedAt === "string" ? Date.parse(bCreatedAt) : 0;
      return bb - aa;
    });

    return httpResponse(200, "Belongings fetched", { items }, res);
  } catch (error) {
    console.error(error);
    return httpResponse(500, "Internal server error", {}, res);
  }
});

// Get belonging sharing (auth required, owner or active grant)
router.get("/:id/sharing", requireAuth, async (req: AuthedRequest, res: Response) => {
  try {
    const { id } = req.params;
    if (!mongoose.isValidObjectId(id)) {
      return httpResponse(400, "Invalid id", {}, res);
    }

    const belonging = await Belonging.findById(id).select("owner");
    if (!belonging) return httpResponse(404, "Belonging not found", {}, res);

    const me = req.userId!;
    const isOwner = String(belonging.owner) === String(me);
    if (!isOwner) {
      const ok = await hasActiveGrantAccess({ belongingId: belonging._id, userId: me });
      if (!ok) return httpResponse(403, "Not allowed", {}, res);
    }

    const owner = await User.findById(belonging.owner).select("name email");
    const statuses = isOwner ? (["pending", "active"] as const) : (["active"] as const);
    const sharedWithByBelongingId = await buildSharedWith({
      ownerUserId: String(belonging.owner),
      belongingIds: [belonging._id],
      statuses: [...statuses],
    });

    return httpResponse(
      200,
      "ok",
      {
        ownerUser: owner ? userSnapshot(owner) : null,
        sharedWith: sharedWithByBelongingId.get(String(belonging._id)) || [],
      },
      res,
    );
  } catch (error) {
    console.error(error);
    return httpResponse(500, "Internal server error", {}, res);
  }
});

// Get belonging by id (auth required, owner or active grant)
router.get("/:id", requireAuth, async (req: AuthedRequest, res: Response) => {
  try {
    const { id } = req.params;
    if (!mongoose.isValidObjectId(id)) {
      return httpResponse(400, "Invalid id", {}, res);
    }

    const item = await Belonging.findById(id);
    if (!item) return httpResponse(404, "Belonging not found", {}, res);

    const me = req.userId!;
    const isOwner = String(item.owner) === String(me);

    if (isOwner) {
      const sharedWithByBelongingId = await buildSharedWith({
        ownerUserId: me,
        belongingIds: [item._id],
        statuses: ["pending", "active"],
      });
      return httpResponse(
        200,
        "Belonging fetched",
        {
          item: {
            ...item.toJSON(),
            accessRole: "owner",
            sharedWith: sharedWithByBelongingId.get(String(item._id)) || [],
          },
        },
        res,
      );
    }

    const grantId = await getActiveGrantId({ belongingId: item._id, userId: me });
    if (!grantId) return httpResponse(403, "Not allowed", {}, res);

    const owner = await User.findById(item.owner).select("name email");

    return httpResponse(
      200,
      "Belonging fetched",
      {
        item: {
          ...item.toJSON(),
          accessRole: "granted",
          grantId,
          ownerUser: owner ? userSnapshot(owner) : null,
        },
      },
      res,
    );
  } catch (error) {
    console.error(error);
    return httpResponse(500, "Internal server error", {}, res);
  }
});

// Update / mark stolen (auth required, owner only)
router.patch("/:id", requireAuth, async (req: AuthedRequest, res: Response) => {
  try {
    const item = await Belonging.findById(req.params.id);
    if (!item) return httpResponse(404, "Belonging not found", {}, res);

    const me = req.userId!;
    const isOwner = String(item.owner) === String(me);
    const hasGrant = isOwner
      ? false
      : await hasActiveGrantAccess({ belongingId: item._id, userId: me });
    if (!isOwner && !hasGrant) {
      return httpResponse(403, "Not allowed", {}, res);
    }

    const expectedVersion = parseExpectedVersion(req);
    if (expectedVersion === null) {
      return httpResponse(
        400,
        "Missing or invalid expected version (send If-Match header or body.version)",
        {},
        res,
      );
    }
    const currentVersion =
      typeof (item as unknown as { __v?: unknown }).__v === "number"
        ? ((item as unknown as { __v: number }).__v ?? 0)
        : 0;
    if (currentVersion !== expectedVersion) {
      return httpResponse(409, "Belonging was updated by someone else", {}, res);
    }

    const before = item.toObject({ depopulate: true });

    const {
      title,
      description,
      photoUrl,
      category,
      brand,
      model,
      color,
      serialNumber,
      isStolen,
      stolenLocation,
      attributes,
    } = req.body;

    if (title !== undefined && typeof title !== "string") {
      return httpResponse(400, "Invalid title", {}, res);
    }
    if (description !== undefined && typeof description !== "string") {
      return httpResponse(400, "Invalid description", {}, res);
    }
    if (category !== undefined && typeof category !== "string") {
      return httpResponse(400, "Invalid category", {}, res);
    }
    if (brand !== undefined && typeof brand !== "string") {
      return httpResponse(400, "Invalid brand", {}, res);
    }
    if (model !== undefined && typeof model !== "string") {
      return httpResponse(400, "Invalid model", {}, res);
    }
    if (color !== undefined && typeof color !== "string") {
      return httpResponse(400, "Invalid color", {}, res);
    }
    if (serialNumber !== undefined && typeof serialNumber !== "string") {
      return httpResponse(400, "Invalid serialNumber", {}, res);
    }
    if (stolenLocation !== undefined && typeof stolenLocation !== "string") {
      return httpResponse(400, "Invalid stolenLocation", {}, res);
    }

    if (title !== undefined) item.title = title;
    if (description !== undefined) item.description = description;
    if (category !== undefined) item.category = category;
    if (brand !== undefined) item.brand = brand;
    if (model !== undefined) item.set("model", model);
    if (color !== undefined) item.color = color;
    if (serialNumber !== undefined) item.serialNumber = serialNumber;
    if (photoUrl !== undefined) {
      if (photoUrl !== null && photoUrl !== "") {
        if (typeof photoUrl !== "string") {
          return httpResponse(400, "Invalid photoUrl", {}, res);
        }
        if (photoUrl.length > 2000) {
          return httpResponse(413, "Payload Too Large", {}, res);
        }
        if (!photoUrl.startsWith("https://") && !photoUrl.startsWith("http://")) {
          return httpResponse(400, "Invalid photoUrl", {}, res);
        }
      }
      item.photoUrl = typeof photoUrl === "string" ? photoUrl : "";
    }

    const attrs = normalizeAttributes(attributes);
    if (attributes !== undefined && attrs === null) {
      return httpResponse(400, "Invalid attributes", {}, res);
    }
    if (attrs) {
      const current =
        item.attributes &&
        typeof item.attributes === "object" &&
        !Array.isArray(item.attributes)
          ? { ...(item.attributes as Record<string, unknown>) }
          : {};

      if ("estimatedValueDkk" in attrs) {
        const n = normalizeEstimatedValueDkk(attrs.estimatedValueDkk);
        if (n === null) {
          return httpResponse(400, "Invalid attributes.estimatedValueDkk", {}, res);
        }
        current.estimatedValueDkk = n;
      }

      for (const [k, v] of Object.entries(attrs)) {
        if (k === "estimatedValueDkk") continue;
        current[k] = v;
      }

      item.attributes = current;
    }

    if (stolenLocation !== undefined) item.stolenLocation = stolenLocation;

    if (isStolen !== undefined) {
      item.isStolen = Boolean(isStolen);
      item.stolenAt = item.isStolen ? new Date() : null;
    }

    try {
      await item.save();
    } catch (error) {
      if (error instanceof mongoose.Error.VersionError) {
        return httpResponse(
          409,
          "Belonging was updated by someone else",
          {},
          res,
        );
      }
      throw error;
    }

    const changes: Record<string, { from: unknown; to: unknown }> = {};

    if (title !== undefined) {
      recordChange(changes, "title", getObjectPath(before, "title"), item.title);
    }
    if (description !== undefined) {
      recordChange(
        changes,
        "description",
        getObjectPath(before, "description"),
        item.description,
      );
    }
    if (photoUrl !== undefined) {
      recordChange(
        changes,
        "photoUrl",
        getObjectPath(before, "photoUrl"),
        item.photoUrl,
      );
    }
    if (category !== undefined) {
      recordChange(
        changes,
        "category",
        getObjectPath(before, "category"),
        item.category,
      );
    }
    if (brand !== undefined) {
      recordChange(changes, "brand", getObjectPath(before, "brand"), item.brand);
    }
    if (model !== undefined) {
      recordChange(changes, "model", getObjectPath(before, "model"), item.model);
    }
    if (color !== undefined) {
      recordChange(changes, "color", getObjectPath(before, "color"), item.color);
    }
    if (serialNumber !== undefined) {
      recordChange(
        changes,
        "serialNumber",
        getObjectPath(before, "serialNumber"),
        item.serialNumber,
      );
    }
    if (stolenLocation !== undefined) {
      recordChange(
        changes,
        "stolenLocation",
        getObjectPath(before, "stolenLocation"),
        item.stolenLocation,
      );
    }
    if (isStolen !== undefined) {
      recordChange(
        changes,
        "isStolen",
        getObjectPath(before, "isStolen"),
        item.isStolen,
      );
      recordChange(
        changes,
        "stolenAt",
        getObjectPath(before, "stolenAt"),
        item.stolenAt,
      );
    }

    if (attributes !== undefined) {
      const beforeAttrs =
        before.attributes &&
        typeof before.attributes === "object" &&
        !Array.isArray(before.attributes)
          ? (before.attributes as Record<string, unknown>)
          : {};
      const afterAttrs =
        item.attributes &&
        typeof item.attributes === "object" &&
        !Array.isArray(item.attributes)
          ? (item.attributes as Record<string, unknown>)
          : {};

      const attrs = normalizeAttributes(attributes);
      if (attrs) {
        for (const k of Object.keys(attrs)) {
          recordChange(
            changes,
            `attributes.${k}`,
            beforeAttrs[k],
            afterAttrs[k],
          );
        }
      }
    }

    if (Object.keys(changes).length > 0) {
      await BelongingEvent.create({
        belonging: item._id,
        type: "belonging.updated",
        actor: me,
        metadata: { changes, source: "manual" },
      });
    }

    return httpResponse(200, "Belonging updated", { item }, res);
  } catch (error) {
    console.error(error);
    return httpResponse(500, "Internal server error", {}, res);
  }
});

// Get belonging history (auth required, owner or active grant)
router.get(
  "/:id/history",
  requireAuth,
  async (req: AuthedRequest, res: Response) => {
    try {
      const { id } = req.params;
      if (!mongoose.isValidObjectId(id)) {
        return httpResponse(400, "Invalid id", {}, res);
      }

      const belonging = await Belonging.findById(id).select("owner");
      if (!belonging) return httpResponse(404, "Belonging not found", {}, res);
      if (String(belonging.owner) !== String(req.userId)) {
        const ok = await hasActiveGrantAccess({
          belongingId: belonging._id,
          userId: req.userId!,
        });
        if (!ok) return httpResponse(403, "Not allowed", {}, res);
      }

      const limitRaw = req.query.limit;
      const cursorRaw = req.query.cursor;

      const limit =
        typeof limitRaw === "string" && limitRaw.trim() !== ""
          ? Number(limitRaw)
          : 20;
      if (!Number.isFinite(limit) || !Number.isInteger(limit) || limit < 1) {
        return httpResponse(400, "Invalid limit", {}, res);
      }
      const cappedLimit = Math.min(limit, 100);

      const query: Record<string, unknown> = { belonging: belonging._id };
      if (typeof cursorRaw === "string" && cursorRaw.trim() !== "") {
        if (!mongoose.isValidObjectId(cursorRaw)) {
          return httpResponse(400, "Invalid cursor", {}, res);
        }
        query._id = { $lt: new mongoose.Types.ObjectId(cursorRaw) };
      }

      const docs = await BelongingEvent.find(query)
        .sort({ _id: -1 })
        .limit(cappedLimit + 1)
        .populate("actor", "name email");

      const hasMore = docs.length > cappedLimit;
      const page = hasMore ? docs.slice(0, cappedLimit) : docs;
      const nextCursor = hasMore ? String(page[page.length - 1]?._id) : null;

      const events = page.map((evt) => {
        const actorDoc = evt.actor as unknown as
          | { name?: string; email?: string }
          | null
          | undefined;

        return {
          _id: String(evt._id),
          type: evt.type,
          createdAt: evt.createdAt.toISOString(),
          actor: {
            name: actorDoc?.name || "",
            email: actorDoc?.email || "",
          },
          metadata: evt.metadata,
        };
      });

      return httpResponse(200, "", { events, nextCursor }, res);
    } catch (error) {
      console.error(error);
      return httpResponse(500, "Internal server error", {}, res);
    }
  },
);

// Delete belonging (auth required, owner only)
router.delete(
  "/:id",
  requireAuth,
  async (req: AuthedRequest, res: Response) => {
    try {
      const item = await Belonging.findById(req.params.id);
      if (!item) return httpResponse(404, "Belonging not found", {}, res);

      if (String(item.owner) !== String(req.userId)) {
        return httpResponse(403, "Not allowed", {}, res);
      }

      await Belonging.findByIdAndDelete(req.params.id);
      return httpResponse(200, "Belonging deleted", {}, res);
    } catch (error) {
      console.error(error);
      return httpResponse(500, "Internal server error", {}, res);
    }
  },
);

export default router;
