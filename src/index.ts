import dotenv from "dotenv";
dotenv.config({
  path: "./.env",
});
import express from "express";
import { connectToDatabase } from "./lib/dbConnection.ts";
import bodyParser from "body-parser";
import cors from "cors";
// import { ajMiddleware } from './middleware/arcjet.ts'; // used for security, but costs money

const belongingsRouter = await import("./routes/belongings.ts");
const scanRouter = await import("./routes/scan.ts");
const authRouter = await import("./routes/auth.ts");
const aiRouter = await import("./routes/ai.ts");

async function start() {
  // Load environment variables

  dotenv.config({
    path: "./.env",
  });

  // Connect to Database

  await connectToDatabase();

  // Create a new express application

  const app = express();

  app.get("/health", (_req, res) => {
    res.status(200).send("ok");
  });

  app.use(
    bodyParser.json({
      limit: "10kb",
    }),
  );

  app.use(
    cors({
      origin: process.env.CORS_ORIGIN as string,
      credentials: true,
    }),
  );

  // Routes
  app.use("/belongings", belongingsRouter.default);
  app.use("/scan", scanRouter.default);
  app.use("/auth", authRouter.default);
  app.use("/ai", aiRouter.default);

  const port = Number(process.env.PORT || process.env.HTTP_PORT || 5001);
  app.listen(port, () => {
    console.log("Server is running on port " + port);
  });
}

start();
