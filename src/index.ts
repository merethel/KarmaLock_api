import dotenv from "dotenv";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const envPath = path.join(__dirname, "..", ".env");
dotenv.config({ path: envPath });
import express from "express";
import { connectToDatabase } from "./lib/dbConnection.ts";
import cors from "cors";
// import { ajMiddleware } from './middleware/arcjet.ts'; // used for security, but costs money

const belongingsRouter = await import("./routes/belongings.ts");
const scanRouter = await import("./routes/scan.ts");
const authRouter = await import("./routes/auth.ts");
const aiRouter = await import("./routes/ai.ts");
const uploadsRouter = await import("./routes/uploads.ts");
const transfersRouter = await import("./routes/transfers.ts");
const usersRouter = await import("./routes/users.ts");
const grantsRouter = await import("./routes/grants.ts");

async function start() {
  dotenv.config({ path: envPath });

  const app = express();

  app.get("/health", (_req, res) => {
    res.status(200).send("ok");
  });

  app.use(express.json({ limit: "15mb" }));
  app.use(express.urlencoded({ extended: true, limit: "15mb" }));

  app.use(
    cors({
      origin: process.env.CORS_ORIGIN as string,
      credentials: true,
    }),
  );

  app.use("/belongings", belongingsRouter.default);
  app.use("/scan", scanRouter.default);
  app.use("/auth", authRouter.default);
  app.use("/ai", aiRouter.default);
  app.use("/uploads", uploadsRouter.default);
  app.use("/transfers", transfersRouter.default);
  app.use("/users", usersRouter.default);
  app.use("/grants", grantsRouter.default);

  const port = parseInt(
    process.env.PORT || process.env.HTTP_PORT || "5001",
    10,
  );
  if (!Number.isFinite(port)) {
    throw new Error("Invalid PORT / HTTP_PORT");
  }

  // Bind HTTP first so platforms like Render detect an open port immediately.
  // MongoDB is connected after listen (slow/failed DB no longer hides the port).
  await new Promise<void>((resolve, reject) => {
    const server = app.listen(port, "0.0.0.0", () => {
      console.log("Server is running on port " + port);
      resolve();
    });
    server.on("error", reject);
  });

  try {
    await connectToDatabase();
  } catch (err) {
    console.error(
      "Database connection failed. Server will continue to run, but requests may fail until DB is configured. Verify MONGO_DB_URI is set in the environment.",
      err,
    );
  }
}

start().catch((err) => {
  console.error("Server failed to start:", err);
  process.exit(1);
});
