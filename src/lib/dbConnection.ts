import mongoose from "mongoose";

export async function connectToDatabase() {
  const uri = process.env.MONGO_DB_URI;
  if (!uri) throw new Error("Missing MONGO_DB_URI in .env");

  const db = (await mongoose.connect(uri)).connection;

  db.on("error", console.error.bind(console, "connection error"));
  db.once("open", () => console.log("Connected to DB"));

  return db;
}
