require("dotenv").config();

const express = require("express");
const path = require("path");
const fs = require("fs");
const { engine } = require("express-handlebars");
const clientSessions = require("client-sessions");
const mongoose = require("mongoose");

const GalleryItem = require("./models/GalleryItem");
const orderRouter = require("./routes/orderRouter");

const app = express();
const PORT = process.env.PORT || 3000;

const USER_JSON_PATH = path.join(__dirname, "user.json");

// ------------------- HANDLEBARS -------------------
app.engine(
  "hbs",
  engine({
    extname: ".hbs",
    partialsDir: path.join(__dirname, "views", "partials")
  })
);
app.set("view engine", "hbs");
app.set("views", path.join(__dirname, "views"));

// ------------------- MIDDLEWARE -------------------
app.use(express.static(path.join(__dirname, "public")));
app.use(express.urlencoded({ extended: false }));

app.use(
  clientSessions({
    cookieName: "session",
    secret: process.env.SESSION_SECRET || "web322-gallery3-secret",
    duration: 20 * 60 * 1000,
    activeDuration: 5 * 60 * 1000
  })
);

// ------------------- DB CONNECT -------------------
const MONGODB_URI = process.env.MONGODB_URI;

let dbConnected = false;

async function connectToMongo() {
  if (!MONGODB_URI) {
    console.error("ERROR: Missing MONGODB_URI environment variable.");
    dbConnected = false;
    return;
  }

  // Reuse existing connection in serverless (important on Vercel)
  if (mongoose.connection.readyState === 1) {
    dbConnected = true;
    return;
  }

  try {
    await mongoose.connect(MONGODB_URI);
    console.log("Connected to MongoDB");
    dbConnected = true;
  } catch (err) {
    console.error("MongoDB connection error:", err);
    dbConnected = false;
  }
}

// Kick off connection (don’t block app start)
connectToMongo();

// ------------------- HELPERS -------------------
function loadUsers() {
  const raw = fs.readFileSync(USER_JSON_PATH, "utf-8");
  return JSON.parse(raw);
}

function saveUsers(users) {
  fs.writeFileSync(USER_JSON_PATH, JSON.stringify(users, null, 2), "utf-8");
}

function ensureLogin(req, res, next) {
  if (req.session && req.session.user) return next();
  return res.redirect("/login");
}

// ------------------- LOGIN -------------------
app.get("/login", (req, res) => {
  if (req.session && req.session.user) return res.redirect("/");

  res.render("login", {
    title: "Gallery Login",
    heading: "My Image Gallery",
    error: "",
    username: ""
  });
});

app.post("/login", async (req, res) => {
  const username = (req.body.username || "").trim();
  const password = req.body.password || "";

  let users;
  try {
    users = loadUsers();
  } catch (err) {
    return res.status(500).send("Server error reading user.json");
  }

  if (!Object.prototype.hasOwnProperty.call(users, username)) {
    return res.status(200).render("login", {
      title: "Gallery Login",
      heading: "My Image Gallery",
      error: "Not a registered username",
      username
    });
  }

  if (users[username] !== password) {
    return res.status(200).render("login", {
      title: "Gallery Login",
      heading: "My Image Gallery",
      error: "Invalid password",
      username
    });
  }

  req.session.user = username;

  // Ensure DB is connected before DB operations
  await connectToMongo();

  if (dbConnected) {
    await GalleryItem.updateMany({}, { $set: { status: "A" } });
  } else {
    console.warn("Skipping GalleryItem.updateMany - DB not connected");
  }

  return res.redirect("/");
});

app.get("/logout", (req, res) => {
  req.session.reset();
  res.redirect("/login");
});

// ------------------- REGISTER (OPTIONAL) -------------------
app.get("/register", (req, res) => {
  if (req.session && req.session.user) return res.redirect("/");

  res.render("register", {
    title: "Register",
    heading: "My Image Gallery",
    error: "",
    email: ""
  });
});

app.post("/register", (req, res) => {
  const email = (req.body.email || "").trim();
  const password = req.body.password || "";
  const confirmPassword = req.body.confirmPassword || "";

  if (!email) {
    return res.status(200).render("register", {
      title: "Register",
      heading: "My Image Gallery",
      error: "Email is required",
      email
    });
  }

  if (!password) {
    return res.status(200).render("register", {
      title: "Register",
      heading: "My Image Gallery",
      error: "Password is required",
      email
    });
  }

  if (password !== confirmPassword) {
    return res.status(200).render("register", {
      title: "Register",
      heading: "My Image Gallery",
      error: "Passwords do not match",
      email
    });
  }

  let users;
  try {
    users = loadUsers();
  } catch (err) {
    return res.status(500).send("Server error reading user.json");
  }

  if (Object.prototype.hasOwnProperty.call(users, email)) {
    return res.status(200).render("register", {
      title: "Register",
      heading: "My Image Gallery",
      error: "Email already registered",
      email
    });
  }

  users[email] = password;

  try {
    saveUsers(users);
  } catch (err) {
    return res.status(500).send("Server error writing user.json");
  }

  req.session.user = email;
  return res.redirect("/");
});

// ------------------- ORDER ROUTER -------------------
app.use(orderRouter);

// ------------------- GALLERY -------------------
app.get("/", ensureLogin, async (req, res) => {
  await connectToMongo();

  if (!dbConnected) {
    return res.status(500).send("Database not connected. Check MONGODB_URI on Vercel.");
  }

  const selectedFromQuery = req.query.selected ? String(req.query.selected) : null;

  const available = await GalleryItem.find({ status: "A" })
    .sort({ filename: 1 })
    .lean();

  const defaultImage = available.length > 0 ? available[0].filename : null;

  let selectedImage = defaultImage;
  if (selectedFromQuery && available.some((x) => x.filename === selectedFromQuery)) {
    selectedImage = selectedFromQuery;
  }

  const items = available.map((x) => ({
    ...x,
    selected: x.filename === selectedImage
  }));

  res.render("home", {
    title: "Gallery",
    heading: "My Image Gallery",
    username: req.session.user,
    items,
    selectedImage,
    defaultImage,
    isDefaultSelected: selectedImage === defaultImage
  });
});

app.post("/show", ensureLogin, async (req, res) => {
  await connectToMongo();

  if (!dbConnected) {
    return res.status(500).send("Database not connected. Check MONGODB_URI on Vercel.");
  }

  const requested = req.body && req.body.image ? String(req.body.image) : null;

  const available = await GalleryItem.find({ status: "A" })
    .sort({ filename: 1 })
    .lean();

  const defaultImage = available.length > 0 ? available[0].filename : null;

  const selectedImage =
    requested && available.some((x) => x.filename === requested) ? requested : defaultImage;

  const items = available.map((x) => ({
    ...x,
    selected: x.filename === selectedImage
  }));

  res.render("home", {
    title: "Gallery",
    heading: "My Image Gallery",
    username: req.session.user,
    items,
    selectedImage,
    defaultImage,
    isDefaultSelected: selectedImage === defaultImage
  });
});

// Local start
if (require.main === module) {
  app.listen(PORT, () => {
    console.log(`Gallery server running at http://localhost:${PORT}`);
  });
}

// Export for Vercel
module.exports = app;