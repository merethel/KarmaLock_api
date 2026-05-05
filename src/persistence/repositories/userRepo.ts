import User from "../../models/user.ts";

export async function findUserByEmail(email: string) {
  return await User.findOne({ email });
}

export async function findUserByEmailSlim(email: string) { 
  return await User.findOne({ email }).select("_id name email imageUrl");
}

export async function findUserByIdSlim(userId: string) { 
  return await User.findById(userId).select("name email imageUrl");
}

export async function suggestUsersByQuery(q: string, limit: number) {
  const rx = new RegExp(q, "i");
  return await User.find({
    $or: [{ email: { $regex: rx } }, { name: { $regex: rx } }],
  })
    .select("name email imageUrl")
    .limit(limit);
}

export async function createUser(params: {
  name: string;
  email: string;
  imageUrl?: string;
  password: string;
}) {
  const user = new User({
    name: params.name,
    email: params.email,
    imageUrl: params.imageUrl || "",
    passwordHash: "",
    passwordSalt: "",
  });
  user.setPassword(params.password);
  await user.save();
  return user;
}
