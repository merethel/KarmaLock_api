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
      origin: process.env.CORS_ORIGIN || true,
      credentials: true,
    }),
  );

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

  // Load routes after binding the port. If something fails to import on the
  // deployment platform, we still keep the port open and log the real cause.
  const routes: Array<{
    mount: string;
    load: () => Promise<{ default: express.Router }>;
  }> = [
    { mount: "/belongings", load: () => import("./presentation/webapi/routes/belongings.ts") },
    { mount: "/scan", load: () => import("./presentation/webapi/routes/scan.ts") },
    { mount: "/auth", load: () => import("./presentation/webapi/routes/auth.ts") },
    { mount: "/ai", load: () => import("./presentation/webapi/routes/ai.ts") },
    { mount: "/uploads", load: () => import("./presentation/webapi/routes/uploads.ts") },
    { mount: "/transfers", load: () => import("./presentation/webapi/routes/transfers.ts") },
    { mount: "/users", load: () => import("./presentation/webapi/routes/users.ts") },
    { mount: "/grants", load: () => import("./presentation/webapi/routes/grants.ts") },
  ];

  for (const r of routes) {
    try {
      const mod = await r.load();
      app.use(r.mount, mod.default);
    } catch (err) {
      console.error(`Failed to load routes for ${r.mount}`, err);
    }
  }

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
