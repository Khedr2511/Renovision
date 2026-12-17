console.log("Starting Renovision backend...");

const express = require("express");
const cors = require("cors");

const {
  authRouter,
  adminRouter,
  sessionMiddleware,
  allowedOrigins,
  requireUser,
} = require("./auth");
const { scanRouter } = require("./roomScan");
const { designRouter } = require("./designs");
const { generateAiPlan } = require("./renovationAI");
const { generateConcept } = require("./renovationImages");
const { rateLimit } = require("express-rate-limit");
const store = require("./renovationStore");

const app = express();
const PORT = 5000;

// Allow the frontend to send login session cookies.
app.use(cors({
  origin(origin, callback) {
    const allowed =
      !origin || allowedOrigins.includes(origin);

    callback(null, allowed);
  },
  credentials: true,
}));

app.use(sessionMiddleware);

// Photo scanning parses its own, larger JSON bodies (room photos).
app.use("/api/room-scan", scanRouter);
app.use("/api/design", designRouter);

app.use(express.json());

// Account and administrator routes.
app.use("/api/auth", authRouter);
app.use("/api/admin", adminRouter);

// Each step has a phase so combined renovation tasks stay in order.
const renovationRules = [
  {
    category: "Painting",
    pattern: /\b(paint\w*|repaint\w*|wall colou?r)\b/,
    materials: [
      "Wall paint",
      "Primer",
      "Wall filler",
      "Paint rollers",
      "Brushes",
      "Protective sheets",
    ],
    professionals: ["Painter"],
    steps: [
      {
        phase: 10,
        title: "Choose the wall colours and paint finish",
      },
      {
        phase: 40,
        title: "Clean the walls and repair cracks after repair work",
      },
      {
        phase: 50,
        title: "Apply primer and allow it to dry",
      },
      {
        phase: 60,
        title: "Paint the walls and allow the coats to dry",
      },
    ],
  },
  {
    category: "Lighting",
    pattern: /\b(light\w*|lamps?|bulbs?|chandeliers?|spotlights?)\b/,
    materials: [
      "Light fixtures",
      "Compatible LED bulbs",
      "Mounting fittings",
    ],
    professionals: ["Electrician"],
    steps: [
      {
        phase: 10,
        title: "Choose the lighting fixtures and their positions",
      },
      {
        phase: 20,
        title: "Have an electrician inspect the existing lighting connections",
      },
      {
        phase: 30,
        title: "Have an electrician complete any required lighting connection work",
      },
      {
        phase: 80,
        title: "Have an electrician install the selected lighting fixtures",
      },
      {
        phase: 90,
        title: "Have an electrician test the installed lights",
      },
    ],
  },
  {
    category: "Plumbing",
    pattern: /\b(plumb\w*|pipes?|faucets?|taps?|sinks?|toilets?|leak\w*|showers?|drains?)\b/,
    materials: [
      "Suitable pipes",
      "Pipe fittings",
      "Plumbing seals",
      "Replacement plumbing fixtures as needed",
    ],
    professionals: ["Plumber"],
    steps: [
      {
        phase: 20,
        title: "Have a plumber inspect the affected pipes and fixtures",
      },
      {
        phase: 30,
        title: "Have a plumber repair or replace the affected pipework",
      },
      {
        phase: 35,
        title: "Have a plumber check repaired pipework for leaks before covering it",
      },
      {
        phase: 80,
        title: "Have a plumber fit the selected replacement fixtures",
      },
      {
        phase: 90,
        title: "Have a plumber test the completed water and drainage connections",
      },
    ],
  },
  {
    category: "Flooring",
    pattern: /\b(floor\w*|tiles?|tiling|laminate|parquet|vinyl|carpets?|hardwood)\b/,
    materials: [
      "Selected flooring material",
      "Subfloor preparation materials",
      "Adhesive or underlay suitable for the selected flooring",
      "Grout if required",
      "Floor trims",
    ],
    professionals: ["Flooring installer"],
    steps: [
      {
        phase: 10,
        title: "Choose the flooring material and confirm the area to be covered",
      },
      {
        phase: 20,
        title: "Have the installer inspect the existing floor and subfloor",
      },
      {
        phase: 25,
        title: "Remove existing flooring where replacement requires it",
      },
      {
        phase: 40,
        title: "Prepare the subfloor after plumbing and electrical repair work",
      },
      {
        phase: 70,
        title: "Install the selected flooring using its required installation method",
      },
      {
        phase: 75,
        title: "Complete floor joints and trims and allow required setting time",
      },
      {
        phase: 90,
        title: "Inspect the finished flooring and check for installation defects",
      },
    ],
  },
  {
    category: "Electrical",
    pattern: /\b(electric\w*|wir(?:e|es|ing)|rewir\w*|sockets?|outlets?|switch(?:es)?|circuits?|breakers?|power points?)\b/,
    materials: [
      "Electrical cables selected by the electrician",
      "Suitable sockets and switches",
      "Electrical boxes and conduit",
      "Circuit protection components if required",
    ],
    professionals: ["Electrician"],
    steps: [
      {
        phase: 10,
        title: "List the required socket, switch and power connection changes",
      },
      {
        phase: 20,
        title: "Have a qualified electrician assess the existing electrical system",
      },
      {
        phase: 30,
        title: "Have the electrician complete the required wiring and circuit work",
      },
      {
        phase: 35,
        title: "Have the electrician inspect concealed electrical work before covering it",
      },
      {
        phase: 80,
        title: "Have the electrician fit the selected sockets and switches",
      },
      {
        phase: 90,
        title: "Have the electrician test and verify the completed electrical work",
      },
    ],
  },
];

// Backend status.
app.get("/", (req, res) => {
  res.json({
    message: "Renovision backend is running!",
  });
});

// Private saved-plan requests must use the configured frontend origin and a valid session.
function renovationOrigin(req, res, next) {
  res.set("Cache-Control", "no-store");
  const origin = req.get("Origin");
  if (origin && !allowedOrigins.includes(origin)) return res.status(403).json({ error: "This website origin is not allowed." });
  next();
}

app.get("/api/renovation-plans", renovationOrigin, requireUser, (req, res) => {
  res.json({ plans: store.listPlans(req.user.id) });
});
app.get("/api/renovation-plans/:id", renovationOrigin, requireUser, (req, res) => {
  const saved = store.getPlan(req.user.id, req.params.id);
  if (!saved) return res.status(404).json({ error: "Plan not found." });
  res.json(saved);
});
app.patch("/api/renovation-plans/:id", renovationOrigin, requireUser, (req, res) => {
  const title = typeof req.body?.title === "string" ? req.body.title.trim() : "";
  if (!title || title.length > 100) return res.status(400).json({ error: "Enter a title between 1 and 100 characters." });
  if (!store.renamePlan(req.user.id, req.params.id, title)) return res.status(404).json({ error: "Plan not found." });
  res.json({ title });
});
app.delete("/api/renovation-plans/:id", renovationOrigin, requireUser, (req, res) => {
  if (!store.deletePlan(req.user.id, req.params.id)) return res.status(404).json({ error: "Plan not found." });
  res.json({ deleted: true });
});

function respondWithPlan(req, res, input, plan) {
  try {
    const userId = store.currentUserId(req);
    return res.json(userId ? store.savePlan(userId, input, plan) : { ...plan, saved: false });
  } catch (error) {
    console.error("Renovation plan storage failed:", error.code || error.name);
    return res.json({ ...plan, saved: false, saveError: "The plan was generated, but could not be saved. Please try again." });
  }
}

// Generate a renovation plan.
app.post("/api/renovation-plan", renovationOrigin, async (req, res) => {
  const {
    room,
    length,
    width,
    description,
    condition,
    style,
    budget,
  } = req.body || {};

  const roomLength = Number(length);
  const roomWidth = Number(width);

  if (
    typeof room !== "string" ||
    !room.trim() ||
    typeof description !== "string" ||
    !description.trim() ||
    room.length > 80 || description.length > 2000 ||
    !Number.isFinite(roomLength) ||
    !Number.isFinite(roomWidth) ||
    roomLength <= 0 ||
    roomWidth <= 0
  ) {
    return res.status(400).json({
      error:
        "Please provide a room, positive dimensions, and a description.",
    });
  }

  const input = {
    room: room.trim(),
    length: roomLength,
    width: roomWidth,
    condition: typeof condition === "string" ? condition.trim().slice(0, 1000) : "",
    description: description.trim(),
    style: typeof style === "string" ? style.trim().slice(0, 100) : "",
    budgetEGP: budget !== "" && budget != null && Number.isFinite(Number(budget)) && Number(budget) >= 0 ? Number(budget) : null,
  };

  let fallbackReason = "";
  try {
    const aiPlan = await generateAiPlan(input);
    return respondWithPlan(req, res, input, aiPlan);
  } catch (error) {
    // Log a safe diagnostic, never the API token or user description.
    const status = /^Cloudflare HTTP [0-9]{3}$/.test(error.message) ? error.message : "";
    console.warn("Renovation AI unavailable:", status || error.name);
    fallbackReason = status ? `AI service unavailable (${status}).` : "AI service unavailable or returned an incomplete plan.";
  }

  const text = (description + " " + input.condition).toLowerCase();

  const matchingRules = renovationRules.filter((rule) =>
    rule.pattern.test(text)
  );

  if (matchingRules.length === 0) {
    return respondWithPlan(req, res, input, {
      room: room.trim(),
      source: "rules",
      fallbackReason,
      categories: ["General Renovation"],
      steps: [
        {
          id: 1,
          title: "Inspect the room",
        },
        {
          id: 2,
          title: "Review the requested changes with a suitable professional",
        },
        {
          id: 3,
          title: "Confirm the renovation scope and prepare a detailed plan",
        },
      ],
      materials: [],
      professionals: [],
    });
  }

  const orderedSteps = [
    {
      phase: 15,
      title: "Clear the work area and protect furniture and surfaces",
    },
    ...matchingRules.flatMap((rule) => rule.steps),
    {
      phase: 100,
      title: "Clean the room and review the completed renovation",
    },
  ];

  orderedSteps.sort(
    (first, second) => first.phase - second.phase
  );

  respondWithPlan(req, res, input, {
    room: room.trim(),
    source: "rules",
    fallbackReason,

    categories: matchingRules.map(
      (rule) => rule.category
    ),

    steps: orderedSteps.map((step, index) => ({
      id: index + 1,
      title: step.title,
    })),

    materials: [
      ...new Set(
        matchingRules.flatMap((rule) => rule.materials)
      ),
    ],

    professionals: [
      ...new Set(
        matchingRules.flatMap((rule) => rule.professionals)
      ),
    ],
  });
});

// Generate a concept image only when the user requests it, using the shared free AI quota.
const conceptLimiter = rateLimit({
  windowMs: 60 * 1000,
  limit: 6,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: "Too many image requests. Please wait a minute and try again." },
});
app.post("/api/renovation-concept", renovationOrigin, conceptLimiter, async (req, res) => {
  let prompt = req.body?.prompt;
  const planId = req.body?.planId;
  const index = req.body?.index;
  let userId = null;
  if (planId != null) {
    userId = store.currentUserId(req);
    if (!userId) return res.status(401).json({ error: "Please log in to generate images for this saved plan." });
    if (typeof planId !== "string" || ![0,1].includes(index)) return res.status(400).json({ error: "Invalid saved concept request." });
    const row = store.ownedPlan(userId, planId);
    if (!row) return res.status(404).json({ error: "Plan not found." });
    const existing = store.getImage(userId, planId, index);
    if (existing) return res.json({ ...existing, saved: true });
    const plan = JSON.parse(row.generated_plan);
    const concept = plan.conceptPrompts?.[index];
    if (!concept) return res.status(400).json({ error: "This plan has no matching concept." });
    prompt = row.room_type + ". " + concept;
  }
  if (typeof prompt !== "string" || !prompt.trim() || prompt.length > 900) {
    return res.status(400).json({ error: "A valid renovation concept prompt is required." });
  }
  try {
    const image = await generateConcept(prompt.trim());
    if (planId != null) {
      try {
        return res.json({ ...store.saveImage(userId, planId, index, image), saved: true });
      } catch (error) {
        console.error("Renovation image storage failed:", error.code || error.name);
        return res.status(500).json({ error: "The image was generated but could not be saved. Please retry." });
      }
    }
    return res.json({ ...image, saved: false });
  } catch (error) {
    const status = /^Cloudflare HTTP [0-9]{3}$/.test(error.message) ? error.message : "";
    console.warn("Renovation image unavailable:", status || error.name);
    return res.status(502).json({
      error: status === "Cloudflare HTTP 429"
        ? "The AI usage limit may have been reached. Please try again later."
        : "Image generation is temporarily unavailable" + (status ? " (" + status + ")" : "") + ". You can still use your renovation plan.",
    });
  }
});

// Handle backend errors.
app.use((error, req, res, next) => {
  console.error(
    "Backend request failed.",
    error.code || error.name
  );

  if (res.headersSent) {
    return next(error);
  }

  const status = error.status === 400 ? 400 : 500;

  res.status(status).json({
    error: status === 400
      ? "The request contains invalid JSON."
      : "Something went wrong. Please try again.",
  });
});

app.listen(PORT, () => {
  console.log(
    `Renovision backend running on http://localhost:${PORT}`
  );
});